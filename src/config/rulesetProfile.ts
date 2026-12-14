import type { Datasworn } from "@datasworn-community/core";
import type { AskTheOracle } from "config/system.config";
import type { DefaultNPCSpecies } from "types/NPCs.type";
import {
  TrackTypes,
  type ProgressTracks,
  type TrackSectionTracks,
} from "types/Track.type";

/** Ask-the-oracle oracle-table ids, keyed by the shipped ruleset id. */
export const shippedAskTheOracleIds: Record<
  "classic" | "starforged",
  Record<AskTheOracle, string>
> = {
  classic: {
    almost_certain:
      "move.oracle_rollable:classic/fate/ask_the_oracle.almost_certain",
    likely: "move.oracle_rollable:classic/fate/ask_the_oracle.likely",
    fifty_fifty: "move.oracle_rollable:classic/fate/ask_the_oracle.fifty_fifty",
    unlikely: "move.oracle_rollable:classic/fate/ask_the_oracle.unlikely",
    small_chance:
      "move.oracle_rollable:classic/fate/ask_the_oracle.small_chance",
  },
  starforged: {
    almost_certain:
      "move.oracle_rollable:starforged/fate/ask_the_oracle.almost_certain",
    likely: "move.oracle_rollable:starforged/fate/ask_the_oracle.likely",
    fifty_fifty:
      "move.oracle_rollable:starforged/fate/ask_the_oracle.fifty_fifty",
    unlikely: "move.oracle_rollable:starforged/fate/ask_the_oracle.unlikely",
    small_chance:
      "move.oracle_rollable:starforged/fate/ask_the_oracle.small_chance",
  },
};

type TrackMoveKey = ProgressTracks | TrackTypes.SceneChallenge;

/** Every value the in-scope features read per shipped game today. */
export interface RulesetProfile {
  /** The package's Datasworn id, which is the profile key. */
  id: string;
  name: string;
  /** True for the shipped built-in profiles; the generic profile is not shipped. */
  isShipped: boolean;
  isStarforged: boolean;
  labels: {
    game: string;
    impacts: string;
    /** The campaign character card's track heading. */
    characterTracks: string;
    /** The character sheet's special-track heading. */
    specialTracks: string;
    /** "locations" or "sectors" in the world empty state. */
    locations: string;
    journey: string;
    defaultAssets: string;
  };
  initiative: {
    has: string;
    doesNot: string;
    doesNotShort: string;
    outOfCombat: string;
  };
  tracks: {
    moveIds: Record<TrackMoveKey, string>;
    usesLegacyTracks: boolean;
    showExperience: boolean;
    /** Label for each track type; a generic profile maps its own progress tracks onto these. */
    typeLabels: Record<TrackSectionTracks, string>;
    /** Track types this ruleset makes available before any expansion is selected. */
    baseTrackTypes: TrackSectionTracks[];
    /** Expansion id to the track types that expansion makes available. */
    expansionTrackTypes: Record<string, TrackSectionTracks[]>;
    /** Expansion id to move ids for the track types it provides. */
    expansionMoveIds: Record<string, Partial<Record<TrackMoveKey, string>>>;
    legacyMoveIds: {
      continueALegacy: string;
      earnExperience: string;
    };
  };
  world: {
    /** The setting key a new world starts with. */
    settingKey: string;
    /** The locations config key the map and location dialogs read. */
    locationConfigKey: string;
    defaultNpcSpecies?: DefaultNPCSpecies;
  };
  oracles: {
    askTheOracle: Record<AskTheOracle, string>;
    characterNames: string[];
    joinCharacterNames: boolean;
    npcNames: string | string[];
    npcNamesBySpecies?: Record<DefaultNPCSpecies, string | string[]>;
    npcRole: string;
    npcDisposition: string;
    npcGoal: string;
    npcCallsign?: string;
    npcDescriptor?: string;
    npcFirstLook?: string;
    npcActivity?: string;
    npcRevealedAspect?: string;
  };
  assets: {
    /** Folder under `/assets/` that holds the shipped pictures. */
    publicFolder: string;
    shared: boolean;
  };
  maps: {
    variant: "ironsworn" | "starforged";
  };
}

