import { describe, expect, it } from "vitest";
import { profileFor } from "config/rulesetProfile";
import { usesLegacyTracks } from "../specialTrackStyle";

describe("special track style", () => {
  it("keeps the shipped systems' styles", () => {
    expect(
      usesLegacyTracks(profileFor({ _id: "classic", title: "Ironsworn" }), {
        bonds: { label: "Bonds" },
      }),
    ).toBe(false);
    expect(
      usesLegacyTracks(profileFor({ _id: "starforged", title: "Starforged" }), {
        quests: { label: "Quests" },
      }),
    ).toBe(true);
  });

  it("renders a replacement's own special tracks as progress tracks by default", () => {
    expect(
      usesLegacyTracks(profileFor({ _id: "frontier", title: "Frontier" }), {
        legacy_of_oaths: { label: "Legacy of Oaths" },
      }),
    ).toBe(false);
  });

  it("uses legacy tracks when a replacement declares legacy labels", () => {
    expect(
      usesLegacyTracks(profileFor({ _id: "frontier", title: "Frontier" }), {
        bonds: { label: "Bonds" },
      }),
    ).toBe(true);
  });
});
