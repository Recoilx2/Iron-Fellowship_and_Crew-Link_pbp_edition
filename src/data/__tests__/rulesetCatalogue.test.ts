import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { Datasworn } from "@datasworn-community/core";
import { starforged } from "@datasworn-community/starforged";
import {
  createRulesetCatalogue,
  MountedRulesetPackage,
  RulesetCatalogueEntry,
} from "../rulesetCatalogue";
import type { RulesetTableRow } from "api-calls/rulesets/_getRef";
import { parseRulesetFile, writeRulesetFile } from "../rulesetFile";

const defaultLoader = vi.hoisted(() => ({
  loadBuiltIn: vi.fn(),
  listMounted: vi.fn(),
  loadMounted: vi.fn(),
  listRulesetRows: vi.fn(),
  loadRulesetRow: vi.fn(),
  loadRulesetRowByDataswornId: vi.fn(),
}));

vi.mock("../rulesetCatalogueLoader", () => ({
  createDefaultRulesetLoader: () => defaultLoader,
}));

function tableRow(
  row: Partial<RulesetTableRow> & Pick<RulesetTableRow, "id" | "name" | "source">,
): RulesetTableRow {
  return {
    creator: null,
    content: null,
    settings: {},
    copied_from: null,
    ...row,
  };
}

// A fake rulesets table: the loader's row reads answer from these rows the
// way the database table would.
function fakeLoader(rows: RulesetTableRow[] = []) {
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
    listRulesetRows: vi.fn(async (): Promise<RulesetTableRow[]> => rows),
    loadRulesetRow: vi.fn(
      async (id: string): Promise<RulesetTableRow | undefined> =>
        rows.find((row) => row.id === id),
    ),
    loadRulesetRowByDataswornId: vi.fn(
      async (dataswornId: string): Promise<RulesetTableRow | undefined> =>
        rows.find(
          (row) =>
            typeof row.content === "object" &&
            row.content !== null &&
            (row.content as { _id?: unknown })._id === dataswornId,
        ),
    ),
  };
}

const builtInRows: RulesetTableRow[] = [
  tableRow({ id: "classic", name: "Ironsworn", source: "builtin" }),
  tableRow({ id: "starforged", name: "Starforged", source: "builtin" }),
];

