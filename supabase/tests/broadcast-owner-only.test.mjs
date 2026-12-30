import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const migrationsDir = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "migrations"
);

const loadMigrations = () =>
  readdirSync(migrationsDir)
    .filter((name) => name.endsWith(".sql"))
    .sort()
    .map((name) => ({
      name,
      sql: readFileSync(join(migrationsDir, name), "utf8"),
    }));

// The checker below is a heuristic over SQL text (ticket #1268). If it
// ever reports a table that is safe for a reason the heuristic cannot
// see, name the table here with that reason instead of weakening the
// check for every table; an allowlisted table is also dropped from
// the owner-gated list the cases assert on. Empty today: no table
// needs it.
const ALLOWLIST = new Map([
//  ["table_name", "safe because ..."],
]);

// SQL text heuristic (ticket #1268): line-leading `--` comments are
// dropped so a comment mentioning a create or a broadcast call cannot
// pose as the statement it describes.
const stripLineComments = (sql) => sql.replace(/^[^\S\n]*--.*$/gm, "");

const NAME = String.raw`(?:"([^"]+)"|([A-Za-z_]\w*))`;

const balancedParens = (text, openIndex) => {
  let depth = 0;
  for (let i = openIndex; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === "'") {
      i += 1;
      while (i < text.length) {
        if (text[i] !== "'") {
          i += 1;
        } else if (text[i + 1] === "'") {
          i += 1;
        } else {
          break;
        }
      }
    } else if (ch === "(") {
      depth += 1;
    } else if (ch === ")") {
      depth -= 1;
      if (depth === 0) return text.slice(openIndex + 1, i);
    }
  }
  return text.slice(openIndex + 1);
};

