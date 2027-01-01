/**
 * Tests for the one parse of the deployment's per-image cap setting
 * (#1237, PR #1274 review round 1). The browser and the AI functions
 * server both go through this parse, so this file owns the
 * broken-value list for both sides.
 */
import { describe, expect, it } from "vitest";

import { parseChatImageMaxMb } from "./chatImageMaxMb";

describe("parseChatImageMaxMb", () => {
  it("reads a positive-integer setting as megabytes", () => {
    expect(parseChatImageMaxMb("5")).toBe(5);
    expect(parseChatImageMaxMb("20")).toBe(20);
  });

  it("falls back to the 10 MB default on a missing or broken value", () => {
    for (const value of [undefined, "", "huge", "0", "-4", "5abc", "5.9"]) {
      expect(parseChatImageMaxMb(value)).toBe(10);
    }
  });
});
