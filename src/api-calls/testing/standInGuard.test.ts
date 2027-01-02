import { describe, expect, it } from "vitest";
import { holdsStandIn, MODEL_CALL_URL } from "../../../e2e/standIn";

/**
 * Ticket #1380: `e2e/test.ts` fails a browser test that calls the model
 * server without its spec holding the shared stand-in. Seam: the URL
 * pattern that names such a call, and the flag's start state. What this
 * catches: a model or chat call is recognised whichever page makes it
 * (assistant or builder), and the calls that never reach the model are
 * not. What it misses: the fixture itself, which the browser run proves.
 */
describe("the calls that need the stand-in", () => {
  const base = "http://localhost:8000/functions/v1";

  it("names the assistant's and the builder's models and chat calls", () => {
    for (const path of [
      "/gm-assistant/models?campaignId=1",
      "/gm-assistant/chat",
      "/builder/models?rulesetId=2",
      "/builder/models?playsetId=3",
      "/builder/chat",
    ]) {
      expect(MODEL_CALL_URL.test(`${base}${path}`)).toBe(true);
    }
  });

  it("leaves out calls that never reach the model", () => {
    for (const path of [
      "/gm-assistant/context-size?campaignId=1",
      "/builder/conversations",
      "/chat-models",
    ]) {
      expect(MODEL_CALL_URL.test(`${base}${path}`)).toBe(false);
    }
    expect(MODEL_CALL_URL.test("http://localhost:8000/rest/v1/playsets")).toBe(false);
  });

  it("starts out not holding the stand-in", () => {
    expect(holdsStandIn()).toBe(false);
  });
});
