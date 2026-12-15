import type { RulesetProfile } from "config/rulesetProfile";
import {
  TrackSectionProgressTracks,
  TrackSectionTracks,
  TrackTypes,
} from "types/Track.type";

/** The three core labels of a shipped or replacement ruleset's track list. */
const CORE_TRACK_ORDER: TrackSectionProgressTracks[] = [
  TrackTypes.Fray,
  TrackTypes.Vow,
  TrackTypes.Journey,
];

/**
 * Shipped profiles carry their own track type labels. A generic profile
 * maps its ruleset's progress tracks onto the three canonical core track
 * keys so existing stored tracks need no migration.
 */
export function getTrackTypeLabel(
  profile: RulesetProfile,
  trackType: TrackSectionTracks,
  progressTracks?: string[],
): string {
  if (!profile.isShipped && progressTracks?.length) {
    const index = CORE_TRACK_ORDER.indexOf(
      trackType as TrackSectionProgressTracks,
    );
    const customLabel = index >= 0 ? progressTracks[index] : undefined;
    if (customLabel) return customLabel;
  }

  return profile.tracks.typeLabels[trackType];
}

/**
 * Track types available for creation: the profile's base types, the types
 * its selected expansions add, and a generic ruleset's own scene challenge
 * label when it declares one.
 */
export function getAvailableTrackTypes(
  profile: RulesetProfile,
  expansionIds: string[],
  progressTracks?: string[],
): TrackSectionTracks[] {
  const trackTypes: TrackSectionTracks[] = [...profile.tracks.baseTrackTypes];

  const addTrackType = (trackType: TrackSectionTracks) => {
    if (!trackTypes.includes(trackType)) {
      trackTypes.push(trackType);
    }
  };

  Object.entries(profile.tracks.expansionTrackTypes).forEach(
    ([expansionId, expansionTrackTypes]) => {
      if (expansionIds.includes(expansionId)) {
        expansionTrackTypes.forEach(addTrackType);
      }
    },
  );

  if (
    !profile.isShipped &&
    progressTracks?.some(
      (label) => label.trim().toLowerCase() === "scene challenge",
    )
  ) {
    addTrackType(TrackTypes.SceneChallenge);
  }

  addTrackType(TrackTypes.Clock);
  return trackTypes;
}
