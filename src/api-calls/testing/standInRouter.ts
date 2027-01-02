/**
 * The one stand-in model server a whole browser-test run shares
 * (ticket #1380).
 *
 * The stack's functions container reads its model endpoint, key and
 * allow-list once, at start, so pointing it at a spec's own fake
 * server meant recreating the container twice per spec (about 54
 * recreations a run, each a 10-20 second outage for every other
 * worker). Instead the run points the container at this router once,
 * before any test starts, and the router forwards each model request
 * to whichever spec currently holds the lease, or to a built-in fake
 * with the default behaviour when nobody holds it.
 *
 * Why a lease and not a key per request: the functions send the
 * upstream nothing that names the caller. The bearer token is the one
 * server-side key, `GET /models` carries nothing else, and a chat
 * body holds only the model, the conversation and the tools, so two
 * specs cannot be told apart from the request alone. Isolation is
 * therefore exclusive: a spec starts its own in-process fake (so its
 * `chunks`, `toolCalls`, `steps`, `mode` and `receivedChats` keep
 * working as before), leases the router for the spec's length, and
 * releases it afterwards. A second spec asking for the lease waits its
 * turn, so scripts can never cross; the browser config keeps the
 * stand-in specs in a one-worker project so that wait never happens in
 * a normal run, and other specs keep running on the other workers.
 *
 * A lease whose holder has died (its fake no longer accepts
 * connections) is dropped when another spec asks, so a crashed worker
 * cannot hold up the rest of the run.
 *
 * Control calls (`/__stand-in/lease`, `/__stand-in/release`) are only
 * answered to the local machine, never to the stack's containers; the
 * model paths are open to both, as the fake always was. Nothing here
 * touches a client-chosen endpoint or key: the key stays in the
 * functions container's environment and the router never sees a
 * browser.
 */
import {
  createServer,
  request as httpRequest,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import { connect } from "node:net";

import {
  startFakeAssistantUpstream,
  type FakeAssistantUpstream,
} from "./fakeAssistantUpstream";

export const STAND_IN_LEASE_PATH = "/__stand-in/lease";
export const STAND_IN_RELEASE_PATH = "/__stand-in/release";

/** How long a spec waits for the lease before the router gives up (ms). */
export const DEFAULT_LEASE_WAIT_MS = 80_000;

export interface StandInRouter {
  /** The port the router listens on. */
  port: number;
  /** Base URL the functions container reaches. */
  containerUrl: string;
  /** Base URL the test runner's own processes reach (control calls). */
  localUrl: string;
  /** The owner holding the lease now, or null when the default fake answers. */
  readonly leaseOwner: string | null;
  close(): Promise<void>;
}

interface Lease {
  owner: string;
  port: number;
}

interface Waiter {
  lease: Lease;
  grant: () => void;
  timer: NodeJS.Timeout;
}

function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const parts: Buffer[] = [];
    req.on("data", (chunk: Buffer) => parts.push(chunk));
    req.on("end", () => {
      try {
        const parsed: unknown = JSON.parse(
          Buffer.concat(parts).toString("utf8") || "{}",
        );
        resolve(
          parsed && typeof parsed === "object"
            ? (parsed as Record<string, unknown>)
            : {},
        );
      } catch {
        resolve({});
      }
    });
    req.on("error", reject);
  });
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
}

export function isLoopback(address: string | undefined): boolean {
  return (
    address === "127.0.0.1" ||
    address === "::1" ||
    address === "::ffff:127.0.0.1"
  );
}

/** True when something accepts connections on the local port. */
function accepts(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ host: "127.0.0.1", port });
    const done = (alive: boolean) => {
      socket.destroy();
      resolve(alive);
    };
    socket.setTimeout(1500, () => done(false));
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
  });
}