const expansionTrackTypes: RulesetProfile["tracks"]["expansionTrackTypes"] = {
  delve: [TrackTypes.DelveSite],
  lodestar: [TrackTypes.SceneChallenge],
};

const expansionMoveIds: RulesetProfile["tracks"]["expansionMoveIds"] = {
  lodestar: {
    [TrackTypes.SceneChallenge]:
      "move:lodestar/scene_challenge/finish_the_scene",
  },
};

const legacyMoveIds: RulesetProfile["tracks"]["legacyMoveIds"] = {
  continueALegacy: "move:starforged/legacy/continue_a_legacy",
  earnExperience: "move:starforged/legacy/earn_experience",
};

const IRONSWORN_PROFILE: RulesetProfile = {
  id: "classic",
  name: "Ironsworn",
  isShipped: true,
  isStarforged: false,
  labels: {
    game: "Ironsworn",
    impacts: "Debilities",
    characterTracks: "XP and Bonds",
    specialTracks: "Legacy Tracks",
    locations: "locations",
    journey: "Journey",
    defaultAssets:
      "When playing with the default rules, you should choose three assets when creating your character.",
  },
  initiative: {
    has: "Has Initiative",
    doesNot: "Does not have Initiative",
    doesNotShort: "No Initiative",
    outOfCombat: "Out of Combat",
  },
  tracks: {
    moveIds: {
      vow: "move:classic/quest/fulfill_your_vow",
      journey: "move:classic/adventure/reach_your_destination",
      fray: "move:classic/combat/end_the_fight",
      delveSite: "move:delve/delve/locate_your_objective",
      bondProgress: "",
      sceneChallenge: "",
    },
    usesLegacyTracks: false,
    showExperience: true,
    typeLabels: {
      [TrackTypes.Fray]: "Combat Track",
      [TrackTypes.Vow]: "Vow",
      [TrackTypes.Journey]: "Journey",
      [TrackTypes.DelveSite]: "Delve Site",
      [TrackTypes.SceneChallenge]: "Scene Challenge",
      [TrackTypes.Clock]: "Clock",
    },
    baseTrackTypes: [TrackTypes.Vow, TrackTypes.Fray, TrackTypes.Journey],
    expansionTrackTypes,
    expansionMoveIds,
    legacyMoveIds,
  },
  world: {
    settingKey: "ironlands",
    locationConfigKey: "ironlands",
    defaultNpcSpecies: "ironlander" as DefaultNPCSpecies,
  },
  oracles: {
    askTheOracle: shippedAskTheOracleIds.classic,
    characterNames: [
      "classic/oracles/name/ironlander/a",
      "classic/oracles/name/ironlander/b",
    ],
    joinCharacterNames: false,
    npcNames: [
      "classic/oracles/name/ironlander/a",
      "classic/oracles/name/ironlander/b",
    ],
    npcNamesBySpecies: {
      ironlander: [
        "classic/oracles/name/ironlander/a",
        "classic/oracles/name/ironlander/b",
      ],
      elf: "classic/oracles/name/elf",
      giant: "classic/oracles/name/other/giants",
      varou: "classic/oracles/name/other/varou",
      troll: "classic/oracles/name/other/trolls",
      other: [
        "classic/oracles/name/ironlander/a",
        "classic/oracles/name/ironlander/b",
      ],
    } as Record<DefaultNPCSpecies, string | string[]>,
    npcRole: "classic/oracles/character/role",
    npcDisposition: "delve/oracles/character/disposition",
    npcGoal: "classic/oracles/character/goal",
    npcDescriptor: "classic/oracles/character/descriptor",
    npcActivity: "delve/oracles/character/activity",
  },
  assets: {
    publicFolder: "ironsworn",
    shared: false,
  },
  maps: {
    variant: "ironsworn",
  },
};

