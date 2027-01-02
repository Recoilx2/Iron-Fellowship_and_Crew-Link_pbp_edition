import {
  FAKE_THIRD_MODEL,
  startFakeAssistantUpstream,
  type FakeAssistantUpstream,
} from "../src/api-calls/testing/fakeAssistantUpstream";
import {
  DEFAULT_LEASE_WAIT_MS,
  STAND_IN_LEASE_PATH,
  STAND_IN_RELEASE_PATH,
} from "../src/api-calls/testing/standInRouter";

/**
 * The spec side of the run's one shared stand-in model server
 * (ticket #1380). `e2e/globalSetup.ts` starts the router and points
 * the functions container at it once, before any test; a spec that
 * needs to script the model calls `startStandIn` in its `beforeAll`
 * instead of recreating the container.
 *
 * `startStandIn` starts the spec's own fake in this worker (so
 * `fake.chunks`, `fake.toolCalls`, `fake.steps`, `fake.mode` and
 * `fake.receivedChats` work as they always did), takes the router's
 * lease for it, and returns it. Closing the returned fake (the spec's
 * `afterAll`) releases the lease, after which the router answers with
 * its default behaviour again. Specs that hold the lease never see one
 * another's scripts: a second spec waits until the first has closed.
 *
 * The stand-in's configuration is the same for every spec: one key,
 * no allow-list, and `live-third-model` as the one model the operator
 * marks as taking images. A spec that needs an image-capable model
 * uses that one.
 */

/** The key the functions container holds; the fake records it as a bearer token. */
export const STAND_IN_API_KEY = "sk-e2e-stand-in-key-001";

/** The one stand-in model the functions container marks as taking images. */
export const STAND_IN_IMAGE_MODEL = FAKE_THIRD_MODEL;

/** The environment variable globalSetup sets to the router's local URL. */
export const STAND_IN_URL_ENV = "E2E_STAND_IN_URL";

/**
 * True while this worker's spec holds the stand-in. `e2e/test.ts` fails
 * any test whose browser calls the model server (the assistant's or the
 * builder's models or chat) while this is false: such a call would be
 * answered by whichever spec holds the lease, or by the default fake
 * mid-script, so the spec must lease the stand-in itself.
 */
let held = false;
export function holdsStandIn(): boolean {
  return held;
}

/** The browser calls that reach the model server through the functions container. */
export const MODEL_CALL_URL =
  /\/functions\/v1\/(?:gm-assistant|builder)\/(?:models|chat)(?:[?#]|$)/;

function routerUrl(): string {
  const url = process.env[STAND_IN_URL_ENV];
  if (!url) {
    throw new Error(
      `e2e: the shared stand-in model is not running (${STAND_IN_URL_ENV} is unset); ` +
        "e2e/globalSetup.ts starts it, so run the suite through `npx playwright test`"
    );
  }
  return url;
}

async function control(
  path: string,
  body: Record<string, unknown>,
  timeoutMs: number
): Promise<void> {
  const res = await fetch(`${routerUrl()}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    throw new Error(
      `e2e: the stand-in router refused ${path} (${res.status}): ${await res.text()}`
    );
  }
}

/**
 * Starts the calling spec's fake and leases the shared stand-in to it.
 * `owner` names the spec in the router's messages; it must be unique
 * to the spec file.
 */
export async function startStandIn(
  owner: string,
  waitMs = DEFAULT_LEASE_WAIT_MS
): Promise<FakeAssistantUpstream> {
  const fake = await startFakeAssistantUpstream(0);
  try {
    await control(
      STAND_IN_LEASE_PATH,
      { owner, port: fake.port, waitMs },
      waitMs + 10_000
    );
  } catch (error) {
    await fake.close().catch(() => undefined);
    throw error;
  }
  held = true;
  const closeFake = fake.close;
  fake.close = async () => {
    held = false;
    try {
      await control(STAND_IN_RELEASE_PATH, { owner }, 10_000);
    } finally {
      await closeFake();
    }
  };
  return fake;
}
