/**
 * Tests for the web build emitting the built-in rulesets' Datasworn JSON
 * as static files (ticket #405, decision #416): the GM assistant's server
 * fetches built-in rulesets from the web container, so the Vite build must
 * write each built-in ruleset's package JSON to a static path the site
 * container serves.
 *
 * The plugin emits in `generateBundle` (Rollup writes output files before
 * `writeBundle` runs, so an asset emitted there would never reach disk).
 * The test drives the same hook the build calls, through the injected
 * writer seam, and checks the emitted paths and JSON shape.
 */
import { describe, expect, it } from "vitest";
import { emitBuiltinRulesetsPlugin, BUILTIN_RULESETS_PATH } from "./emitBuiltinRulesets";

describe("emitBuiltinRulesetsPlugin", () => {
  it("names the static path the server fetches built-in rulesets from", () => {
    expect(BUILTIN_RULESETS_PATH).toBe("/builtin-rulesets");
  });

  it("emits in generateBundle, the hook that runs before files hit disk", () => {
    const plugin = emitBuiltinRulesetsPlugin({ writeFile: () => {} });
    expect(typeof plugin.generateBundle).toBe("function");
    expect(plugin.writeBundle).toBeUndefined();
  });

  it("emits each built-in ruleset's JSON to its static path", async () => {
    const written = new Map<string, string>();
    const plugin = emitBuiltinRulesetsPlugin({
      writeFile: (path: string, content: string) => {
        written.set(path, content);
      },
    });
    const hook = plugin.generateBundle as (this: unknown) => Promise<void>;
    expect(typeof hook).toBe("function");
    await hook.call(plugin);

    // Both built-in rulesets are emitted.
    const paths = [...written.keys()].sort();
    expect(paths).toEqual([
      "builtin-rulesets/classic.json",
      "builtin-rulesets/starforged.json",
    ]);

    // Each file carries a Datasworn ruleset package.
    for (const [path, content] of written) {
      const parsed = JSON.parse(content) as Record<string, unknown>;
      expect(parsed.type).toBe("ruleset");
      expect(typeof parsed._id).toBe("string");
      expect(parsed.moves).toBeDefined();
      expect(parsed.oracles).toBeDefined();
      // The path matches the ruleset id.
      const id = path.replace("builtin-rulesets/", "").replace(".json", "");
      expect(["classic", "starforged"]).toContain(id);
    }
  });

  it("emits valid JSON that round-trips", async () => {
    const written = new Map<string, string>();
    const plugin = emitBuiltinRulesetsPlugin({
      writeFile: (path: string, content: string) => {
        written.set(path, content);
      },
    });
    const hook = plugin.generateBundle as (this: unknown) => Promise<void>;
    await hook.call(plugin);

    for (const content of written.values()) {
      const parsed = JSON.parse(content) as Record<string, unknown>;
      expect(parsed.datasworn_version).toBeDefined();
      expect(parsed.title).toBeDefined();
    }
  });
});
