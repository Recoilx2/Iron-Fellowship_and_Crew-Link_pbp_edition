import { describe, expect, it, vi } from "vitest";
import { Datasworn } from "@datasworn-community/core";
import { starforged } from "@datasworn-community/starforged";
import {
  createRulesetCatalogue,
  MountedRulesetPackage,
  RulesetCatalogueEntry,
} from "../rulesetCatalogue";

const defaultLoader = vi.hoisted(() => ({
  loadBuiltIn: vi.fn(),
  listMounted: vi.fn(),
  loadMounted: vi.fn(),
}));

vi.mock("../rulesetCatalogueLoader", () => ({
  createDefaultRulesetLoader: () => defaultLoader,
}));

function fakeLoader() {
  return {
    loadBuiltIn: vi.fn(async (id: string) =>
      id === "starforged" ? starforged : undefined,
    ),
    listMounted: vi.fn(
      async (): Promise<RulesetCatalogueEntry[]> => [],
    ),
    loadMounted: vi.fn(
      async (): Promise<MountedRulesetPackage | undefined> => undefined,
    ),
  };
}

describe("ruleset catalogue", () => {
  it("lists the built-in classic and starforged rulesets", async () => {
    const loader = fakeLoader();
    const catalogue = createRulesetCatalogue(loader);

    const entries = await catalogue.list();

    expect(entries).toEqual(
      expect.arrayContaining([
        { id: "classic", name: "Ironsworn", source: "built-in" },
        { id: "starforged", name: "Starforged", source: "built-in" },
      ]),
    );
    expect(loader.loadBuiltIn).not.toHaveBeenCalled();
  });

  it("loads starforged's package through the loader", async () => {
    const loader = fakeLoader();
    const catalogue = createRulesetCatalogue(loader);

    const loaded = await catalogue.load("starforged");

    expect(loaded.id).toBe("starforged");
    expect(loaded.name).toBe("Starforged");
    expect(loaded.package).toBe(starforged);
    expect(loaded.settings).toEqual({});
    expect(loader.loadBuiltIn).toHaveBeenCalledWith("starforged");
  });

  it("rejects an unknown id with a message naming it", async () => {
    const catalogue = createRulesetCatalogue(fakeLoader());

    await expect(catalogue.load("nope")).rejects.toThrow("nope");
  });

  it("lists a mounted ruleset and returns its raw settings", async () => {
    const frontier = {
      _id: "frontier",
      type: "ruleset",
    } as unknown as Datasworn.Ruleset;
    const loader = fakeLoader();
    loader.listMounted.mockResolvedValue([
      { id: "frontier", name: "Frontier Ruleset", source: "mounted" },
    ]);
    loader.loadMounted.mockResolvedValue({
      name: "Frontier Ruleset",
      package: frontier,
      settings: { actionTotalCap: 12 },
    });

    const catalogue = createRulesetCatalogue(loader);

    expect(await catalogue.list()).toContainEqual({
      id: "frontier",
      name: "Frontier Ruleset",
      source: "mounted",
    });

    const loaded = await catalogue.load("frontier");
    expect(loaded.package).toBe(frontier);
    expect(loaded.settings).toEqual({ actionTotalCap: 12 });
  });

  it("does not call the default loader when the catalogue is imported", async () => {
    await import("../rulesetCatalogue");

    expect(defaultLoader.loadBuiltIn).not.toHaveBeenCalled();
    expect(defaultLoader.listMounted).not.toHaveBeenCalled();
    expect(defaultLoader.loadMounted).not.toHaveBeenCalled();
  });

  it("does not call the loader when the catalogue is created", () => {
    const loader = fakeLoader();

    createRulesetCatalogue(loader);

    expect(loader.loadBuiltIn).not.toHaveBeenCalled();
    expect(loader.listMounted).not.toHaveBeenCalled();
    expect(loader.loadMounted).not.toHaveBeenCalled();
  });
});
