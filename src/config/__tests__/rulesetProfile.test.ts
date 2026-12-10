import { describe, expect, it } from "vitest";
import type { AskTheOracle } from "config/system.config";
import { DefaultNPCSpecies } from "types/NPCs.type";
import { TrackTypes } from "types/Track.type";
import { profileFor, profileForSettingKey } from "../rulesetProfile";
import type { RulesetProfile } from "../rulesetProfile";

const ASK_THE_ORACLE: Record<AskTheOracle, string> = {
  almost_certain:
    "move.oracle_rollable:classic/fate/ask_the_oracle.almost_certain",
  likely: "move.oracle_rollable:classic/fate/ask_the_oracle.likely",
  fifty_fifty: "move.oracle_rollable:classic/fate/ask_the_oracle.fifty_fifty",
  unlikely: "move.oracle_rollable:classic/fate/ask_the_oracle.unlikely",
  small_chance:
    "move.oracle_rollable:classic/fate/ask_the_oracle.small_chance",
};

const CLASSIC_PROFILE: RulesetProfile = {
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
      fray: "Combat Track",
      vow: "Vow",
      journey: "Journey",
      delveSite: "Delve Site",
      sceneChallenge: "Scene Challenge",
      clock: "Clock",
    },
    baseTrackTypes: [
      TrackTypes.Vow,
      TrackTypes.Fray,
      TrackTypes.Journey,
    ],
    expansionTrackTypes: {
      delve: [TrackTypes.DelveSite],
      lodestar: [TrackTypes.SceneChallenge],
    },
    expansionMoveIds: {
      lodestar: {
        sceneChallenge: "move:lodestar/scene_challenge/finish_the_scene",
      },
    },
    legacyMoveIds: {
      continueALegacy: "move:starforged/legacy/continue_a_legacy",
      earnExperience: "move:starforged/legacy/earn_experience",
    },
  },
  world: {
    settingKey: "ironlands",
    locationConfigKey: "ironlands",
    defaultNpcSpecies: DefaultNPCSpecies.Ironlander,
  },
  oracles: {
    askTheOracle: ASK_THE_ORACLE,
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
    },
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
      fray: "Combat Track",
      vow: "Vow",
      journey: "Expedition",
      delveSite: "Delve Site",
      sceneChallenge: "Scene Challenge",
      clock: "Clock",
    },
    baseTrackTypes: [
      TrackTypes.Vow,
      TrackTypes.Fray,
      TrackTypes.Journey,
      TrackTypes.SceneChallenge,
    ],
    expansionTrackTypes: {
      delve: [TrackTypes.DelveSite],
      lodestar: [TrackTypes.SceneChallenge],
    },
    expansionMoveIds: {
      lodestar: {
        sceneChallenge: "move:lodestar/scene_challenge/finish_the_scene",
      },
    },
    legacyMoveIds: {
      continueALegacy: "move:starforged/legacy/continue_a_legacy",
      earnExperience: "move:starforged/legacy/earn_experience",
    },
  },
  world: {
    settingKey: "the_forge",
    locationConfigKey: "forge",
  },
  oracles: {
    askTheOracle: {
      almost_certain:
        "move.oracle_rollable:starforged/fate/ask_the_oracle.almost_certain",
      likely: "move.oracle_rollable:starforged/fate/ask_the_oracle.likely",
      fifty_fifty:
        "move.oracle_rollable:starforged/fate/ask_the_oracle.fifty_fifty",
      unlikely: "move.oracle_rollable:starforged/fate/ask_the_oracle.unlikely",
      small_chance:
        "move.oracle_rollable:starforged/fate/ask_the_oracle.small_chance",
    },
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

describe("profileFor", () => {
  it.each([
    ["classic", "Ironsworn", CLASSIC_PROFILE],
    ["starforged", "Starforged", STARFORGED_PROFILE],
  ])("profiles %s with today's game-system values", (id, title, expected) => {
    expect(profileFor({ _id: id, title })).toEqual(expected);
  });

  it.each([
    ["the_forge", STARFORGED_PROFILE],
    ["ironlands", CLASSIC_PROFILE],
    ["some_other_setting", CLASSIC_PROFILE],
  ])("profiles the setting key %s (world sheet, decision #297)", (key, expected) => {
    expect(profileForSettingKey(key)).toEqual(expected);
  });

  it("gives an unknown Datasworn id the generic profile with its own name", () => {
    expect(profileFor({ _id: "my_game", title: "My Game" })).toEqual({
      ...CLASSIC_PROFILE,
      id: "my_game",
      name: "My Game",
      isShipped: false,
      labels: {
        ...CLASSIC_PROFILE.labels,
        game: "My Game",
        specialTracks: "Special Tracks",
      },
    });
  });
});
