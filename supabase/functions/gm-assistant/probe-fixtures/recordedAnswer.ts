/**
 * A recorded-shaped answer from the GM assistant's chat route (ticket
 * #415, spec #251): the stream shape the assistant sends for the
 * probe's third question — the NPC proposal — against the probe's
 * invented campaign (`probe-fixtures/campaignWorld.ts`).
 *
 * Built 2026-12-27 from the stand-in model's turn in-process: no paid
 * run has happened yet, and the ids here are illustrative, not captured
 * from a live stream. The shape is the assistant's own (`{content}`
 * chunks, then `{type: "proposal"}` events, then `[DONE]`), and the
 * proposal is the same one the stand-in run saves, so the probe's parse
 * is proven on that shape rather than on a guess: a paid run writes the
 * same shape, with the real model's words in place of the stand-in's.
 */

/** Where the recording came from, so a later reader can re-record it. */
export const RECORDED_ANSWER_SOURCE = {
  ticket: 415,
  date: "2026-12-27",
  model: "stand-in-model",
  route: "POST /gm-assistant/chat",
  question: "the probe's third question: propose one new NPC",
  note:
    "built from the stand-in model's in-process turn against the probe " +
    "fixture (ids illustrative, not captured); no paid run has happened, " +
    "so the words are the stand-in's and the shape is the assistant's own",
} as const;

/** The answer as it arrived: server-sent events, one JSON payload each. */
export const RECORDED_ANSWER =
  [
    'data: {"content":"Here is a harbour pilot for you."}',
    "data: " +
      JSON.stringify({
        type: "proposal",
        proposalId: "probe-proposal-1",
        messageId: "probe-message-6",
        kind: "npc",
        state: "pending",
        proposal: {
          kind: "npc",
          name: "Wick Marrow",
          voice:
            "Rattles off bearings like a tide-table: 'Two marks south of " +
            "the bell, and mind the third step. It is not there.'",
        },
      }),
    "data: [DONE]",
  ].join("\n\n") + "\n\n";
