import { describe, expect, it, vi } from "vitest";

const loader = vi.hoisted(() => ({
  loadBuiltIn: vi.fn(),
  listMounted: vi.fn(async () => []),
  loadMounted: vi.fn(async () => undefined),
  listRulesetRows: vi.fn(async () => []),
  loadRulesetRow: vi.fn(async () => undefined),
  loadRulesetRowByDataswornId: vi.fn(async () => undefined),
}));

vi.mock("data/rulesetCatalogueLoader", () => ({
  createDefaultRulesetLoader: () => loader,
}));

vi.mock("hooks/useGameSystem", () => ({ getSystem: () => "ironsworn" }));

import { createRulesSlice } from "../rules.slice";

describe("rules store import", () => {
  it("calls the catalogue loader zero times", () => {
    expect(createRulesSlice).toBeTypeOf("function");
    expect(loader.loadBuiltIn).not.toHaveBeenCalled();
    expect(loader.listMounted).not.toHaveBeenCalled();
    expect(loader.loadMounted).not.toHaveBeenCalled();
    expect(loader.listRulesetRows).not.toHaveBeenCalled();
    expect(loader.loadRulesetRow).not.toHaveBeenCalled();
  });
});