const usingClauseOf = (statement) => {
  const match = /\bUSING\s*\(/i.exec(statement);
  if (!match) return "";
  return balancedParens(statement, match.index + match[0].length - 1);
};

// A SELECT policy restricts a table to one user when its USING clause
// names the signed-in user or an owner helper: auth.uid(), or a
// called function whose name ends `_owner` / `_owner_of`.
const isOwnerGatedUsing = (using) => {
  if (/auth\.uid\s*\(\s*\)/i.test(using)) return true;
  for (const match of using.matchAll(/(?:[A-Za-z_]\w*\.)*([A-Za-z_]\w*)\s*\(/g)) {
    const fn = match[1].toLowerCase();
    if (fn.endsWith("_owner") || fn.endsWith("_owner_of")) return true;
  }
  return false;
};

// Reads migrations in filename order and reports every owner-gated
// table attached to private.broadcast_gm_only_change() that the last
// definition of that function does not send a refresh-only publish.
// `files` is a list of { name, sql }. Each violation names its table
// and the migration file holding that last definition.
export function checkBroadcastOwnerOnly(files) {
  const ordered = [...files].sort((a, b) =>
    a.name < b.name ? -1 : a.name > b.name ? 1 : 0
  );

  const policiesByTable = new Map();
  const triggersByName = new Map();
  let lastFunction = null;
  let policySeq = 0;

  for (const file of ordered) {
    const sql = stripLineComments(file.sql);
    const events = [];

    for (const m of sql.matchAll(
      new RegExp(String.raw`DROP\s+POLICY\s+(?:IF\s+EXISTS\s+)?${NAME}\s+ON\s+(?:[A-Za-z_]\w*\.)?([A-Za-z_]\w*)`, "gi")
    )) {
      events.push({ index: m.index, kind: "dropPolicy", name: m[1] ?? m[2], table: m[3] });
    }
    for (const m of sql.matchAll(
      new RegExp(String.raw`CREATE\s+POLICY\s+${NAME}\s+ON\s+(?:[A-Za-z_]\w*\.)?([A-Za-z_]\w*)`, "gi")
    )) {
      const end = sql.indexOf(";", m.index);
      const statement = sql.slice(m.index, end === -1 ? undefined : end);
      const command = /\bFOR\s+(SELECT|INSERT|UPDATE|DELETE|ALL)\b/i.exec(statement);
      events.push({
        index: m.index,
        kind: "createPolicy",
        name: m[1] ?? m[2],
        table: m[3],
        command: (command?.[1] ?? "ALL").toUpperCase(),
        using: usingClauseOf(statement),
      });
    }
    for (const m of sql.matchAll(
      new RegExp(String.raw`DROP\s+TRIGGER\s+(?:IF\s+EXISTS\s+)?${NAME}`, "gi")
    )) {
      events.push({ index: m.index, kind: "dropTrigger", name: m[1] ?? m[2] });
    }
    for (const m of sql.matchAll(
      new RegExp(String.raw`CREATE\s+TRIGGER\s+${NAME}[^;]*;`, "gi")
    )) {
      const statement = m[0];
      const table = /\bON\s+(?:[A-Za-z_]\w*\.)?([A-Za-z_]\w*)/i.exec(statement);
      const fn = /\bEXECUTE\s+FUNCTION\s+(?:([A-Za-z_]\w*)\.)?([A-Za-z_]\w*)\s*\(/i.exec(statement);
      if (table && fn) {
        events.push({
          index: m.index,
          kind: "createTrigger",
          name: m[1] ?? m[2],
          table: table[1],
          schema: fn[1] ?? null,
          fn: fn[2],
        });
      }
    }

    events.sort((a, b) => a.index - b.index);
    for (const event of events) {
      if (event.kind === "dropPolicy") {
        policiesByTable.get(event.table)?.delete(event.name);
      } else if (event.kind === "createPolicy") {
        policySeq += 1;
        if (!policiesByTable.has(event.table)) {
          policiesByTable.set(event.table, new Map());
        }
        policiesByTable.get(event.table).set(event.name, {
          command: event.command,
          using: event.using,
          seq: policySeq,
        });
      } else if (event.kind === "dropTrigger") {
        triggersByName.delete(event.name);
      } else if (event.kind === "createTrigger") {
        triggersByName.set(event.name, {
          table: event.table,
          schema: event.schema,
          fn: event.fn,
        });
      }
    }

    for (const m of sql.matchAll(
      /CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+private\.broadcast_gm_only_change\s*\(\s*\)/gi
    )) {
      const rest = sql.slice(m.index);
      const asMatch = /\bAS\s+(\$[A-Za-z_][A-Za-z0-9_]*\$|\$\$)/i.exec(rest);
      if (!asMatch) continue;
      const delim = asMatch[1];
      const bodyStart = m.index + asMatch.index + asMatch[0].length;
      const bodyEnd = sql.indexOf(delim, bodyStart);
      lastFunction = {
        migration: file.name,
        body: bodyEnd === -1 ? sql.slice(bodyStart) : sql.slice(bodyStart, bodyEnd),
      };
    }
  }

  const attachedTables = [
    ...new Set(
      [...triggersByName.values()]
        .filter((t) => t.fn === "broadcast_gm_only_change" && (!t.schema || t.schema === "private"))
        .map((t) => t.table)
    ),
  ].sort();

  const ownerGatedTables = attachedTables.filter((table) => {
    const selectPolicies = [...(policiesByTable.get(table)?.values() ?? [])]
      .filter((p) => p.command === "SELECT" || p.command === "ALL")
      .sort((a, b) => a.seq - b.seq);
    const last = selectPolicies[selectPolicies.length - 1];
    return last ? isOwnerGatedUsing(last.using) : false;
  });

  const violations = [];
  if (lastFunction) {
    const { body, migration } = lastFunction;
    const fullPublish = /realtime\.broadcast_changes\s*\(|broadcast_realtime_key_delete\s*\(/i;
    const hasFullPublish = fullPublish.test(body);
    const refreshTables = new Set();
    const fullTables = new Set();

    // Branch-local heuristic: a table named in a TG_TABLE_NAME branch
    // that refreshes (and does not full-publish) is credited as
    // refresh-only. A full publish placed outside any such branch for
    // a credited table would slip past; the definitions in the
    // migrations publish from inside the branch chain.

    for (const m of body.matchAll(
      /\b(?:IF|ELSIF)\s+TG_TABLE_NAME\s+(?:IN\s*\(([^)]*)\)|=\s*'([^']+)')\s+THEN/gi
    )) {
      const tables = m[1]
        ? [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1])
        : [m[2]];
      const rest = body.slice(m.index + m[0].length);
      const branchEnd = /\bELSIF\b|\bELSE\b|\bEND\s+IF\b/i.exec(rest);
      const segment = branchEnd ? rest.slice(0, branchEnd.index) : rest;
      const callsFull = fullPublish.test(segment);
      const callsRefresh = /broadcast_realtime_refresh\s*\(/i.test(segment);
      if (callsFull) {
        for (const table of tables) fullTables.add(table);
      } else if (callsRefresh) {
        for (const table of tables) refreshTables.add(table);
      }
    }

    for (const table of ownerGatedTables) {
      if (fullTables.has(table)) {
        violations.push({
          table,
          migration,
          reason: `${migration} sends this owner-gated table a full-row or key-delete broadcast instead of only a private.broadcast_realtime_refresh refresh`,
        });
      } else if (!refreshTables.has(table) && hasFullPublish) {
        violations.push({
          table,
          migration,
          reason: `${migration} does not send this owner-gated table only a private.broadcast_realtime_refresh refresh; its other branches still publish full rows or keys with realtime.broadcast_changes / broadcast_realtime_key_delete`,
        });
      }
    }
    violations.sort((a, b) => (a.table < b.table ? -1 : a.table > b.table ? 1 : 0));
  }

  return {
    functionMigration: lastFunction?.migration ?? null,
    attachedTables,
    ownerGatedTables,
    violations,
  };
}

const formatViolations = (violations) =>
  violations
    .map((v) => `${v.table} (${v.migration}): ${v.reason}`)
    .join("; ");

const checked = (files) => {
  const result = checkBroadcastOwnerOnly(files);
  return {
    ...result,
    ownerGatedTables: result.ownerGatedTables.filter((t) => !ALLOWLIST.has(t)),
    violations: result.violations.filter((v) => !ALLOWLIST.has(v.table)),
  };
};

const OWNER_ONLY_MIGRATION =
  "20270126000000_assistant_broadcast_owner_only.sql";
const EXPECTED_OWNER_GATED = [
  "assistant_conversations",
  "assistant_messages",
  "assistant_proposals",
];
const SHARED_TABLES = [
  "assistant_outline_versions",
  "world_location_gm_details",
  "world_npc_gm_details",
  "world_plot_steps",
];

describe("owner-only tables never broadcast full rows (#1268)", () => {
  it("finds no violation on the current migrations and finds the three assistant tables owner-gated", () => {
    const result = checked(loadMigrations());

    assert.deepEqual(
      [...result.ownerGatedTables].sort(),
      EXPECTED_OWNER_GATED,
      "the three assistant tables are not the owner-gated ones found"
    );
    assert.deepEqual(
      result.violations,
      [],
      `owner-only tables broadcast rows: ${formatViolations(result.violations)}`
    );
  });

  it("reports the three assistant tables when the owner-only broadcast migration is left out", () => {
    const files = loadMigrations().filter(
      (f) => f.name !== OWNER_ONLY_MIGRATION
    );
    const result = checked(files);

    assert.deepEqual(
      result.violations.map((v) => v.table).sort(),
      EXPECTED_OWNER_GATED,
      `expected the three assistant tables, got: ${formatViolations(result.violations)}`
    );
    for (const violation of result.violations) {
      assert.equal(
        violation.migration,
        "20270123000000_assistant_proposals.sql",
        `${violation.table} does not name the last remaining broadcast definition`
      );
      assert.match(violation.reason, /refresh/i);
    }
  });

  it("does not report the shared outline, world or plot-step tables", () => {
    const cases = [
      loadMigrations(),
      loadMigrations().filter((f) => f.name !== OWNER_ONLY_MIGRATION),
    ];
    for (const files of cases) {
      const result = checked(files);
      // The shared tables really are attached to the broadcast, so
      // their absence means the checker judged them shared, not that
      // it could not see them.
      for (const table of SHARED_TABLES) {
        assert.ok(
          result.attachedTables.includes(table),
          `${table} is not attached to broadcast_gm_only_change`
        );
        assert.ok(
          !result.ownerGatedTables.includes(table),
          `${table} is wrongly owner-gated`
        );
        assert.ok(
          !result.violations.some((v) => v.table === table),
          `${table} is wrongly reported`
        );
      }
    }
  });
});
