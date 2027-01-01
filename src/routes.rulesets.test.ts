import { describe, expect, it } from "vitest";
import { BASE_ROUTES, basePaths, openPaths } from "routes";
import {
  RULESET_ROUTES,
  constructRulesetBuilderPath,
  constructRulesetPath,
  rulesetPaths,
} from "pages/Rulesets/routes";

describe("Rulesets route", () => {
  it("lives at /rulesets", () => {
    expect(basePaths[BASE_ROUTES.RULESETS]).toBe("/rulesets");
  });

  it("is for signed-in people only, so it is not an open path", () => {
    expect(openPaths).not.toContain("/rulesets");
  });

  it("gives one ruleset a page at its id, beside its builder", () => {
    expect(rulesetPaths[RULESET_ROUTES.PAGE]).toBe(":rulesetId");
    expect(constructRulesetPath("abc-123")).toBe("/rulesets/abc-123");
    expect(constructRulesetBuilderPath("abc-123")).toBe(
      "/rulesets/abc-123/builder"
    );
  });
});
