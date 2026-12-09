import { describe, expect, it } from "vitest";
import { profileFor } from "config/rulesetProfile";
import {
  getAvailableTrackTypes,
  getTrackTypeLabel,
} from "../trackTypeLabels";
import { TrackTypes } from "types/Track.type";

const classic = profileFor({ _id: "classic", title: "Ironsworn" });
const starforged = profileFor({ _id: "starforged", title: "Starforged" });
const frontier = profileFor({ _id: "frontier", title: "Frontier" });

describe("track labels and availability", () => {
  it("keeps shipped Ironsworn and Starforged labels", () => {
    expect(getTrackTypeLabel(classic, TrackTypes.Fray)).toBe("Combat Track");
    expect(getTrackTypeLabel(classic, TrackTypes.Journey)).toBe("Journey");
    expect(getTrackTypeLabel(starforged, TrackTypes.Journey)).toBe(
      "Expedition",
    );
    expect(getAvailableTrackTypes(classic, [])).toEqual([
      TrackTypes.Vow,
      TrackTypes.Fray,
      TrackTypes.Journey,
      TrackTypes.Clock,
    ]);
    expect(getAvailableTrackTypes(starforged, [])).toEqual([
      TrackTypes.Vow,
      TrackTypes.Fray,
      TrackTypes.Journey,
      TrackTypes.SceneChallenge,
      TrackTypes.Clock,
    ]);
  });

  it("uses a generic ruleset's own progress track labels", () => {
    const progressTracks = ["Oath", "Trail", "Peril"];
    expect(getTrackTypeLabel(frontier, TrackTypes.Fray, progressTracks)).toBe(
      "Oath",
    );
    expect(getTrackTypeLabel(frontier, TrackTypes.Vow, progressTracks)).toBe(
      "Trail",
    );
    expect(
      getTrackTypeLabel(frontier, TrackTypes.Journey, progressTracks),
    ).toBe("Peril");
    expect(getTrackTypeLabel(frontier, TrackTypes.Clock, progressTracks)).toBe(
      "Clock",
    );
  });

  it("follows the profile's expansion track types", () => {
    expect(getAvailableTrackTypes(classic, ["delve", "lodestar"])).toEqual([
      TrackTypes.Vow,
      TrackTypes.Fray,
      TrackTypes.Journey,
      TrackTypes.DelveSite,
      TrackTypes.SceneChallenge,
      TrackTypes.Clock,
    ]);

    expect(
      getAvailableTrackTypes(frontier, ["delve"], ["Oath", "Trail", "Peril"]),
    ).toEqual([
      TrackTypes.Vow,
      TrackTypes.Fray,
      TrackTypes.Journey,
      TrackTypes.DelveSite,
      TrackTypes.Clock,
    ]);

    expect(
      getAvailableTrackTypes(frontier, [], [
        "Oath",
        "Trail",
        "Peril",
        "Scene Challenge",
      ]),
    ).toContain(TrackTypes.SceneChallenge);
  });
});
