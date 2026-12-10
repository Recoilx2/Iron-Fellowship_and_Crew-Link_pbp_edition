import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bootstrapRules } from "../bootstrapRules";
import {
  getActiveRulesetId,
  resetActiveRulesetId,
  setActiveRulesetId,
} from "data/activeRuleset";

const rulesetsMock = vi.hoisted(() => ({
  registerMountedPackages: vi.fn(),
}));
vi.mock("hooks/useGameSystem", () => ({ getSystem: () => "ironsworn" }));
vi.mock("data/rulesets", () => rulesetsMock);

describe("async ruleset bootstrap", () => {
  beforeEach(() => {
    resetActiveRulesetId();
    rulesetsMock.registerMountedPackages.mockReset();
    rulesetsMock.registerMountedPackages.mockResolvedValue(undefined);
  });

  afterEach(() => {
    resetActiveRulesetId();
  });

  it("registers mounted packages before returning the ruleset id", async () => {
    rulesetsMock.registerMountedPackages.mockImplementation(async () => {
      setActiveRulesetId("frontier");
    });

    const rulesetId = await bootstrapRules();

    expect(rulesetsMock.registerMountedPackages).toHaveBeenCalledOnce();
    expect(rulesetId).toBe("frontier");
    expect(getActiveRulesetId()).toBe("frontier");
  });

  it("returns the configured ruleset id when registration changes nothing", async () => {
    const rulesetId = await bootstrapRules();

    expect(rulesetId).toBe("classic");
  });
});
