/**
 * Emits the built-in rulesets' Datasworn JSON as static files during the
 * Vite build (ticket #405, decision #416): the GM assistant's server
 * fetches built-in rulesets from the web container, so the build writes
 * each built-in package to `dist/builtin-rulesets/<id>.json`, which the
 * site container serves at `/builtin-rulesets/<id>.json` beside the
 * config-file rulesets nginx serves at `/config/`.
 *
 * The output directory is `builtin-rulesets/`, not `rulesets/`: nginx's
 * `try_files $uri/` would match a physical `rulesets/` directory and
 * serve it instead of the SPA's index.html, breaking the `/rulesets`
 * page route.
 *
 * The plugin writes the raw package JSON the app already bundles; it adds
 * no dependency and no deploy step (the web image build already runs
 * Vite). The server reads only `moves` and `oracles` from these files.
 *
 * The emission happens in `generateBundle`, not `writeBundle`: Rollup
 * writes every output file before `writeBundle` runs, so an asset emitted
 * there would never reach disk. `generateBundle` runs while the bundle is
 * still in memory and `emitFile` adds the asset to it.
 *
 * This module imports only the Datasworn packages directly — not the
 * client catalogue (src/data/rulesets.ts), which pulls in path-aliased
 * imports (`functions/…`) that cannot resolve when Node loads
 * vite.config.ts directly in the Docker build. The built-in ids are
 * listed here; they match the catalogue's BUILT_IN_RULESETS.
 */
import type { Plugin } from "vite";

/** The URL path (under the site root) the built-in ruleset JSON is served at. */
export const BUILTIN_RULESETS_PATH = "/builtin-rulesets";

/**
 * The built-in ruleset ids and their package loaders. These match the
 * catalogue's BUILT_IN_RULESETS (src/data/rulesetCatalogue.ts); they are
 * listed here because this module must stay free of path-aliased imports
 * (see the header).
 */
const BUILT_IN_PACKAGES: Record<string, () => Promise<unknown>> = {
  classic: () =>
    import("@datasworn-community/ironsworn-classic").then((m) => m.classic),
  starforged: () =>
    import("@datasworn-community/starforged").then((m) => m.starforged),
};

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
 * keeps the test off the real filesystem and the real packages.
 */
export function emitBuiltinRulesetsPlugin(
  writer?: EmitFileWriter,
): Plugin {
  return {
    name: "emit-builtin-rulesets",
    apply: "build",
    async generateBundle(this: EmitFileContext) {
      for (const [id, load] of Object.entries(BUILT_IN_PACKAGES)) {
        const pkg = await load();
        const content = JSON.stringify(pkg);
        const fileName = `builtin-rulesets/${id}.json`;
        if (writer) {
          writer.writeFile(fileName, content);
        } else {
          this.emitFile({ type: "asset", fileName, source: content });
        }
      }
    },
  };
}
