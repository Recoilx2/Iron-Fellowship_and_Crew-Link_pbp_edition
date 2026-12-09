import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bootstrapRules } from "../bootstrapRules";
import {
  getActiveRulesetId,
  resetActiveRulesetId,
  setActiveRulesetId,
} from "data/activeRuleset";
import { applyMechanics, resetMechanics } from "config/mechanics.config";

const rulesetsMock = vi.hoisted(() => ({
  registerMountedPackages: vi.fn(),
}));
vi.mock("hooks/useGameSystem", () => ({ getSystem: () => "ironsworn" }));
vi.mock("data/rulesets", () => rulesetsMock);

describe("async ruleset bootstrap", () => {
  beforeEach(() => {
    resetActiveRulesetId();
    resetMechanics();
    rulesetsMock.registerMountedPackages.mockReset();
    rulesetsMock.registerMountedPackages.mockResolvedValue(undefined);
  });

  afterEach(() => {
    resetActiveRulesetId();
    resetMechanics();
  });

  it("registers mounted packages before returning the ruleset id", async () => {
    rulesetsMock.registerMountedPackages.mockImplementation(async () => {
      setActiveRulesetId("frontier");
      applyMechanics({ progressTracks: ["Oath", "Trail", "Peril"] });
    });

    const rulesetId = await bootstrapRules();

    expect(rulesetsMock.registerMountedPackages).toHaveBeenCalledOnce();
    expect(rulesetId).toBe("frontier");
    expect(getActiveRulesetId()).toBe("frontier");
  });

  it("returns the configured ruleset id without a mounted replacement", async () => {
    const rulesetId = await bootstrapRules();

    expect(rulesetId).toBe("classic");
  });
});
