// Fails when the same lower-case top-level helper is defined in more than
// one non-test module under src/. A copied helper is a mechanical pattern,
// so lint catches it instead of each review re-flagging it as advisory
// Duplicated Code (incident: spec #247, where `isRecord` alone reached
// eight verbatim copies; #525 made it one shared helper and this check
// keeps it that way). Upper-case names (components) are legitimately
// reused and are out of scope. Copies that are currently allowed are
// listed, each with a reason and marked for review, in
// duplicate-helpers-allowlist.json next to this script; this script only
// reads files. It lists and parses sources through the shared
// scripts/source-scan.mjs walker (the installed `typescript` package, no
// new dependency), the same walker supabase/tests/import-cycles.test.mjs
// uses, so the two checks cannot drift into copied copies of it.
import { readFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { listSourceFiles, parseSourceFile } from "./source-scan.mjs";

const scriptsDir = dirname(fileURLToPath(import.meta.url));
const repoDir = join(scriptsDir, "..");
const srcDir = join(repoDir, "src");
const allowlistPath = join(scriptsDir, "duplicate-helpers-allowlist.json");

// Lower-case helper names defined at the top level of one file: function
// declarations, and variable declarations whose value is directly a
// function or arrow function.
function helperNames(text, file) {
  const source = parseSourceFile(text, file);
  const names = [];
  for (const statement of source.statements) {
    if (ts.isFunctionDeclaration(statement) && statement.name && /^[a-z]/.test(statement.name.text)) {
      names.push(statement.name.text);
    } else if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (
          ts.isIdentifier(declaration.name) &&
          /^[a-z]/.test(declaration.name.text) &&
          declaration.initializer &&
          (ts.isArrowFunction(declaration.initializer) ||
            ts.isFunctionExpression(declaration.initializer))
        ) {
          names.push(declaration.name.text);
        }
      }
    }
  }
  return names;
}

function findDuplicates() {
  const byName = new Map(); // name -> Set of src-relative files
  for (const file of listSourceFiles(srcDir)) {
    const rel = relative(repoDir, file).split(sep).join("/");
    for (const name of helperNames(readFileSync(file, "utf8"), file)) {
      if (!byName.has(name)) byName.set(name, new Set());
      byName.get(name).add(rel);
    }
  }
  return [...byName.entries()]
    .filter(([, files]) => files.size > 1)
    .map(([name, files]) => ({ name, files: [...files].sort() }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

function readAllowlist() {
  const errors = [];
  let text;
  try {
    text = readFileSync(allowlistPath, "utf8");
  } catch (error) {
    return { allowed: new Map(), errors: [`allowlist cannot be read: ${error.message}`] };
  }
  let entries;
  try {
    entries = JSON.parse(text);
  } catch (error) {
    return { allowed: new Map(), errors: [`allowlist is not valid JSON: ${error.message}`] };
  }
  if (!Array.isArray(entries)) {
    return { allowed: new Map(), errors: ["allowlist must be a JSON array of {name, reason, review} entries"] };
  }
  const allowed = new Map();
  for (const entry of entries) {
    const label = entry && typeof entry.name === "string" && entry.name ? `"${entry.name}"` : "(unnamed entry)";
    if (!entry || typeof entry.name !== "string" || !/^[a-z]/.test(entry.name)) {
      errors.push(`allowlist ${label}: name must be a lower-case helper name`);
      continue;
    }
    if (typeof entry.reason !== "string" || !entry.reason.trim()) {
      errors.push(`allowlist "${entry.name}": each entry must give a reason`);
    }
    if (entry.review !== true) {
      errors.push(`allowlist "${entry.name}": each entry must be marked for review (review: true)`);
    }
    if (allowed.has(entry.name)) {
      errors.push(`allowlist "${entry.name}": listed more than once`);
    }
    allowed.set(entry.name, entry);
  }
  return { allowed, errors };
}

const duplicates = findDuplicates();
const { allowed, errors } = readAllowlist();
const problems = [...errors];

for (const { name, files } of duplicates) {
  if (allowed.has(name)) continue;
  problems.push(
    `duplicate helper "${name}" defined in more than one module:\n${files.map((f) => `  ${f}`).join("\n")}`,
  );
}
// An entry that no longer matches a duplicate is stale: dropping it keeps
// a future copy of that name from being silently waved through.
for (const name of allowed.keys()) {
  if (!duplicates.some((d) => d.name === name)) {
    problems.push(`allowlist "${name}" is stale (no longer duplicated): remove the entry`);
  }
}

if (problems.length > 0) {
  console.error(
    "Copied helpers (see CODING_STANDARDS.md, \"Project rules\"):\n" +
      problems.map((p) => `- ${p}`).join("\n") +
      "\nReuse one shared helper, or allowlist the name in " +
      "scripts/duplicate-helpers-allowlist.json with a reason and marked for review.",
  );
  process.exit(1);
}
