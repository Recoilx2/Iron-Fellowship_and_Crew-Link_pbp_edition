import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";

// The plot steps section left the World page (#851): its Story tab
// shows the campaign's chapters and scenes instead. The plot step store
// and calls stay until their own ticket, but the component that
// rendered them is gone, with its browser spec, and nothing may name it
// again. Mirrors the same gate the adventure page keeps (#838).

/** This file is the one place the section's name may still appear. */
const THIS_FILE =
  "src/pages/World/WorldSheetPage/__tests__/plotStepsSectionGone.test.ts";

// vitest shims __dirname in both its node and jsdom environments.
const repoRoot = join(__dirname, "..", "..", "..", "..", "..");

function sourceFiles(dir: string): string[] {
  if (!existsSync(dir)) {
    return [];
  }
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) {
      return sourceFiles(path);
    }
    return /\.tsx?$/.test(entry) ? [path] : [];
  });
}

describe("the World page's plot steps section stays gone (#851)", () => {
  it("found the repository the sources live in", () => {
    expect(existsSync(join(repoRoot, "package.json"))).toBe(true);
    expect(
      existsSync(join(repoRoot, "src/pages/World/WorldSheetPage"))
    ).toBe(true);
  });

  it("has no plot steps section and no plot steps browser spec", () => {
    expect(
      existsSync(join(repoRoot, "src/components/features/worlds/PlotSteps"))
    ).toBe(false);
    expect(existsSync(join(repoRoot, "e2e/world-plot-steps.spec.ts"))).toBe(
      false
    );
  });

  it("is neither imported nor rendered anywhere else in src or e2e", () => {
    const files = [
      ...sourceFiles(join(repoRoot, "src")),
      ...sourceFiles(join(repoRoot, "e2e")),
    ];
    // A scan that found no files would pass while proving nothing.
    expect(files.length).toBeGreaterThan(0);

    const offenders = files
      .filter((file) => readFileSync(file, "utf8").includes("PlotStepsSection"))
      .map((file) => relative(repoRoot, file).split(sep).join("/"));

    expect(offenders).toEqual([THIS_FILE]);
  });
});
