import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const repoDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

// The session briefing prints only the `## Project-specific rules` section of
// `docs/agents/project.md`, cut at `RULES_CAP` characters in
// `tools/agents/ticketlib/session.py`; anything past the cap is silently not
// read by the agents the rules were written for. #705 pushed the section past
// the cap and nothing caught it. This test mirrors `project_rules` there
// (comments dropped, section body trimmed) and reads the cap from that file,
// so the two cannot drift.
describe("project rules briefing cap", () => {
  it("keeps the Project-specific rules section within the briefing cap", () => {
    const sessionPy = readFileSync(
      join(repoDir, "tools/agents/ticketlib/session.py"),
      "utf8",
    );
    const capMatch = sessionPy.match(/^RULES_CAP\s*=\s*(\d+)/m);
    assert.ok(
      capMatch,
      "could not find `RULES_CAP = <n>` in tools/agents/ticketlib/session.py; " +
        "update this test's regex if the cap line moved or was renamed",
    );
    const cap = Number(capMatch[1]);

    // Python's read_text translates CRLF to LF; match it so a CRLF checkout
    // measures the same length the briefing does.
    const projectMd = readFileSync(
      join(repoDir, "docs/agents/project.md"),
      "utf8",
    ).replace(/\r\n/g, "\n").replace(/<!--.*?-->/gs, "");
    const heading = projectMd.match(/^##\s+Project-specific rules\s*$/m);
    assert.ok(
      heading,
      "could not find the `## Project-specific rules` heading in docs/agents/project.md",
    );
    const rest = projectMd.slice(heading.index + heading[0].length);
    const nextHeading = rest.match(/^##\s/m);
    const body = (nextHeading ? rest.slice(0, nextHeading.index) : rest).trim();
    // Python's len() counts code points; spreading does the same in JS.
    const length = [...body].length;

    assert.ok(
      length <= cap,
      `the Project-specific rules section in docs/agents/project.md is ${length} ` +
        `characters, over the briefing cap of ${cap} (RULES_CAP in ` +
        `tools/agents/ticketlib/session.py); trim or move a rule so nothing is ` +
        `silently cut off from the briefing agents read`,
    );
  });
});
