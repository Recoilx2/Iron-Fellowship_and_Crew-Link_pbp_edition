/**
 * Fake OpenAI-compatible model server for the GM assistant live tests
 * (ticket #129).
 *
 * Serves `/models` and streaming `/chat/completions`, records every chat
 * request it receives (model, messages, headers, whether the caller hung
 * up), and can be switched between answering, failing fast and stalling
 * mid-stream. In `ok` mode it can also send scripted tool calls as
 * `tool_calls` deltas after its text chunks (#319) — `propose_change`
 * for a ruleset target, `propose_playset_item` for a playset target
 * (#378, including its random table, plot step and introduction
 * proposals, #393), or any other named tool. The live tests point
 * the stack's functions container at this server over
 * `host.docker.internal`, so nothing here ever leaves the test
 * run: the API key it checks is a throwaway test value. A chat request
 * carrying an image part (#382) is answered saying so — "I can see the
 * image you sent." — unless a scripted step/tool-call reply takes
 * over, so a test can prove the image reached the model end to end.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";

export type FakeUpstreamMode = "ok" | "fail" | "stall";

/**
 * One scripted tool call (ticket #319): sent as OpenAI `tool_calls`
 * deltas after the text chunks, its arguments split across two deltas
 * apiece so callers must gather the pieces.
 */
export interface ScriptedToolCall {
  /** Tool call index in the reply; defaults to its script position. */
  index?: number;
  id?: string;
  /**
   * Defaults to `propose_change`, the builder's ruleset proposal
   * tool; a playset target scripts `propose_playset_item` (#378).
   */
  name?: string;
  /** Arguments as an object (stringified here) or a raw string. */
  arguments: string | Record<string, unknown>;
}

/**
 * One scripted reply in a multi-step tool loop (#326): the chunks
 * and tool calls one model call answers with, text first as always.
 */
export interface ScriptedReplyStep {
  chunks?: string[];
  toolCalls?: ScriptedToolCall[];
}

export interface ReceivedChatRequest {
  authorization: string | null;
  body: { model?: unknown; messages?: unknown } & Record<string, unknown>;
  /** True when the caller aborted before the reply finished. */
  aborted: boolean;
  /**
   * How many image parts this request carried (#414): 0 for a plain text
   * turn, and one per image the GM attached. Read it off the request the
   * fake received to prove an image reached the model that was asked for,
   * rather than parsing the body again in each test.
   */
  imageParts: number;
}

export interface FakeAssistantUpstream {
  /** The port the server listens on (the real one when started with port 0). */
  port: number;
  /** Base URL the functions container reaches, e.g. http://host.docker.internal:4010. */
  containerUrl: string;
  receivedChats: ReceivedChatRequest[];
  receivedModelsRequests: number;
  mode: FakeUpstreamMode;
  /** SSE content chunks sent in `ok` mode. */
  chunks: string[];
  /** Scripted tool calls sent in `ok` mode, after the text chunks. */
  toolCalls: ScriptedToolCall[];
  /**
   * Per-step scripted replies for a tool loop (#326): chat request N
   * answers with step N (past the end, the last step repeats), taking
   * over from `chunks`/`toolCalls` while set.
   */
  steps: ScriptedReplyStep[];
  /** HTTP status sent in `fail` mode. */
  failStatus: number;
  close(): Promise<void>;
}

export const FAKE_CHAT_MODEL = "live-chat-model";
export const FAKE_OTHER_MODEL = "live-other-model";
export const FAKE_THIRD_MODEL = "live-third-model";

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const parts: Buffer[] = [];
    req.on("data", (chunk: Buffer) => parts.push(chunk));
    req.on("end", () => resolve(Buffer.concat(parts).toString("utf8")));
    req.on("error", reject);
  });
}

/**
 * How many `image_url` parts a request's messages carry (#414): 0 for a
 * plain text turn, one per image the caller attached.
 */
function countImageParts(messages: unknown): number {
  if (!Array.isArray(messages)) return 0;
  let count = 0;
  for (const message of messages) {
    if (!message || typeof message !== "object") continue;
    const content = (message as { content?: unknown }).content;
    if (!Array.isArray(content)) continue;
    for (const part of content) {
      if (part && typeof part === "object" && part.type === "image_url") {
        count += 1;
      }
    }
  }
  return count;
}

