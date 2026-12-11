import { beforeEach, describe, expect, it, vi } from "vitest";
import { bootstrapRules } from "../bootstrapRules";
import { getActiveRulesetId } from "data/activeRuleset";

const rulesetsMock = vi.hoisted(() => ({
  registerMountedPackages: vi.fn(),
}));
vi.mock("hooks/useGameSystem", () => ({ getSystem: () => "ironsworn" }));
vi.mock("data/rulesets", () => rulesetsMock);

describe("async ruleset bootstrap", () => {
  beforeEach(() => {
    rulesetsMock.registerMountedPackages.mockReset();
    rulesetsMock.registerMountedPackages.mockResolvedValue(undefined);
  });

  it("registers mounted packages before returning the configured ruleset id", async () => {
    const rulesetId = await bootstrapRules();

    expect(rulesetsMock.registerMountedPackages).toHaveBeenCalledOnce();
    // Registration joins the mounted packages to the registries; it does
    // not pin the site's ruleset to one of them (#291).
    expect(rulesetId).toBe("classic");
    expect(getActiveRulesetId()).toBe("classic");
  });
});
