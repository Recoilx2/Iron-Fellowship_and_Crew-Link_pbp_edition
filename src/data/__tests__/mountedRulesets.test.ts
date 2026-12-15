import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import {
  loadMountedManifest,
  parseMountedRulesetListRef,
  MOUNTED_MANIFEST_PATH,
  type MountedManifest,
} from "../mountedRulesets";

const { logError } = vi.hoisted(() => ({ logError: vi.fn() }));
vi.mock("functions/errorReference", () => ({ logError }));

const PACKAGE_PATH = "/config/rulesets/mounted_e2e.json";
const source = {
  title: "Mounted Test Expansion",
  url: "https://example.com/mounted-e2e",
  license: "https://creativecommons.org/licenses/by/4.0",
  date: "2026-11-27",
  authors: [{ name: "Stack Template" }],
};

function expansion(overrides: Record<string, unknown> = {}) {
  return {
    _id: "mounted_e2e",
    type: "expansion",
    datasworn_version: "0.3.0",
    ruleset: "classic",
    ...source,
    oracles: {},
    moves: {},
    assets: {},
    ...overrides,
  };
}

function manifest(overrides: Partial<MountedManifest> = {}): MountedManifest {
  return {
    version: 1,
    expansions: [
      {
        id: "mounted_e2e",
        path: PACKAGE_PATH,
        name: "Mounted Test Expansion",
        type: "expansion",
        isHomebrew: true,
      },
    ],
    ...overrides,
  };
}

