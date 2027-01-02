/**
 * Unit test for the shared stand-in router (ticket #1380).
 *
 * Seam: the router's HTTP boundary, the one the stack's functions
 * container and the browser specs use: model calls in, forwarded to
 * the leasing spec's fake (or the built-in default) and streamed back;
 * lease and release calls on the control paths. What this catches:
 * two specs never see each other's scripts, the default behaviour
 * answers when nobody holds the lease, a second spec waits for the
 * first, a dead holder cannot block the run, and a caller hanging up
 * reaches the fake as an abort. What it misses: Docker's network (the
 * functions container reaching `host.docker.internal`), which the
 * browser run proves.
 */
import { networkInterfaces } from "node:os";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  startFakeAssistantUpstream,
  type FakeAssistantUpstream,
} from "./fakeAssistantUpstream";
import {
  isLoopback,
  STAND_IN_LEASE_PATH,
  STAND_IN_RELEASE_PATH,
  startStandInRouter,
  type StandInRouter,
} from "./standInRouter";

let router: StandInRouter;
const fakes: FakeAssistantUpstream[] = [];

beforeEach(async () => {
  router = await startStandInRouter(0);
});

afterEach(async () => {
  await router.close();
  for (const fake of fakes.splice(0)) {
    await fake.close().catch(() => undefined);
  }
});

async function newFake(): Promise<FakeAssistantUpstream> {
  const fake = await startFakeAssistantUpstream(0);
  fakes.push(fake);
  return fake;
}

async function control(
  path: string,
  body: Record<string, unknown>,
): Promise<Response> {
  return fetch(`${router.localUrl}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

function lease(owner: string, fake: FakeAssistantUpstream, waitMs = 5000) {
  return control(STAND_IN_LEASE_PATH, { owner, port: fake.port, waitMs });
}

function release(owner: string) {
  return control(STAND_IN_RELEASE_PATH, { owner });
}

async function chat(signal?: AbortSignal): Promise<string> {
  const res = await fetch(`${router.localUrl}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer sk-test-key",
    },
    body: JSON.stringify({
      model: "live-chat-model",
      messages: [{ role: "user", content: "hi" }],
      stream: true,
    }),
    signal,
  });
  expect(res.status).toBe(200);
  return res.text();
}

describe("the shared stand-in router (#1380)", () => {
  it("answers with the default behaviour when nobody holds the lease", async () => {
    const res = await fetch(`${router.localUrl}/models`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: Array<{ id: string }> };
    expect(body.data.map((model) => model.id)).toEqual([
      "live-chat-model",
      "live-other-model",
      "live-third-model",
    ]);
    expect(await chat()).toContain("Hello ");
    expect(router.leaseOwner).toBeNull();
  });

  it("forwards to the leaseholder's fake, with its script and the caller's key, then goes back to the default", async () => {
    const fake = await newFake();
    fake.chunks = ["Scripted by spec A."];
    expect((await lease("spec-a", fake)).status).toBe(200);
    expect(router.leaseOwner).toBe("spec-a");

    expect(await chat()).toContain("Scripted by spec A.");
    expect(fake.receivedChats).toHaveLength(1);
    expect(fake.receivedChats[0].authorization).toBe("Bearer sk-test-key");

    expect((await release("spec-a")).status).toBe(200);
    expect(router.leaseOwner).toBeNull();
    const after = await chat();
    expect(after).toContain("Hello ");
    expect(after).not.toContain("Scripted by spec A.");
    expect(fake.receivedChats).toHaveLength(1);
  });

  it("makes a second spec wait, so scripts never cross", async () => {
    const first = await newFake();
    const second = await newFake();
    first.chunks = ["From the first."];
    second.chunks = ["From the second."];
    await lease("first", first);

    let secondGranted = false;
    const waiting = lease("second", second).then((res) => {
      secondGranted = res.status === 200;
    });
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(secondGranted).toBe(false);
    expect(await chat()).toContain("From the first.");

    await release("first");
    await waiting;
    expect(secondGranted).toBe(true);
    expect(await chat()).toContain("From the second.");
    expect(first.receivedChats).toHaveLength(1);
    expect(second.receivedChats).toHaveLength(1);
  });

  it("gives up waiting after the wait time with a 408", async () => {
    const first = await newFake();
    const second = await newFake();
    await lease("first", first);
    const res = await lease("second", second, 200);
    expect(res.status).toBe(408);
    expect(router.leaseOwner).toBe("first");
  });

  it("ignores a release from a spec that does not hold the lease", async () => {
    const fake = await newFake();
    await lease("holder", fake);
    expect((await release("someone-else")).status).toBe(200);
    expect(router.leaseOwner).toBe("holder");
  });

  it("drops a lease whose holder has died, so a crashed worker cannot block the run", async () => {
    const dead = await newFake();
    await lease("dead", dead);
    await dead.close();
    const live = await newFake();
    live.chunks = ["Still here."];
    const res = await lease("live", live, 10_000);
    expect(res.status).toBe(200);
    expect(await chat()).toContain("Still here.");
  });

  it("passes a caller's hang-up on, so a stalled reply is seen as aborted", async () => {
    const fake = await newFake();
    fake.mode = "stall";
    await lease("stall", fake);
    const controller = new AbortController();
    const pending = chat(controller.signal).catch(() => "aborted");
    await expect
      .poll(() => fake.receivedChats.length, { timeout: 5000 })
      .toBe(1);
    controller.abort();
    await pending;
    await expect
      .poll(() => fake.receivedChats[0].aborted, { timeout: 5000 })
      .toBe(true);
  });

  it("answers 502 when the leased fake is gone", async () => {
    const fake = await newFake();
    await lease("gone", fake);
    await fake.close();
    const res = await fetch(`${router.localUrl}/models`);
    expect(res.status).toBe(502);
  });

  it("refuses a lease without an owner or a port", async () => {
    expect((await control(STAND_IN_LEASE_PATH, { port: 1 })).status).toBe(400);
    expect((await control(STAND_IN_LEASE_PATH, { owner: "x" })).status).toBe(400);
  });
});

// The machine's own address on a non-loopback interface, to call the
// router the way another host would. A runner with only loopback has none:
// the test then shows as skipped in the report instead of passing empty.
const outside = Object.values(networkInterfaces())
  .flat()
  .find((entry) => entry && entry.family === "IPv4" && !entry.internal);

describe("control calls are loopback only", () => {
  it("names the loopback addresses and nothing else", () => {
    for (const address of ["127.0.0.1", "::1", "::ffff:127.0.0.1"]) {
      expect(isLoopback(address)).toBe(true);
    }
    for (const address of ["172.17.0.2", "192.168.1.5", "10.0.0.1", "", undefined]) {
      expect(isLoopback(address)).toBe(false);
    }
  });

  it.skipIf(!outside)("refuses a lease and a release that arrive from another address with 403", async () => {
    const fake = await newFake();
    const viaOutside = (path: string, body: Record<string, unknown>) =>
      fetch(`http://${outside?.address}:${router.port}${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });

    const leased = await viaOutside(STAND_IN_LEASE_PATH, {
      owner: "outsider",
      port: fake.port,
      waitMs: 1000,
    });
    expect(leased.status).toBe(403);
    const released = await viaOutside(STAND_IN_RELEASE_PATH, {
      owner: "outsider",
    });
    expect(released.status).toBe(403);

    // The refused lease took nothing: a loopback holder gets it at once.
    const holder = await lease("insider", fake, 1000);
    expect(holder.status).toBe(200);
  });
});
