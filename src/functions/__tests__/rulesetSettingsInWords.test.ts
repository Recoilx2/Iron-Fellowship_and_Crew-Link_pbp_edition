import { describe, expect, it } from "vitest";
import { RULESET_SETTINGS } from "config/rulesetSettings";
import {
  describeRulesetSetting,
  describeRulesetSettings,
} from "functions/rulesetSettingsInWords";

// Seam under test: the settings-in-words helper's public results (#726).
// A ruleset's settings read as sentences a family at the table can
// follow, never as JSON; a setting the helper does not know shows its
// name and "custom value".

const NO_BRACES_OR_QUOTES = /[{}[\]"'`]/;

describe("describeRulesetSettings", () => {
  for (const [name, source] of [
    ["Ironsworn", { id: "classic", package: { _id: "classic", title: "Ironsworn" } }],
    ["Starforged", { id: "starforged", package: { _id: "starforged", title: "Starforged" } }],
    ["a ruleset with no settings", {}],
  ] as const) {
    it(`turns every registered setting's default into a plain sentence for ${name}`, () => {
      const sentences = describeRulesetSettings(source);

      expect(sentences.map((sentence) => sentence.name)).toEqual(
        RULESET_SETTINGS.map((setting) => setting.name)
      );
      for (const sentence of sentences) {
        expect(sentence.label.length).toBeGreaterThan(0);
        expect(sentence.text.length).toBeGreaterThan(0);
        expect(`${sentence.label}: ${sentence.text}`).not.toMatch(
          NO_BRACES_OR_QUOTES
        );
        expect(sentence.text).not.toContain("custom value");
        expect(sentence.text).not.toContain("undefined");
        expect(sentence.text).not.toContain("[object");
      }
    });
  }

  it("says momentum burn the way the design reads", () => {
    const burn = describeRulesetSettings({}).find(
      (sentence) => sentence.name === "momentumBurn"
    );

    expect(burn).toEqual({
      name: "momentumBurn",
      label: "Momentum burn",
      text: "on; momentum runs from −6 to 10 and starts at 2",
    });
  });

  it("names the other defaults in words", () => {
    const byName = Object.fromEntries(
      describeRulesetSettings({
        id: "classic",
        package: { _id: "classic", title: "Ironsworn" },
      }).map((sentence) => [sentence.name, sentence.text])
    );

    expect(byName.actionTotalCap).toBe("an action total is capped at 10");
    expect(byName.progressTracks).toBe("Combat, Vow and Journey");
    expect(byName.oracleThresholds).toBe(
      "every odds uses the default oracle tables"
    );
    expect(byName.journeyPrompt).toBe("off");
  });

  it("reads stored values over the defaults", () => {
    const byName = Object.fromEntries(
      describeRulesetSettings({
        settings: {
          actionTotalCap: 12,
          momentumBurn: {
            enabled: false,
            min: -5,
            max: 8,
            startingValue: 1,
            liftOnTie: true,
            negativeMomentumCancels: false,
          },
          oracleThresholds: {
            likely: "classic/oracles/other/likely",
            small_chance: "classic/oracles/other/small",
          },
          journeyPrompt: {
            hexes: 3,
            moveId: "classic/moves/adventure/undertake_a_journey",
          },
        },
      }).map((sentence) => [sentence.name, sentence.text])
    );

    expect(byName.actionTotalCap).toBe("an action total is capped at 12");
    expect(byName.momentumBurn).toBe(
      "off; momentum runs from −5 to 8 and starts at 1; a burn also lifts on a tie; negative momentum does not cancel a die"
    );
    expect(byName.oracleThresholds).toBe(
      "Likely and Small chance use other oracle tables; the rest use the default tables"
    );
    expect(byName.journeyPrompt).toBe(
      "on; every 3 hexes the party travels, it is asked to roll Undertake a journey"
    );
  });

  it("lists a stored setting it does not know by name as a custom value", () => {
    const sentences = describeRulesetSettings({
      settings: { houseRule: { anything: [1, 2] } },
    });

    expect(sentences[sentences.length - 1]).toEqual({
      name: "houseRule",
      label: "houseRule",
      text: "custom value",
    });
    expect(
      sentences.slice(0, -1).map((sentence) => sentence.name)
    ).toEqual(RULESET_SETTINGS.map((setting) => setting.name));
  });
});

describe("describeRulesetSetting", () => {
  it("shows an unknown setting's name and custom value, never its JSON", () => {
    expect(describeRulesetSetting("houseRule", { a: 1 })).toEqual({
      label: "houseRule",
      text: "custom value",
    });
  });

  it("shows advancement paths in words (#1389): None for none, each path with its sources and cost", () => {
    expect(describeRulesetSetting("advancement", [])).toEqual({
      label: "Advancement paths",
      text: "None",
    });
    expect(
      describeRulesetSetting("advancement", [
        {
          asset: "asset:invented/path/ranger",
          from: ["asset:invented/path/scout"],
          xp: 3,
        },
        {
          asset: "asset:invented/path/pathfinder",
          from: ["asset:invented/path/scout", "asset:invented/path/ranger"],
          count: 2,
          xp: 5,
        },
        {
          asset: "asset:invented/path/warden",
          from: ["asset:invented/path/ranger", "asset:invented/path/pathfinder"],
          xp: 8,
        },
      ]).text,
    ).toBe(
      "Ranger from Scout for 3 experience; Pathfinder from any 2 of Scout and Ranger for 5 experience; Warden from any 1 of Ranger and Pathfinder for 8 experience",
    );
    expect(describeRulesetSetting("advancement", null).text).toBe("None");
    expect(describeRulesetSetting("advancement", "ranger").text).toBe(
      "custom value",
    );
    expect(describeRulesetSetting("advancement", [{ asset: 3 }]).text).toBe(
      "custom value",
    );
  });

  it("shows retired assets by name: one, several joined in words, and None for none (#762)", () => {
    const one = describeRulesetSetting("retiredAssets", [
      "asset:classic/companion/hawk",
    ]);
    expect(one).toEqual({ label: "Retired assets", text: "Hawk" });
    expect(`${one.label}: ${one.text}`).toBe("Retired assets: Hawk");

    const several = describeRulesetSetting("retiredAssets", [
      "asset:classic/companion/hawk",
      "asset:classic/companion/wolf",
      "asset:classic/companion/cat",
    ]);
    expect(`${several.label}: ${several.text}`).toBe(
      "Retired assets: Hawk, Wolf and Cat"
    );

    const none = describeRulesetSetting("retiredAssets", []);
    expect(`${none.label}: ${none.text}`).toBe("Retired assets: None");
  });

  it("shows a known setting holding a value of the wrong shape as a custom value", () => {
    expect(describeRulesetSetting("momentumBurn", "yes")).toEqual({
      label: "Momentum burn",
      text: "custom value",
    });
    expect(describeRulesetSetting("actionTotalCap", { a: 1 })).toEqual({
      label: "Action total cap",
      text: "custom value",
    });
  });
});