const STARFORGED_PROFILE: RulesetProfile = {
  id: "starforged",
  name: "Starforged",
  isShipped: true,
  isStarforged: true,
  labels: {
    game: "Starforged",
    impacts: "Impacts",
    characterTracks: "Legacy Tracks",
    specialTracks: "Legacy Tracks",
    locations: "sectors",
    journey: "Expedition",
    defaultAssets:
      "When playing with the default rules, you should choose the Starship asset, two path assets, and one other non-deed asset when creating your character.",
  },
  initiative: {
    has: "In Control",
    doesNot: "In a Bad Spot",
    doesNotShort: "In a Bad Spot",
    outOfCombat: "Out of Combat",
  },
  tracks: {
    moveIds: {
      vow: "move:starforged/quest/fulfill_your_vow",
      journey: "move:starforged/exploration/finish_an_expedition",
      fray: "move:starforged/combat/take_decisive_action",
      delveSite: "",
      bondProgress: "move:starforged/connection/forge_a_bond",
      sceneChallenge: "move:starforged/scene_challenge/finish_the_scene",
    },
    usesLegacyTracks: true,
    showExperience: false,
    typeLabels: {
      [TrackTypes.Fray]: "Combat Track",
      [TrackTypes.Vow]: "Vow",
      [TrackTypes.Journey]: "Expedition",
      [TrackTypes.DelveSite]: "Delve Site",
      [TrackTypes.SceneChallenge]: "Scene Challenge",
      [TrackTypes.Clock]: "Clock",
    },
    baseTrackTypes: [
      TrackTypes.Vow,
      TrackTypes.Fray,
      TrackTypes.Journey,
      TrackTypes.SceneChallenge,
    ],
    expansionTrackTypes,
    expansionMoveIds,
    legacyMoveIds,
  },
  world: {
    settingKey: "the_forge",
    locationConfigKey: "forge",
  },
  oracles: {
    askTheOracle: shippedAskTheOracleIds.starforged,
    characterNames: [
      "starforged/oracles/characters/name/given",
      "starforged/oracles/characters/name/family_name",
    ],
    joinCharacterNames: true,
    npcNames: [
      "starforged/oracles/characters/name/given",
      "starforged/oracles/characters/name/family_name",
    ],
    npcRole: "starforged/oracles/characters/role",
    npcDisposition: "starforged/oracles/characters/initial_disposition",
    npcGoal: "starforged/oracles/characters/goal",
    npcCallsign: "starforged/oracles/characters/name/callsign",
    npcFirstLook: "starforged/oracles/characters/first_look",
    npcRevealedAspect: "starforged/oracles/characters/revealed_aspect",
  },
  assets: {
    publicFolder: "starforged",
    shared: true,
  },
  maps: {
    variant: "starforged",
  },
};

/**
 * The shipped profile whose new worlds start with this setting key.
 * Worlds carry no ruleset (decision #277), so a page with only a world
 * (the world sheet, decision #297) reads its profile from the setting
 * key; every other key, the classic one included, is the classic
 * profile.
 */
export function profileForSettingKey(settingKey: string): RulesetProfile {
  return settingKey === STARFORGED_PROFILE.world.settingKey
    ? STARFORGED_PROFILE
    : IRONSWORN_PROFILE;
}

/**
 * The profile for a ruleset id alone, for records that carry the id but
 * no package (a campaign's or character's `rulesetId`). The id stands in
 * for the title, which only names the generic profile of an unknown id;
 * its setting key is the Ironsworn one either way.
 */
export function profileForRulesetId(rulesetId: string): RulesetProfile {
  return profileFor({ _id: rulesetId, title: rulesetId });
}

/**
 * The profile for a loaded package, keyed by its Datasworn id. Unknown ids
 * reuse the Ironsworn profile (today's fallback) under their own name.
 */
export function profileFor(
  ruleset: Pick<Datasworn.Ruleset, "_id" | "title">,
): RulesetProfile {
  switch (ruleset._id) {
    case "classic":
      return IRONSWORN_PROFILE;
    case "starforged":
      return STARFORGED_PROFILE;
    default:
      return {
        ...IRONSWORN_PROFILE,
        id: ruleset._id,
        name: ruleset.title,
        isShipped: false,
        labels: {
          ...IRONSWORN_PROFILE.labels,
          game: ruleset.title,
          specialTracks: "Special Tracks",
        },
      };
  }
}
