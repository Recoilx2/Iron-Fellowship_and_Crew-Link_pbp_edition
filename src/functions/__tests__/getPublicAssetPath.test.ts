import { describe, expect, it } from "vitest";
import { profileFor } from "config/rulesetProfile";
import { getPublicAssetPath } from "../getPublicAssetPath";

describe("getPublicAssetPath", () => {
  it("uses the starforged profile's folder", () => {
    const profile = profileFor({ _id: "starforged", title: "Starforged" });

    expect(getPublicAssetPath("crew.png", profile)).toBe(
      "/assets/starforged/crew.png",
    );
  });

  it("uses the default folder for an unknown ruleset", () => {
    const profile = profileFor({ _id: "my_game", title: "My Game" });

    expect(getPublicAssetPath("crew.png", profile)).toBe(
      "/assets/ironsworn/crew.png",
    );
  });
});
