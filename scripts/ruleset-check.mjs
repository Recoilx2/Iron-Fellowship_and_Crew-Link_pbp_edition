// `npm run ruleset:check <file>` (#1389): checks a ruleset file the way
// import does and prints every problem, one per line, with its path.
// Exit code 0 only when the file is clean; 1 for a problem or an unreadable
// file; 2 for wrong usage. It runs the app's own check (src/data/rulesetCheck.ts),
// bundled on the fly with esbuild so the TypeScript and the tsconfig's
// import paths resolve under plain Node, with no browser and no Supabase.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
if (args.length !== 1 || args[0].startsWith("-")) {
  console.error("Usage: npm run ruleset:check <file>");
  process.exit(2);
}

let text;
try {
  text = readFileSync(resolve(args[0]), "utf8");
} catch (error) {
  console.error(`Cannot read ${args[0]}: ${error.code ?? error.message}`);
  process.exit(1);
}

const bundled = await build({
  entryPoints: [resolve(root, "src/data/rulesetCheck.ts")],
  tsconfig: resolve(root, "tsconfig.json"),
  bundle: true,
  write: false,
  platform: "node",
  format: "esm",
  logLevel: "silent",
});
const source = bundled.outputFiles[0].text;
const { rulesetCheckReport } = await import(
  `data:text/javascript;base64,${Buffer.from(source).toString("base64")}`
);

const report = rulesetCheckReport(text);
if (report.ok) {
  console.log(report.lines.join("\n"));
} else {
  console.error(report.lines.join("\n"));
  process.exitCode = 1;
}
