import { describe, expect, it } from "vitest";
import { getPageTitle } from "../getPageTitle";

describe("getPageTitle", () => {
  it("names the page, then the app", () => {
    expect(getPageTitle("Kira", "Iron Fellowship")).toBe(
      "Kira | Iron Fellowship"
    );
  });

  it("uses the app name alone while the page has no name", () => {
    expect(getPageTitle("", "Test Table")).toBe("Test Table");
    expect(getPageTitle(undefined, "Test Table")).toBe("Test Table");
    expect(getPageTitle("   ", "Test Table")).toBe("Test Table");
  });

  it("trims the page name", () => {
    expect(getPageTitle(" Kira ", "Iron Fellowship")).toBe(
      "Kira | Iron Fellowship"
    );
  });
});
