# Research: cursed oracles and playsets (Datasworn / Sundered Isles)

Date: 2026-12-07. Read-only research; no files in `src/` were changed.
Installed data: `@datasworn-community/*` 0.3.0 (starforged-giveaways 0.3.1), `datasworn_version` 0.3.0.
Package repos (from each `package.json`): core = github.com/datasworn-community/datasworn,
official expansions = github.com/datasworn-community/official-content.

## 1. Cursed oracles

### Rule (what the game says)
- Sundered Isles (SI) adds an optional **cursed die**: a separate d10 rolled alongside the oracle dice.
  Publisher page (https://tomkinpress.com/pages/sundered-isles): "Roll this cursed die alongside your
  oracle dice when checking for an answer on a random table." ... "Is it a 10?" ... "If so, your answer
  is cursed, and you should use the cursed version of that table."
- The trigger (d10 shows 10) is **not encoded in Datasworn**. The only in-data text about the die is in
  asset text, e.g. Chattering Skull: "add a cursed die (ten-sided) to the roll. If that die rolls a 10..."
  (`node_modules/@datasworn-community/sundered-isles/json/sundered_isles.json`). Same pattern is cited
  by Fe-Runners' optional "Sentient AI" die ("works in a similar fashion to that of the Cursed Die",
  `fe-runners/json/fe_runners.json`), text only, no data.
- Only SI has cursed oracles. A walk of every installed package found curse tags only in
  `sundered_isles.json` (classic, delve, lodestar, ironsmith, starforged, starsmith, giveaways, fe_runners: none).

### Data shape (as shipped in sundered_isles.json 0.3.0)
On the **normal** table (`oracle_rollable`, and on 10 rows of `overland/region`):
```json
"tags": { "sundered_isles": { "cursed_by": "oracle_rollable:sundered_isles/cave/threshold_cursed" } }
```
On the **cursed** table (a separate, sibling `oracle_rollable`, same `dice` as the original):
```json
"threshold_cursed": { "name": "Cursed Cave Threshold", "type": "oracle_rollable",
  "tags": { "sundered_isles": {
    "cursed_version_of": ["oracle_rollable:sundered_isles/cave/threshold"],
    "curse_behavior": "replace_result" } } }
```
Counts (measured by script over the JSON): 37 cursed tables (`cursed_version_of` + `curse_behavior`),
65 `cursed_by` tags (55 on tables, 10 on `overland/region` rows). `curse_behavior` values:
35 `replace_result`, 2 `add_result` (`character/weapon_detail_cursed`,
`getting_underway/take_command/crew_cursed`). Every cursed table has the same `dice` as its original
(no differences found).

Behaviour semantics (from SI's own `rules.tags.curse` description in the package):
- `replace_result`: "Replace the original table result with the cursed table result, using the original
  table roll value." (i.e. reuse the d100 value on the cursed table; no new roll)
- `add_result`: "Roll again on the cursed table, combining it with the original table result."

Wildcards: three cursed tables use wildcard targets, e.g. `ship/mission_cursed` ->
`oracle_rollable:sundered_isles/ship/mission/*`, `settlement/focus/*`, `overland/region_landmarks/*`.
A resolver must glob-match, and "an oracle can't curse itself" (tag doc) because the cursed table can
sit inside the wildcard's collection (`overland/region_landmarks/cursed`).

### Schema drift and data bugs (important for an implementation)
- The package's **declared** tag schema (`sundered_isles.json` -> `rules.tags`, also
  official-content `source_data/sundered_isles/rules.yaml`) defines `curse: {oracles[], behavior}`
  and `cursed_by`, but the **data** uses undeclared `cursed_version_of` + `curse_behavior`.
  The official-content oracle YAML (e.g. `source_data/sundered_isles/oracles/cave.yaml`, main branch
  2026-11) still uses `cursed_version_of`/`curse_behavior`. Core's `canonicalTags.ts`
  (datasworn-community/datasworn, `packages/build-tools/schema-source/schema/tags/canonicalTags.ts`)
  types them as arrays (`curse_behavior: Array<...>`, `cursed_by: Array<string>`) while data has strings.
  Older rsek/datasworn named them `cursed_version_of`/`curse_is_additive`/`cursed_version`
  (`source_data/sundered_isles/rules.yaml`) and `cursed_by` (`src/schema/utils/generateRulesetSchemas.ts`).
  Recommendation: read `cursed_version_of`/`curse_behavior` (what ships), also accept `curse.{oracles,behavior}`,
  and normalise string-or-array. Build the map from the cursed side; treat `cursed_by` as a hint
  (its own doc says it "may not be a reliable indicator").
