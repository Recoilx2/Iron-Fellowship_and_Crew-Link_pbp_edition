import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  needsQuietStack,
  opensModelPage,
  readSpecSources,
  usesStandIn,
} from "../../../e2e/specGroups";

/**
 * Ticket #1380: one stand-in model server serves the whole browser run,
 * and a spec that scripts it holds a lease. A spec that opens a page
 * which asks for the model list without holding the lease could be
 * answered from another spec's script, so each one must use it.
 */

/** Specs that open such a page but never reach the model on it. */
const EXEMPT: Record<string, string> = {
  "playset-legacy-address-forward.spec.ts":
    "a non-creator is refused before the builder mounts its conversation",
};

describe("browser specs that open a page which asks the model server", () => {
  const specs = readSpecSources(join(process.cwd(), "e2e"));

  it("finds the specs", () => {
    expect(specs.length).toBeGreaterThan(50);
  });

  it("every one of them holds the shared stand-in", () => {
    const loose = specs
      .filter(({ file }) => !(file in EXEMPT))
      .filter(({ source }) => opensModelPage(source) && !usesStandIn(source))
      .map(({ file }) => file);
    expect(loose).toEqual([]);
  });

  it("recognises a spec by what it opens", () => {
    expect(opensModelPage(`await signInAs(page, c, p, \`/x/\${id}/builder\`);`)).toBe(true);
    expect(opensModelPage(`page.getByRole("button", { name: "Assistant", exact: true })`)).toBe(true);
    expect(opensModelPage(`await page.getByRole("link", { name: "Open builder", exact: true }).click();`)).toBe(true);
    expect(opensModelPage(`page.getByRole("link", { name: "Open builder" })).toHaveAttribute(`)).toBe(false);
  });

  it("keeps the spec that expects an empty Adventures list out of the parallel groups", () => {
    const quiet = specs.filter(({ source }) => needsQuietStack(source));
    expect(quiet.map(({ file }) => file)).toEqual(["playset-archive.spec.ts"]);
  });
});