export async function startStandInRouter(port: number): Promise<StandInRouter> {
  // The behaviour specs expect when they register nothing.
  const fallback: FakeAssistantUpstream = await startFakeAssistantUpstream(0);
  let lease: Lease | null = null;
  const waiters: Waiter[] = [];
  let sweeper: NodeJS.Timeout | null = null;

  const stopSweeper = () => {
    if (sweeper && waiters.length === 0) {
      clearInterval(sweeper);
      sweeper = null;
    }
  };

  const grantNext = () => {
    const next = waiters.shift();
    if (!next) {
      stopSweeper();
      return;
    }
    clearTimeout(next.timer);
    lease = next.lease;
    next.grant();
    stopSweeper();
  };

  /** Frees a lease whose holder no longer accepts connections. */
  const dropDeadLease = async () => {
    const held = lease;
    if (held && !(await accepts(held.port)) && lease === held) {
      lease = null;
      grantNext();
    }
  };

  const acquire = (wanted: Lease, waitMs: number): Promise<boolean> =>
    new Promise((resolve) => {
      if (lease === null && waiters.length === 0) {
        lease = wanted;
        resolve(true);
        return;
      }
      const waiter: Waiter = {
        lease: wanted,
        grant: () => resolve(true),
        timer: setTimeout(() => {
          const index = waiters.indexOf(waiter);
          if (index >= 0) waiters.splice(index, 1);
          stopSweeper();
          resolve(false);
        }, waitMs),
      };
      waiters.push(waiter);
      if (!sweeper) {
        sweeper = setInterval(() => void dropDeadLease(), 2000);
      }
      void dropDeadLease();
    });

  const handleControl = async (
    req: IncomingMessage,
    res: ServerResponse,
  ): Promise<void> => {
    if (!isLoopback(req.socket.remoteAddress)) {
      sendJson(res, 403, { error: "stand-in control is local only" });
      return;
    }
    if (req.method !== "POST") {
      sendJson(res, 405, { error: "POST only" });
      return;
    }
    const body = await readJson(req);
    const owner = typeof body.owner === "string" ? body.owner : "";
    if (!owner) {
      sendJson(res, 400, { error: "owner is required" });
      return;
    }
    if (req.url === STAND_IN_LEASE_PATH) {
      const target = body.port;
      if (typeof target !== "number" || !Number.isInteger(target) || target < 1) {
        sendJson(res, 400, { error: "port must be a positive integer" });
        return;
      }
      const waitMs =
        typeof body.waitMs === "number" && body.waitMs >= 0
          ? body.waitMs
          : DEFAULT_LEASE_WAIT_MS;
      const granted = await acquire({ owner, port: target }, waitMs);
      if (!granted) {
        sendJson(res, 408, {
          error: `timed out waiting for the stand-in lease held by ${lease?.owner ?? "another spec"}`,
        });
        return;
      }
      sendJson(res, 200, { leased: true });
      return;
    }
    // Release: only the holder's own call frees it, so a late release
    // from a spec that lost its lease to a dead-holder sweep cannot
    // take the next spec's.
    if (lease?.owner === owner) {
      lease = null;
      grantNext();
    }
    sendJson(res, 200, { released: true });
  };

  const forward = (req: IncomingMessage, res: ServerResponse): void => {
    const targetPort = lease?.port ?? fallback.port;
    const headers = { ...req.headers, host: `127.0.0.1:${targetPort}` };
    const proxied = httpRequest(
      {
        host: "127.0.0.1",
        port: targetPort,
        path: req.url,
        method: req.method,
        headers,
      },
      (upstream) => {
        res.writeHead(upstream.statusCode ?? 502, upstream.headers);
        upstream.pipe(res);
        // The caller hung up: stop the model call too, so a fake in
        // stall mode sees the same abort it would see directly.
        res.on("close", () => {
          if (!res.writableEnded) upstream.destroy();
        });
      },
    );
    proxied.on("error", () => {
      if (!res.headersSent) {
        sendJson(res, 502, { error: "stand-in target unreachable" });
      } else {
        res.destroy();
      }
    });
    res.on("close", () => {
      if (!res.writableEnded) proxied.destroy();
    });
    req.pipe(proxied);
  };

  const server: Server = createServer((req, res) => {
    if (req.url?.startsWith("/__stand-in/")) {
      void handleControl(req, res).catch(() => {
        if (!res.headersSent) sendJson(res, 500, { error: "control failed" });
      });
      return;
    }
    forward(req, res);
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    // All interfaces, on purpose: the functions container reaches the
    // router as host.docker.internal, which is the Docker bridge's
    // address on the host, not 127.0.0.1, so a loopback-only bind would
    // cut it off. The model endpoints stay open to that network (the
    // stack's own containers); the lease and release paths are refused
    // to anything that is not loopback (see handleControl).
    server.listen(port, "0.0.0.0", () => resolve());
  });
  const bound = (server.address() as { port: number }).port;

  return {
    port: bound,
    containerUrl: `http://host.docker.internal:${bound}`,
    localUrl: `http://127.0.0.1:${bound}`,
    get leaseOwner() {
      return lease?.owner ?? null;
    },
    close: async () => {
      for (const waiter of waiters.splice(0)) {
        clearTimeout(waiter.timer);
      }
      if (sweeper) clearInterval(sweeper);
      lease = null;
      server.closeAllConnections();
      await new Promise<void>((done) => server.close(() => done()));
      await fallback.close();
    },
  };
}