function stubFetch(responses: Record<string, unknown>) {
  const fetchMock = vi.fn(async (input: unknown) => {
    const url =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.pathname
          : (input as { url: string }).url;
    if (!(url in responses)) {
      return { ok: false, status: 404, json: async () => ({}) } as Response;
    }
    return {
      ok: true,
      status: 200,
      json: async () => structuredClone(responses[url]),
    } as Response;
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const fixture = (name: string) =>
  JSON.parse(
    readFileSync(new URL(`../../../supabase/site/${name}`, import.meta.url), "utf8"),
  );

describe("loadMountedManifest", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("loads valid packages from the mounted manifest", async () => {
    const rulesetData = {
      _id: "mounted_ruleset",
      type: "ruleset",
      datasworn_version: "0.3.0",
      ...source,
      rules: {
        stats: {},
        condition_meters: {},
        special_tracks: {},
        impacts: {},
        tags: {},
      },
      oracles: {},
      moves: {},
      assets: {},
    };
    const fetchMock = stubFetch({
      [MOUNTED_MANIFEST_PATH]: manifest({
        ruleset: {
          id: "mounted_ruleset",
          path: "/config/rulesets/mounted_ruleset.json",
          name: "Mounted Ruleset",
          type: "ruleset",
        },
      }),
      "/config/rulesets/mounted_ruleset.json": rulesetData,
      [PACKAGE_PATH]: expansion(),
    });

    const result = await loadMountedManifest();

    expect(result.manifest.version).toBe(1);
    expect(result.packages.map(({ ref }) => ref.id)).toEqual([
      "mounted_ruleset",
      "mounted_e2e",
    ]);
    expect(result.packages[0].data._id).toBe("mounted_ruleset");
    expect(result.packages[1].data._id).toBe("mounted_e2e");
    expect(fetchMock).toHaveBeenCalledTimes(3);
    // The validation URL uses a synthetic origin; fetches must stay
    // same-origin by going through the root-relative pathname.
    expect(fetchMock).toHaveBeenCalledWith("/config/rulesets/mounted_e2e.json");
    expect(logError).not.toHaveBeenCalled();
  });

  it("treats an absent manifest as an empty mount", async () => {
    stubFetch({});

    const result = await loadMountedManifest();

    expect(result.packages).toEqual([]);
    expect(logError).not.toHaveBeenCalled();
  });

  it("skips a package that fails the Datasworn schema, logging all its problems", async () => {
    stubFetch({
      [MOUNTED_MANIFEST_PATH]: manifest(),
      [PACKAGE_PATH]: expansion({ title: 42, url: 42 }),
    });

    const result = await loadMountedManifest();

    expect(result.packages).toEqual([]);
    expect(logError).toHaveBeenCalledOnce();
    const message = String(
      (
        logError as unknown as {
          mock: { calls: [string, { message?: string }][] };
        }
      ).mock.calls[0]?.[1]?.message ?? "",
    );
    expect(message).toContain("data.title");
    expect(message).toContain("data.url");
  });

  it("skips a package with the wrong Datasworn version", async () => {
    stubFetch({
      [MOUNTED_MANIFEST_PATH]: manifest(),
      [PACKAGE_PATH]: expansion({ datasworn_version: "0.2.0" }),
    });

    const result = await loadMountedManifest();

    expect(result.packages).toEqual([]);
    expect(logError).toHaveBeenCalledOnce();
  });

  it("skips traversal and absolute-URL package paths without fetching them", async () => {
    const fetchMock = stubFetch({
      [MOUNTED_MANIFEST_PATH]: manifest({
        expansions: [
          {
            id: "traversal",
            path: "/config/rulesets/../secret.json",
            name: "Traversal",
            type: "expansion",
          },
          {
            id: "absolute",
            path: "https://evil.example/config/rulesets/evil.json",
            name: "Absolute",
            type: "expansion",
          },
          {
            id: "encoded",
            path: "/config/rulesets/%2e%2e/secret.json",
            name: "Encoded",
            type: "expansion",
          },
        ],
      }),
    });

    const result = await loadMountedManifest();

    expect(result.packages).toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(logError).toHaveBeenCalledTimes(3);
  });

  it("skips duplicate manifest ids", async () => {
    stubFetch({
      [MOUNTED_MANIFEST_PATH]: manifest({
        expansions: [
          manifest().expansions[0],
          {
            ...manifest().expansions[0],
            path: "/config/rulesets/duplicate.json",
          },
        ],
      }),
      [PACKAGE_PATH]: expansion(),
      "/config/rulesets/duplicate.json": expansion(),
    });

    const result = await loadMountedManifest();

    expect(result.packages.map(({ ref }) => ref.id)).toEqual(["mounted_e2e"]);
    expect(logError).toHaveBeenCalledOnce();
  });

  it("skips a package whose id does not match its ref, and loads an expansion for another ruleset", async () => {
    stubFetch({
      [MOUNTED_MANIFEST_PATH]: manifest({
        expansions: [
          manifest().expansions[0],
          {
            id: "other_ruleset",
            path: "/config/rulesets/other_ruleset.json",
            name: "Other Ruleset",
            type: "expansion",
          },
        ],
      }),
      [PACKAGE_PATH]: expansion({ _id: "wrong_id" }),
      "/config/rulesets/other_ruleset.json": expansion({
        _id: "other_ruleset",
        ruleset: "starforged",
      }),
    });

    const result = await loadMountedManifest();

    expect(result.packages.map(({ ref }) => ref.id)).toEqual([
      "other_ruleset",
    ]);
    expect(
      (result.packages[0].data as { ruleset?: string }).ruleset,
    ).toBe("starforged");
    expect(logError).toHaveBeenCalledOnce();
  });

  it("loads the example config-file ruleset and ignores retired replacement keys with a log line", async () => {
    const manifestData = fixture("config/rulesets/manifest.json");
    manifestData.ruleset.replacesBase = true;
    const frontier = fixture("config/rulesets/frontier.json");
    frontier["x-branding"] = {
      appName: "Frontier Fellowship",
      theme: "hinterlands",
    };
    const fetchMock = stubFetch({
      [MOUNTED_MANIFEST_PATH]: manifestData,
      "/config/rulesets/frontier.json": frontier,
      [PACKAGE_PATH]: fixture("config/rulesets/mounted_e2e.json"),
    });

    const result = await loadMountedManifest();

    expect(result.packages.map(({ ref }) => ref.id)).toEqual([
      "frontier",
      "mounted_e2e",
    ]);
    expect(result.packages[0].ref).not.toHaveProperty("replacesBase");
    expect(fetchMock).toHaveBeenCalledWith("/config/rulesets/frontier.json");
    const messages = (
      logError as unknown as {
        mock: { calls: [string, { message?: string }][] };
      }
    ).mock.calls.map((call) => String(call[1]?.message ?? ""));
    expect(messages.some((m) => m.includes("replacesBase"))).toBe(true);
    expect(messages.some((m) => m.includes("x-branding"))).toBe(true);
  });

  it("loads a mounted ruleset with an expansion for another ruleset", async () => {
    stubFetch({
      [MOUNTED_MANIFEST_PATH]: manifest({
        ruleset: {
          id: "mounted_ruleset",
          path: "/config/rulesets/mounted_ruleset.json",
          name: "Mounted Ruleset",
          type: "ruleset",
        },
      }),
      "/config/rulesets/mounted_ruleset.json": {
        _id: "mounted_ruleset",
        type: "ruleset",
        datasworn_version: "0.3.0",
        ...source,
        rules: {
          stats: {},
          condition_meters: {},
          special_tracks: {},
          impacts: {},
          tags: {},
        },
        oracles: {},
        moves: {},
        assets: {},
      },
      [PACKAGE_PATH]: expansion({ ruleset: "classic" }),
    });

    const result = await loadMountedManifest();

    expect(result.packages.map(({ ref }) => ref.id)).toEqual([
      "mounted_ruleset",
      "mounted_e2e",
    ]);
    expect(logError).not.toHaveBeenCalled();
  });

  it("accepts the Datasworn fixtures shipped in the stack template", async () => {
    stubFetch({
      [MOUNTED_MANIFEST_PATH]: fixture("config/rulesets/manifest.json"),
      "/config/rulesets/frontier.json": fixture(
        "config/rulesets/frontier.json",
      ),
      [PACKAGE_PATH]: fixture("config/rulesets/mounted_e2e.json"),
    });

    const result = await loadMountedManifest();

    expect(result.packages.map(({ ref }) => ref.id)).toEqual([
      "frontier",
      "mounted_e2e",
    ]);
    expect(result.packages[0].data.type).toBe("ruleset");
    expect(result.packages[1].ref.name).toBe("Mounted Test Expansion");
    expect(result.packages[1].data.type).toBe("expansion");
    expect(logError).not.toHaveBeenCalled();
  });

  it("parses the manifest ruleset ref for listing, ignoring a retired replacement key with a log line", () => {
    expect(
      parseMountedRulesetListRef({
        id: "frontier",
        name: "Frontier Ruleset",
        type: "ruleset",
        replacesBase: true,
      }),
    ).toEqual({ id: "frontier", name: "Frontier Ruleset" });
    expect(logError).toHaveBeenCalledOnce();

    expect(
      parseMountedRulesetListRef({ id: "Bad Id", name: "Nope", type: "ruleset" }),
    ).toBeUndefined();
    expect(
      parseMountedRulesetListRef({
        id: "frontier",
        name: "Frontier Ruleset",
        type: "expansion",
      }),
    ).toBeUndefined();
    expect(parseMountedRulesetListRef("frontier")).toBeUndefined();
    expect(logError).toHaveBeenCalledOnce();
  });
});
