import { describe, expect, it } from "vitest";
import { BASE_ROUTES, basePaths, openPaths } from "routes";
import {
  PLAYSET_ROUTES,
  constructPlaysetBuilderPath,
  constructPlaysetPath,
  playsetPaths,
} from "pages/Playsets/routes";

describe("Adventures route (#730)", () => {
  it("lives at /adventures", () => {
    expect(basePaths[BASE_ROUTES.PLAYSETS]).toBe("/adventures");
  });

  it("is for signed-in people only, so it is not an open path", () => {
    expect(openPaths).not.toContain("/adventures");
    expect(openPaths).not.toContain("/playsets");
  });

  it("gives one adventure a page at its id, beside its builder", () => {
    expect(playsetPaths[PLAYSET_ROUTES.PAGE]).toBe(":playsetId");
    expect(playsetPaths[PLAYSET_ROUTES.BUILDER]).toBe(":playsetId/builder");
    expect(constructPlaysetPath("abc-123")).toBe("/adventures/abc-123");
    expect(constructPlaysetBuilderPath("abc-123")).toBe(
      "/adventures/abc-123/builder"
    );
  });
});
