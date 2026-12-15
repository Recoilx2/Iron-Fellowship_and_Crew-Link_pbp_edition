import type { RulesetProfile } from "config/rulesetProfile";
import { LEGACY_TrackTypes } from "types/LegacyTrack.type";

/**
 * Shipped profiles carry their special-track style; other rulesets reuse
 * progress tracks unless their own special tracks declare legacy labels.
 */
export function usesLegacyTracks(
  profile: RulesetProfile,
  specialTracks: Record<string, { label: string }>,
): boolean {
  if (profile.isShipped) return profile.tracks.usesLegacyTracks;
  return Object.values(specialTracks).some((track) =>
    Object.values(LEGACY_TrackTypes).includes(
      track.label.toLowerCase() as LEGACY_TrackTypes,
    ),
  );
}
