/**
 * Emits the built-in rulesets' Datasworn JSON as static files during the
 * Vite build (ticket #405, decision #416): the GM assistant's server
 * fetches built-in rulesets from the web container, so the build writes
 * each built-in package to `dist/rulesets/builtin/<id>.json`, which the
 * site container serves at `/rulesets/builtin/<id>.json` beside the
 * config-file rulesets nginx serves at `/config/`.
 *
 * The plugin writes the raw package JSON the app already bundles; it adds
 * no dependency and no deploy step (the web image build already runs
 * Vite). The server reads only `moves` and `oracles` from these files.
 *
 * The emission happens in `generateBundle`, not `writeBundle`: Rollup
 * writes every output file before `writeBundle` runs, so an asset emitted
 * there would never reach disk. `generateBundle` runs while the bundle is
 * still in memory and `emitFile` adds the asset to it.
 */
import type { Plugin } from "vite";
import { includedRulesets } from "./rulesets";

/** The URL path (under the site root) the built-in ruleset JSON is served at. */
export const BUILTIN_RULESETS_PATH = "/rulesets/builtin";

/** The write seam the plugin uses; tests inject a fake. */
export interface EmitFileWriter {
  writeFile(path: string, content: string): void;
}

/** The default writer: emits into Vite's bundle via `emitFile`. */
interface EmitFileContext {
  emitFile(file: { type: "asset"; fileName: string; source: string }): void;
}

/**
 * Builds the Vite plugin that writes each built-in ruleset's Datasworn
 * JSON to `rulesets/builtin/<id>.json` in the bundle. The writer seam
 * keeps the test off the real filesystem and the real packages. The
 * built-in ids come from the same `includedRulesets` registry the client
 * catalogue loads them from, so a new built-in is emitted automatically.
 */
export function emitBuiltinRulesetsPlugin(
  writer?: EmitFileWriter,
): Plugin {
  return {
    name: "emit-builtin-rulesets",
    apply: "build",
    async generateBundle(this: EmitFileContext) {
      for (const id of Object.keys(includedRulesets)) {
        const pkg = await includedRulesets[id].load();
        const content = JSON.stringify(pkg);
        const fileName = `rulesets/builtin/${id}.json`;
        if (writer) {
          writer.writeFile(fileName, content);
        } else {
          this.emitFile({ type: "asset", fileName, source: content });
        }
      }
    },
  };
}