export function startFakeAssistantUpstream(port: number): Promise<FakeAssistantUpstream> {
  const receivedChats: ReceivedChatRequest[] = [];
  let receivedModelsRequests = 0;
  const state: {
    mode: FakeUpstreamMode;
    chunks: string[];
    toolCalls: ScriptedToolCall[];
    steps: ScriptedReplyStep[];
    failStatus: number;
  } = {
    mode: "ok",
    chunks: ["Hello ", "traveller"],
    toolCalls: [],
    steps: [],
    failStatus: 500,
  };
  let chatIndex = 0;
  const server: Server = createServer(async (req, res: ServerResponse) => {
    if (req.url === "/models" && req.method === "GET") {
      receivedModelsRequests += 1;
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          data: [
            { id: FAKE_CHAT_MODEL, context_length: 4096 },
            { id: FAKE_OTHER_MODEL },
            { id: FAKE_THIRD_MODEL, context_length: 16384 },
          ],
        }),
      );
      return;
    }
    if (req.url === "/chat/completions" && req.method === "POST") {
      const raw = await readBody(req);
      let parsed: Record<string, unknown> = {};
      try {
        parsed = JSON.parse(raw) as Record<string, unknown>;
      } catch {
        parsed = {};
      }
      const record: ReceivedChatRequest = {
        authorization: req.headers.authorization ?? null,
        body: parsed,
        aborted: false,
        // Counted from the parts of each message (#414): an image reaches
        // the model as an `image_url` part on the GM's own turn.
        imageParts: countImageParts(parsed.messages),
      };
      receivedChats.push(record);
      if (state.mode === "fail") {
        res.writeHead(state.failStatus, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            error: { message: "fake upstream boom", type: "server_error" },
          }),
        );
        return;
      }
      res.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
      });
      if (state.mode === "stall") {
        // Send one chunk so the caller has something to stop, then hold the
        // connection open until the caller hangs up. Detect the hangup on
        // the response: when the client aborts mid-response the request
        // object is already fully consumed (readBody drained it), so its
        // `close` event does not fire again, but the response `close` fires
        // with writableEnded=false.
        res.write(
          `data: ${JSON.stringify({ choices: [{ delta: { content: state.chunks[0] ?? "Part " } }] })}\n\n`,
        );
        await new Promise<void>((resolve) => {
          res.on("close", () => {
            if (!res.writableEnded) record.aborted = true;
            resolve();
          });
        });
        return;
      }
      // A steps script (#326) answers this call with its own step;
      // without one, every call repeats `chunks`/`toolCalls` as before.
      const step = state.steps.length
        ? state.steps[Math.min(chatIndex, state.steps.length - 1)]
        : undefined;
      chatIndex += 1;
      const replyToolCalls = step?.toolCalls ?? state.toolCalls;
      // An unscripted request carrying an image part (#382, #414) reports
      // the image, as a vision model would answer about it.
      const receivedImage =
        !step && replyToolCalls.length === 0 && record.imageParts > 0;
      const replyChunks = receivedImage
        ? ["I can see the image you sent."]
        : (step?.chunks ?? state.chunks);
      for (const chunk of replyChunks) {
        res.write(
          `data: ${JSON.stringify({ choices: [{ delta: { content: chunk } }] })}\n\n`,
        );
      }
      // Scripted tool calls follow the text: name and id in the first
      // delta of each call, its arguments fragmented over two deltas.
      for (const [position, toolCall] of replyToolCalls.entries()) {
        const index = toolCall.index ?? position;
        const args =
          typeof toolCall.arguments === "string"
            ? toolCall.arguments
            : JSON.stringify(toolCall.arguments);
        const splitAt = Math.ceil(args.length / 2);
        const pieces = [args.slice(0, splitAt), args.slice(splitAt)];
        pieces.forEach((piece, pieceIndex) => {
          const delta =
            pieceIndex === 0
              ? {
                  index,
                  id: toolCall.id ?? `call-${index}`,
                  type: "function",
                  function: {
                    name: toolCall.name ?? "propose_change",
                    arguments: piece,
                  },
                }
              : { index, function: { arguments: piece } };
          res.write(
            `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [delta] } }] })}\n\n`,
          );
        });
      }
      if (replyToolCalls.length > 0) {
        res.write(
          `data: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }] })}\n\n`,
        );
      }
      res.write("data: [DONE]\n\n");
      res.end();
      return;
    }
    res.writeHead(404, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "unknown fake path" }));
  });
  return new Promise((resolve, reject) => {
    server.on("error", reject);
    server.listen(port, "0.0.0.0", () => {
      const boundPort = (server.address() as { port: number }).port;
      resolve({
        port: boundPort,
        containerUrl: `http://host.docker.internal:${boundPort}`,
        receivedChats,
        get receivedModelsRequests() {
          return receivedModelsRequests;
        },
        get mode() {
          return state.mode;
        },
        set mode(mode: FakeUpstreamMode) {
          state.mode = mode;
        },
        get chunks() {
          return state.chunks;
        },
        set chunks(chunks: string[]) {
          state.chunks = chunks;
        },
        get toolCalls() {
          return state.toolCalls;
        },
        set toolCalls(toolCalls: ScriptedToolCall[]) {
          state.toolCalls = toolCalls;
        },
        get steps() {
          return state.steps;
        },
        set steps(steps: ScriptedReplyStep[]) {
          state.steps = steps;
          chatIndex = 0;
        },
        get failStatus() {
          return state.failStatus;
        },
        set failStatus(status: number) {
          state.failStatus = status;
        },
        close: () =>
          new Promise<void>((done) => {
            // Drop lingering stall-mode sockets first: close() alone waits
            // for every open connection, including aborted ones.
            server.closeAllConnections();
            server.close(() => done());
          }),
      });
    });
  });
}
