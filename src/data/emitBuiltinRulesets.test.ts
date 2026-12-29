/**
 * Tests for the web build emitting the built-in rulesets' Datasworn JSON
 * as static files (ticket #405, decision #416): the GM assistant's server
 * fetches built-in rulesets from the web container, so the Vite build must
 * write each built-in ruleset's package JSON to a static path the site
 * container serves.
 *
 * The plugin emits in `generateBundle` (Rollup writes output files before
 * `writeBundle` runs, so an asset emitted there would never reach disk).
 * The test drives the same hook the build calls, capturing the files the
 * plugin passes to `emitFile` — the real emit path — and checks the
 * emitted paths and JSON shape.
 */
import { describe, expect, it, vi } from "vitest";
import { emitBuiltinRulesetsPlugin, BUILTIN_RULESETS_PATH } from "./emitBuiltinRulesets";

interface EmittedFile {
  type: string;
  fileName: string;
  source: string;
}

/** Drives the plugin's generateBundle hook with a capturing emitFile. */
async function collectEmitted(): Promise<EmittedFile[]> {
  const emitted: EmittedFile[] = [];
  const plugin = emitBuiltinRulesetsPlugin();
  const hook = plugin.generateBundle as (
    this: { emitFile: (file: EmittedFile) => void },
  ) => Promise<void>;
  expect(typeof hook).toBe("function");
  await hook.call({
    emitFile: (file) => {
      emitted.push(file);
    },
  });
  return emitted;
}

describe("emitBuiltinRulesetsPlugin", () => {
  it("names the static path the server fetches built-in rulesets from", () => {
    expect(BUILTIN_RULESETS_PATH).toBe("/builtin-rulesets");
  });

  it("emits in generateBundle, the hook that runs before files hit disk", () => {
    const plugin = emitBuiltinRulesetsPlugin();
    expect(typeof plugin.generateBundle).toBe("function");
    expect(plugin.writeBundle).toBeUndefined();
  });

  it("emits each built-in ruleset's JSON to its static path", async () => {
    const emitted = await collectEmitted();

    // Both built-in rulesets are emitted, at the paths the server reads
    // (supabase/functions/gm-assistant/rulesetContent.ts).
    const paths = emitted.map((file) => file.fileName).sort();
    expect(paths).toEqual([
      "builtin-rulesets/classic.json",
      "builtin-rulesets/starforged.json",
    ]);

    // Each file carries a Datasworn ruleset package.
    for (const file of emitted) {
      expect(file.type).toBe("asset");
      const parsed = JSON.parse(file.source) as Record<string, unknown>;
      expect(parsed.type).toBe("ruleset");
      expect(typeof parsed._id).toBe("string");
      expect(parsed.moves).toBeDefined();
      expect(parsed.oracles).toBeDefined();
      // The path matches the ruleset id.
      const id = file.fileName
        .replace("builtin-rulesets/", "")
        .replace(".json", "");
      expect(["classic", "starforged"]).toContain(id);
    }
  });

  it("emits through the hook's emitFile even when given a writer-shaped argument (#1248)", async () => {
    // The old test-only writer parameter is gone (#1236): the plugin
    // takes no writer, so emission always goes through the hook's
    // emitFile. Passing a writer-shaped object must not divert the
    // emission to it — this case fails if the writer parameter
    // returns, because the old code wrote through the writer and
    // never called emitFile.
    const writer = { writeFile: vi.fn() };
    const pluginFactory = emitBuiltinRulesetsPlugin as unknown as (
      writer?: unknown
    ) => ReturnType<typeof emitBuiltinRulesetsPlugin>;
    const plugin = pluginFactory(writer);
    const hook = plugin.generateBundle as (
      this: { emitFile: (file: EmittedFile) => void },
    ) => Promise<void>;
    const emitted: EmittedFile[] = [];
    await hook.call({
      emitFile: (file) => {
        emitted.push(file);
      },
    });

    expect(writer.writeFile).not.toHaveBeenCalled();
    expect(emitted.map((file) => file.fileName).sort()).toEqual([
      "builtin-rulesets/classic.json",
      "builtin-rulesets/starforged.json",
    ]);
  });

  it("emits valid JSON that round-trips", async () => {
    const emitted = await collectEmitted();

    expect(emitted.length).toBeGreaterThan(0);
    for (const file of emitted) {
      const parsed = JSON.parse(file.source) as Record<string, unknown>;
      expect(parsed.datasworn_version).toBeDefined();
      expect(parsed.title).toBeDefined();
    }
  });
});