describe("ruleset catalogue", () => {
  it("lists the built-in classic and starforged rulesets from the table", async () => {
    const loader = fakeLoader(builtInRows);
    const catalogue = createRulesetCatalogue(loader);

    const entries = await catalogue.list();

    expect(entries).toEqual(
      expect.arrayContaining([
        {
          id: "classic",
          name: "Ironsworn",
          source: "built-in",
          hasRow: true,
          creator: null,
        },
        {
          id: "starforged",
          name: "Starforged",
          source: "built-in",
          hasRow: true,
          creator: null,
        },
      ]),
    );
    expect(loader.listRulesetRows).toHaveBeenCalledOnce();
    expect(loader.loadBuiltIn).not.toHaveBeenCalled();
  });

  it("lists a user ruleset row from the table", async () => {
    const loader = fakeLoader([
      ...builtInRows,
      tableRow({
        id: "user-ruleset-1",
        name: "My Ruleset",
        source: "user",
        creator: "someone",
        content: { _id: "mine", type: "ruleset" },
        settings: { actionTotalCap: 12 },
      }),
    ]);
    const catalogue = createRulesetCatalogue(loader);

    expect(await catalogue.list()).toContainEqual({
      id: "user-ruleset-1",
      name: "My Ruleset",
      source: "user",
      hasRow: true,
      creator: "someone",
    });
  });

  it("loads starforged's package through the loader, with no table call", async () => {
    const loader = fakeLoader(builtInRows);
    const catalogue = createRulesetCatalogue(loader);

    const loaded = await catalogue.load("starforged");

    expect(loaded.id).toBe("starforged");
    expect(loaded.name).toBe("Starforged");
    expect(loaded.package).toBe(starforged);
    expect(loaded.settings).toEqual({});
    expect(loader.loadBuiltIn).toHaveBeenCalledWith("starforged");
    expect(loader.listRulesetRows).not.toHaveBeenCalled();
    expect(loader.loadRulesetRow).not.toHaveBeenCalled();
  });

  it("loads a user row's content and settings from the table", async () => {
    const content = {
      _id: "mine",
      type: "ruleset",
    } as unknown as Datasworn.Ruleset;
    const loader = fakeLoader([
      tableRow({
        id: "user-ruleset-1",
        name: "My Ruleset",
        source: "user",
        creator: "someone",
        content,
        settings: { actionTotalCap: 12 },
      }),
    ]);
    const catalogue = createRulesetCatalogue(loader);

    const loaded = await catalogue.load("user-ruleset-1");

    expect(loader.loadRulesetRow).toHaveBeenCalledWith("user-ruleset-1");
    expect(loaded).toEqual({
      id: "user-ruleset-1",
      name: "My Ruleset",
      package: content,
      settings: { actionTotalCap: 12 },
    });
    expect(loader.loadBuiltIn).not.toHaveBeenCalled();
    expect(loader.loadMounted).not.toHaveBeenCalled();
    expect(loader.loadRulesetRowByDataswornId).not.toHaveBeenCalled();
  });

  it("loads a user row's advancement paths as stored, so an export writes them back unchanged (#1389)", async () => {
    const file = JSON.parse(
      readFileSync(
        new URL("./fixtures/rulesetCheck/clean.ruleset.json", import.meta.url),
        "utf8",
      ),
    );
    const imported = parseRulesetFile(JSON.stringify(file));
    const catalogue = createRulesetCatalogue(
      fakeLoader([
        tableRow({
          id: "user-ruleset-2",
          name: imported.name,
          source: "user",
          creator: "someone",
          content: imported.package,
          settings: imported.settings,
        }),
      ]),
    );

    const loaded = await catalogue.load("user-ruleset-2");
    const exported = writeRulesetFile(loaded);

    expect(JSON.parse(exported).settings.advancement).toEqual(
      file.settings.advancement,
    );
    expect(parseRulesetFile(exported)).toEqual(imported);
  });

  it("loads a user ruleset by its Datasworn id, as a homebrew collection files it (#304)", async () => {
    // A homebrew collection stores its ruleset's Datasworn id (#299),
    // which for a user ruleset is not its catalogue row id (#272). The
    // editor loads by that stored id, so the catalogue resolves it to
    // the row whose content carries it.
    const content = {
      _id: "mine",
      type: "ruleset",
    } as unknown as Datasworn.Ruleset;
    const loader = fakeLoader([
      tableRow({
        id: "user-ruleset-1",
        name: "My Ruleset",
        source: "user",
        creator: "someone",
        content,
        settings: { actionTotalCap: 12 },
      }),
    ]);
    const catalogue = createRulesetCatalogue(loader);

    const loaded = await catalogue.load("mine");

    expect(loader.loadRulesetRowByDataswornId).toHaveBeenCalledWith("mine");
    expect(loaded).toEqual({
      id: "user-ruleset-1",
      name: "My Ruleset",
      package: content,
      settings: { actionTotalCap: 12 },
    });
  });

  it("rejects with the resolve failure when a Datasworn id's row read fails, instead of reading as missing (#455)", async () => {
    const loader = fakeLoader(builtInRows);
    loader.loadRulesetRowByDataswornId.mockRejectedValue(
      new Error("rulesets request failed: boom"),
    );
    const catalogue = createRulesetCatalogue(loader);

    await expect(catalogue.load("mine")).rejects.toThrow("boom");
  });

  it("rejects a list when the catalogue read fails, instead of reading as empty", async () => {
    const loader = fakeLoader(builtInRows);
    loader.listRulesetRows.mockRejectedValue(new Error("rulesets request failed: boom"));
    const catalogue = createRulesetCatalogue(loader);

    await expect(catalogue.list()).rejects.toThrow("boom");
  });

  it("loads a mounted ruleset when the table read fails, as at signed-out start-up", async () => {
    const frontier = {
      _id: "frontier",
      type: "ruleset",
    } as unknown as Datasworn.Ruleset;
    const loader = fakeLoader(builtInRows);
    loader.loadRulesetRow.mockRejectedValue(new Error("rulesets request failed: boom"));
    loader.loadMounted.mockResolvedValue({
      name: "Frontier Ruleset",
      package: frontier,
      settings: {},
    });
    const catalogue = createRulesetCatalogue(loader);

    const loaded = await catalogue.load("frontier");
    expect(loaded.package).toBe(frontier);
  });

  it("still rejects with the read failure when no mounted ruleset matches either", async () => {
    const loader = fakeLoader(builtInRows);
    loader.loadRulesetRow.mockRejectedValue(new Error("rulesets request failed: boom"));
    const catalogue = createRulesetCatalogue(loader);

    await expect(catalogue.load("user-ruleset-1")).rejects.toThrow("boom");
  });

  it("rejects an unknown id with a message naming it", async () => {
    const catalogue = createRulesetCatalogue(fakeLoader(builtInRows));

    await expect(catalogue.load("nope")).rejects.toThrow("nope");
  });

  it("lists a mounted ruleset with no row yet and returns its raw settings", async () => {
    const frontier = {
      _id: "frontier",
      type: "ruleset",
    } as unknown as Datasworn.Ruleset;
    const loader = fakeLoader(builtInRows);
    loader.listMounted.mockResolvedValue([
      {
        id: "frontier",
        name: "Frontier Ruleset",
        source: "mounted",
        hasRow: false,
        creator: null,
      },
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
      hasRow: false,
      creator: null,
    });

    const loaded = await catalogue.load("frontier");
    expect(loaded.package).toBe(frontier);
    expect(loaded.settings).toEqual({ actionTotalCap: 12 });
  });

  it("lists a mounted ruleset that has a row once, and loads it from the config files", async () => {
    const frontier = {
      _id: "frontier",
      type: "ruleset",
    } as unknown as Datasworn.Ruleset;
    const loader = fakeLoader([
      ...builtInRows,
      tableRow({ id: "frontier", name: "Frontier Ruleset", source: "mounted" }),
    ]);
    loader.listMounted.mockResolvedValue([
      {
        id: "frontier",
        name: "Frontier Ruleset",
        source: "mounted",
        hasRow: false,
        creator: null,
      },
    ]);
    loader.loadMounted.mockResolvedValue({
      name: "Frontier Ruleset",
      package: frontier,
      settings: { actionTotalCap: 12 },
    });
    const catalogue = createRulesetCatalogue(loader);

    const entries = await catalogue.list();
    expect(entries.filter((entry) => entry.id === "frontier")).toEqual([
      {
        id: "frontier",
        name: "Frontier Ruleset",
        source: "mounted",
        hasRow: true,
        creator: null,
      },
    ]);

    const loaded = await catalogue.load("frontier");
    expect(loaded.package).toBe(frontier);
    expect(loaded.settings).toEqual({ actionTotalCap: 12 });
  });

  it("names the missing file when a mounted row's config file is gone", async () => {
    const loader = fakeLoader([
      ...builtInRows,
      tableRow({ id: "frontier", name: "Frontier Ruleset", source: "mounted" }),
    ]);
    // loadMounted answers undefined by default: the file is gone, but the
    // row from stack start stays (#298).
    const catalogue = createRulesetCatalogue(loader);

    await expect(catalogue.load("frontier")).rejects.toThrow(
      "file is missing on the server",
    );
    await expect(catalogue.load("frontier")).rejects.toThrow("frontier");
  });

  it("does not call the default loader when the catalogue is imported", async () => {
    await import("../rulesetCatalogue");

    expect(defaultLoader.loadBuiltIn).not.toHaveBeenCalled();
    expect(defaultLoader.listMounted).not.toHaveBeenCalled();
    expect(defaultLoader.loadMounted).not.toHaveBeenCalled();
    expect(defaultLoader.listRulesetRows).not.toHaveBeenCalled();
    expect(defaultLoader.loadRulesetRow).not.toHaveBeenCalled();
    expect(defaultLoader.loadRulesetRowByDataswornId).not.toHaveBeenCalled();
  });

  it("does not call the loader when the catalogue is created", () => {
    const loader = fakeLoader();

    createRulesetCatalogue(loader);

    expect(loader.loadBuiltIn).not.toHaveBeenCalled();
    expect(loader.listMounted).not.toHaveBeenCalled();
    expect(loader.loadMounted).not.toHaveBeenCalled();
    expect(loader.listRulesetRows).not.toHaveBeenCalled();
    expect(loader.loadRulesetRow).not.toHaveBeenCalled();
    expect(loader.loadRulesetRowByDataswornId).not.toHaveBeenCalled();
  });
});