- Self-references in 0.3.0: `ship/first_look_cursed` and `cave/inland_cave/feature_cursed` list
  themselves in `cursed_version_of`; `ship/details_cursed` has `cursed_by` pointing at itself;
  `character/trademark_weapons` lacks the `cursed_by` its cursed table declares. So the
  cursed->original direction is incomplete in 3 cases (ship/first_look, inland_cave/feature rely on
  `cursed_by` on the original instead). Union both directions, drop self-links.
- TS type: `Datasworn.Tags = Record<DictKey, Record<DictKey, Tag>>`
  (`core/dist/esm/Datasworn.d.ts:4636`), so tags are untyped; narrow them yourself.
- Some SI tables instead have a "Cursed" row whose summary routes you elsewhere (factions: "On a cursed
  result, choose one: Make the faction one of The Cursed ... or ... Cursed Aspects"). These are ordinary
  rows, not curse tags.

## 2. Playsets

- **Not a Sundered Isles rules term and not encoded in Datasworn.** `grep -i playset` over every installed
  package, the core schema, rsek/datasworn, datasworn-community/datasworn and official-content: 0 hits
  (GitHub code search, default branches). The publisher page and a review (gnomestew.com/sundered-isles-review)
  do not use the word. SI's book says you decide "the state of technology, the nature of supernatural
  forces" at campaign start (tomkinpress.com page).
- The term comes from **Iron Vault** (Obsidian plugin, github.com/iron-vault-plugin/iron-vault,
  `docs/Campaigns/Playsets/index.md`): "A playset is a defined subset of all of the available content ...
  Each campaign is configured to use a specific playset, and this controls what moves, assets, oracles,
  etc are available." Config is gitignore-style lines with tag filters, e.g.
  `@include(starforged)` / `asset:sundered_isles/** [starforged.recommended=true]` /
  `!asset:** [core.supernatural=true]` (`docs/Campaigns/Playsets/Custom playsets.md`). Built-ins in
  `packages/obsidian/src/campaigns/playsets/standard.ts` include "Starforged w/ SI assets recommended for
  base game", "Sundered Isles (all SF and SI assets)", "('technological' assets)", "('supernatural' assets)",
  "(no 'supernatural' or 'technological' assets)". The original author's TODO most likely borrowed this.
- What Datasworn **does** encode is the tags a playset filters on (counts measured):
  - SI: `starforged.recommended` 22 (SI assets fit for SF), `_core.supernatural` 13, `_core.technological` 6
    (assets), `sundered_isles.supernatural` 14 / `.technological` 5 (oracle rows, e.g. Your Persona rows),
    `sundered_isles.requires_allies` 3, plus region/location tags.
  - Starforged: `sundered_isles.recommended` 37, `_core.supernatural` 7, `_core.technological` 4.
  - Classic, Starsmith, Fe-Runners: no such tags.
  - Core schema `CoreTags` (`core/json/datasworn.schema.json` ~l.1952): `supernatural`, `technological`,
    `requires_allies`. Note the data key is `_core`, Iron Vault writes `core.`.
- So a playset here = per-campaign choice of: which packages (already exists as `expansionIds`), cross-ruleset
  asset inclusion via `*.recommended`, a supernatural/technological/historical filter, and (natural fit) the
  cursed-die on/off switch, which the rules call optional.

## 3. Does the app support SI today?

Yes, as an optional Starforged expansion; nothing curse- or playset-aware.
- `src/data/rulesets.ts`: `sunderedIslesConfig` (id `sundered_isles`, lazy `import("@datasworn-community/sundered-isles")`),
  registered under `includedExpansions[starforgedConfig.id]` alongside Starforged giveaways and Starsmith.
  Fe-Runners is commented out ("not ready to expose yet").
- Operator rulesets from config files: `src/data/mountedRulesets.ts` (`MOUNTED_RULESETS_PATH = "/config/rulesets"`,
  `manifest.json`, AJV validation against `datasworn.schema.json`, `x-branding` / `x-mechanics` extension keys)
  and `registerMountedPackages()` in `src/data/rulesets.ts`, called from `src/data/bootstrapRules.ts`.
  Mounted expansions are filed under the ruleset named by their own Datasworn `ruleset` field.
  Commits: d492c45a "Ticket #218: replace the base
  ruleset from mounted config", 5ce62567 follow-up.
- Per-campaign/character selection: `expansionIds` -> DB `expansion_ids text[]`
  (`supabase/migrations/20261112134000_campaigns.sql:40`, `..._characters.sql:40`), UI
  `src/components/features/charactersAndCampaigns/ExpansionSelector/ExpansionSelectorDialog.tsx`, opened from
  `CampaignSettingsMenu.tsx` ("Expansions & Homebrew") and `CharacterSettingsMenu.tsx`; tree assembled in
  `src/hooks/useDataswornTree.ts`.
- With SI on, the 37 cursed tables appear as ordinary oracles (no filter references curse tags;
  `grep -rni curse src` = nothing).
- Cross-ruleset asset mixing is not possible: expansions are keyed by parent ruleset, and SF assets tagged
  `sundered_isles.recommended` are only reachable with the starforged base anyway.

## 4. Where it would plug in

Cursed roll:
- `src/stores/appState/rollers/resolveOracleRoll.ts` - single shared resolver for sheet and chat.
  `resolveOracleColumn()` rolls `column.dice` via the injected `OracleDieRoller`; add the cursed d10 here
  (roll via the same roller so chat/tests can pin it), look up the cursed table, then for
  `replace_result` re-look-up the same roll value on the cursed table, for `add_result` roll again and
  append. Needs to handle `table_shared_rolls` columns too.
- Callers: `src/stores/appState/rollers/rollOracle.ts` (animated dice, `rollDie.ts`/`rollDice`),
  `src/stores/appState/useRoller.ts` (`rollOracleTable`, l.144; also l.282), `src/functions/chatRolls.ts`
  (`rollChatOracleTable`, l.207).
- Lookup: build a curse index once per tree (`src/stores/rules/rules.slice.ts`,
  `src/stores/rules/helpers/parseOraclesIntoMaps.ts`), since `lookupRollableOracle` uses `IdParser.get`.
- Result shape: `OracleTableRoll` in `src/types/DieRolls.type.ts` (l.40) has no curse fields; would need e.g.
  `cursedDie`, `cursedOracleId`. Display in
  `src/components/features/charactersAndCampaigns/RollDisplay/` (RollValues/RollResult, `clipboardFormatter.ts`)
  and the game-log/chat storage of rolls.
- UI listing: `src/components/features/charactersAndCampaigns/OracleSection/useFilterOracles.ts` and
  `OracleCollection.tsx` (could hide or group the `*_cursed` tables).

Playset / cursed-die setting:
- Campaign: `src/api-calls/campaign/_campaign.type.ts` (`CampaignDocument` already has `expansionIds`,
  `hiddenAssetIds`, `hiddenOracleIds` - a manual content filter), mapping in
  `src/api-calls/campaign/_getRef.ts`, DB `supabase/migrations/20261112134000_campaigns.sql`, menu
  `src/pages/Campaign/CampaignPage/components/CampaignSettingsMenu/CampaignSettingsMenu.tsx`.
- Character (solo, no campaign): `src/api-calls/character/_character.type.ts` (`expansionIds`),
  `CharacterSettingsMenu.tsx`; sync of active ids in `src/pages/*/hooks/useSyncStore.ts` -> `rules.setExpansionIds`.
- Per-user/per-campaign settings: `src/api-calls/character-campaign-settings/`.
- World (`src/api-calls/world/_world.type.ts`: `settingKey`, truths) is the fiction, not content selection; a
  playset fits campaign/character, next to `expansionIds`.
- Asset/oracle filtering points: `src/components/features/assets/AssetCardDialog/AssetCardDialog.tsx`,
  `useFilterOracles.ts`, and `src/hooks/useDataswornTree.ts`.

Adding a playset or curse flag is a data/public-interface change (new DB column), i.e. an owner decision.

## Sources
- Installed packages: `node_modules/@datasworn-community/{sundered-isles,starforged,core,...}`
- https://github.com/datasworn-community/official-content (`source_data/sundered_isles/rules.yaml`, `oracles/cave.yaml`)
- https://github.com/datasworn-community/datasworn (`packages/build-tools/schema-source/schema/tags/canonicalTags.ts`)
- https://github.com/rsek/datasworn (`source_data/sundered_isles/rules.yaml`, `src/schema/utils/generateRulesetSchemas.ts`)
- https://tomkinpress.com/pages/sundered-isles ; https://gnomestew.com/sundered-isles-review/
- https://github.com/iron-vault-plugin/iron-vault (`docs/Campaigns/Playsets/*`, `packages/obsidian/src/campaigns/playsets/standard.ts`)
