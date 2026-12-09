import { describe, expect, it } from "vitest";
import { BASE_ROUTES, basePaths, openPaths } from "routes";

describe("Rulesets route", () => {
  it("lives at /rulesets", () => {
    expect(basePaths[BASE_ROUTES.RULESETS]).toBe("/rulesets");
  });

  it("is for signed-in people only, so it is not an open path", () => {
    expect(openPaths).not.toContain("/rulesets");
  });
});
