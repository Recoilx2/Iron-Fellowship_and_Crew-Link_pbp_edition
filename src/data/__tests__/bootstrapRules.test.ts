import { beforeEach, describe, expect, it, vi } from "vitest";
import { bootstrapRules } from "../bootstrapRules";

const rulesetsMock = vi.hoisted(() => ({
  registerMountedPackages: vi.fn(),
}));
vi.mock("data/rulesets", () => rulesetsMock);

describe("async ruleset bootstrap", () => {
  beforeEach(() => {
    rulesetsMock.registerMountedPackages.mockReset();
    rulesetsMock.registerMountedPackages.mockResolvedValue(undefined);
  });

  it("registers mounted packages and names no site ruleset", async () => {
    // Registration joins the mounted packages to the registries the store
    // loads from (#291). Which ruleset a page plays is its campaign's or
    // character's choice, so start-up returns no ruleset id (#296).
    await expect(bootstrapRules()).resolves.toBeUndefined();

    expect(rulesetsMock.registerMountedPackages).toHaveBeenCalledOnce();
  });
});
