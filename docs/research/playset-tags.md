# Research: Datasworn tags and current content selection (for "playsets")

Date: 2026-12-07. Read-only; builds on `.work/research-cursed-oracles-playsets.md` (not repeated here).
Installed: `@datasworn-community/*` 0.3.0 (starforged-giveaways 0.3.1).

## 1. Every tag key in installed Datasworn packages

Script: `/tmp/claude-1000/-workspace-Iron-Fellowship-and-Crew-Link/534000e0-66b3-49eb-90cf-92cbf720f614/scratchpad/tags.py`
(walks every `*/json/*.json` except schemas, records `tags.<ns>.<key>` on every object with an `_id`,
skips the `rules` block which holds tag *declarations*; type = object's `type`, else `_id` prefix).
Run: `python3 -I tags.py node_modules/@datasworn-community`. Output (verbatim):

```
_core.supernatural  total=22  values={'true': 22}
    giveaways_starforged: asset=2
    starforged: asset=7
    sundered_isles: asset=13
_core.technological  total=10  values={'true': 10}
    starforged: asset=4
    sundered_isles: asset=6
starforged.environment  total=10  values={'str': 10}
    starforged: oracle_rollable.row=5, oracle_rollable=5
starforged.faction_type  total=7  values={'str': 7}
    starforged: oracle_rollable=4, oracle_rollable.row=3
starforged.life  total=4  values={'str': 4}
    starforged: oracle_rollable=4
starforged.location  total=16  values={'str': 16}
    starforged: oracle_rollable.row=9, oracle_rollable=7
starforged.recommended  total=27  values={'true': 26, 'false': 1}
    giveaways_starforged: asset=5
    sundered_isles: asset=22
starforged.region  total=45  values={'str': 45}
    starforged: oracle_rollable=42
    starsmith: oracle_rollable=3
sundered_isles.curse_behavior  total=37  values={'str': 37}
    sundered_isles: oracle_rollable=37
sundered_isles.cursed_by  total=65  values={'str': 65}
    sundered_isles: oracle_rollable=55, oracle_rollable.row=10
sundered_isles.cursed_version_of  total=37  values={'list': 37}
    sundered_isles: oracle_rollable=37
sundered_isles.faction_type  total=18  values={'str': 18}
    sundered_isles: oracle_rollable=15, oracle_rollable.row=3
sundered_isles.location  total=36  values={'str': 36}
    sundered_isles: oracle_rollable=21, oracle_rollable.row=15
sundered_isles.overland_region  total=20  values={'str': 20}
    sundered_isles: oracle_rollable=10, oracle_rollable.row=10
sundered_isles.recommended  total=42  values={'true': 42}
    giveaways_starforged: asset=5
    starforged: asset=37
sundered_isles.region  total=27  values={'str': 27}
    sundered_isles: oracle_rollable=27
sundered_isles.regional  total=3  values={'str': 3}
    sundered_isles: oracle_rollable=3
sundered_isles.requires_allies  total=3  values={'true': 3}
    sundered_isles: oracle_rollable.row=3
sundered_isles.ship_size  total=14  values={'str': 14}
    sundered_isles: oracle_rollable.row=7, oracle_rollable=7
sundered_isles.starforged_friendly  total=1  values={'false': 1}
    giveaways_starforged: asset=1
sundered_isles.supernatural  total=14  values={'true': 14}
    sundered_isles: oracle_rollable.row=14
sundered_isles.technological  total=5  values={'true': 5}
    sundered_isles: oracle_rollable.row=5
sundered_isles.treasure_size  total=8  values={'str': 8}
    sundered_isles: oracle_rollable.row=4, oracle_rollable=4
```

Plus `starforged.legacy_track_xp = true` on 3 `rules.special_tracks` entries (quests/bonds/discoveries legacy;
no `_id`, so the script skipped them).

Cross-check, tagged objects per file: fe_runners 0, ironsmith 0, delve 0, giveaways_classic 0, lodestar 0,
classic 0, giveaways_starforged 5, starforged 115 (3 without `_id` = the special tracks), starsmith 3,
sundered_isles 249.

Key facts for a playset design:
- **Only assets and oracle tables/rows carry tags.** No move, move category, oracle collection, truth, NPC,
  atlas entry or asset collection is tagged in any package.
- **Classic-family packages (classic, delve, lodestar, classic giveaways, ironsmith) and Fe-Runners have no tags
  at all.** A tag-only playset can't do anything for them; it would have to filter on ids or packages.
- Content-mode tags: `_core.supernatural` (22 assets) / `_core.technological` (10 assets) for assets;
  SI uses its *own* namespace `sundered_isles.supernatural` (14) / `.technological` (5) / `.requires_allies` (3)
  on **rows** of one table only: `getting_underway/create_your_character/your_persona` (e.g. row 11 Cultist,
  20 Ironclad, 7 Bulwark). Two namespaces for one idea, so a filter must check both.
- Cross-ruleset: `sundered_isles.recommended` (42 SF/SF-giveaway assets fit for SI) and
  `starforged.recommended` (22 SI + 5 giveaway assets fit for SF; one `false`: giveaways
  `path/moonbound`, which also has `sundered_isles.starforged_friendly=false`).
- Declared tag schemas (`rules.tags`): only starforged (`legacy_track_xp, region, location, environment,
  faction_type, life`) and sundered_isles (`curse, cursed_by, requires_allies, supernatural, technological,
  starforged_friendly, region, overland_region, location, faction_type, ship_size, treasure_size`).
  SI descriptions: supernatural "ideal for settings that feature supernatural or mythic powers"
  (node_types asset,row); technological "ideal for settings that feature remarkable technologies" (asset,row);
  requires_allies "intended only for co-op play, or guided play with allies. It is not appropriate for solo play";
  starforged_friendly "This asset is ideal for use in Starforged". `recommended` is declared nowhere;
  `_core.*` is declared in core's `CoreTags` (see prior file). `curse`/`cursed_by` declared but data uses
  `cursed_version_of`/`curse_behavior` (prior file).
- Region/location/faction/size tags are descriptive (string enums), useful for grouping, not for a mode filter.

Also relevant: SI already overlays SF (counted by script): replaces 8 moves, 15 oracle_rollables,
5 oracle_collections; enhances 4 move categories, 6 asset collections. The app already applies these via
`replaces`/`enhances` in `rules.slice.ts`.

## 2. Does Sundered Isles text describe optional content modes?

Not as an explicit "mode" or "recommended" passage. Searched all SI strings for
supernatural|technolog|mythic|Starforged|optional|historical|cursed die (574 hits, mostly asset text).
The modes appear as **setting truths**, each with three options:
- `truths.modern_era`: "What is the state of technology?" -> "It is an age of sail." (1-33) /
  "It is an age of industry." (34-67) / "It is an age of wonders." (68-100).
- `truths.magic`: "What is the impact of supernatural forces?" -> "Magic does not exist." /
  "Magic is rare and mysterious." / "Magic is an ever-present, elemental force."
- Each truth's `your_character` text suggests assets from **both** packages, e.g. magic: "If you posses
  supernatural powers, you might be an [Empath](datasworn:asset:starforged/path/empath), [Kinetic](...starforged...),
  [Necromancer](datasworn:asset:sundered_isles/path/necromancer) ..."; modern_era: "...you might be a
  [Gearhead](datasworn:asset:starforged/path/gearhead) ... [Augmented](datasworn:asset:starforged/path/augmented)".
  So SI assumes SF assets are available alongside SI's own.
- The book's in-data text has no "recommended" or "use in Starforged" prose; that guidance exists only as tags.
- The cursed die is described only in asset text (prior file).
Natural mapping: "age of sail" + "magic does not exist" ~ historical (no supernatural, no technological assets),
"age of wonders" ~ technological, "ever-present" magic ~ supernatural. That mapping is our inference, not data.

## 3. How the app decides what a campaign sees today

Two layers: **which packages** (per campaign/character) and **manual hide lists** (per campaign, assets and
oracles only). No tag is read anywhere in `src` for filtering (`grep tags src` hits only Lore tags and an
empty `tags: {}` in `convertHomebrewToRules.ts`).

Packages:
- Base ruleset is **per deployment, not per campaign**: `src/data/activeRuleset.ts` (`getActiveRulesetId()`
  = configured game system or mounted `replacesBase`). Campaigns can't mix base rulesets.
- Expansion registry: `src/data/rulesets.ts` - `includedRulesets` (classic, starforged), `includedExpansions`
  keyed by parent ruleset (classic: delve, lodestar, classic giveaways, ironsmith; starforged: sundered_isles,
  SF giveaways, starsmith; fe_runners commented out), lazy loaders, `defaultExpansions` /
  `thirdPartyExpansions` maps, `registerMountedPackages()` (mounted expansions filed under active ruleset).
- Operator-mounted packages: `src/data/mountedRulesets.ts` (`/config/rulesets/manifest.json`, AJV against
  core schema).
- Per-campaign selection: `CampaignDocument.expansionIds` (`src/api-calls/campaign/_campaign.type.ts`),
  DB `expansion_ids` (`supabase/migrations/20261112134000_campaigns.sql`); characters likewise
  (`src/api-calls/character/_character.type.ts`). Character sheet uses the campaign's ids when in a campaign
  (`src/pages/Character/CharacterSheetPage/hooks/useSyncStore.ts` l.95), campaign page
  `src/pages/Campaign/CampaignPage/hooks/useSyncStore.ts`; both call `useListenToHomebrewContent(expansionIds)`.
- UI: `src/components/features/charactersAndCampaigns/ExpansionSelector/ExpansionSelector.tsx` +
  `ExpansionSelectorDialog.tsx` - three groups: official, third-party (mounted), homebrew expansions
  (filtered to homebrew whose `base.rulesetId` = active ruleset).
- Assembly: `src/stores/rules/rules.slice.ts` `setExpansionIds` -> `rebuildRules()` (l.123): starts from base
  ruleset, for each id takes default -> third-party -> homebrew expansion, merges oracle/move/asset maps
  (honouring `replaces`/`enhances`), merges stats/meters/special tracks/impacts/truths. Output in
  `store.rules.oracleMaps`, `moveMaps`, `assetMaps`, `worldTruths`, root collection id lists.
  `src/hooks/useDataswornTree.ts` builds the same tree for components.
- **Homebrew is toggled per campaign the same way**: a homebrew collection is just another id in
  `expansionIds` (rules.slice l.166, `isHomebrewExpansion`). There is no separate homebrew toggle.

Manual hide lists (the existing per-campaign content filter):
- `CampaignDocument.hiddenAssetIds`, `hiddenOracleIds` (DB `hidden_asset_ids`, `hidden_oracle_ids`,
  campaigns.sql l.41-42). Set from `CampaignSettingsMenu.tsx` (assets, l.217) and
  `OracleSection/OracleCollection.tsx` (hide/unhide collection or oracle).
- Consumers: `OracleSection/useFilterOracles.ts` (`countVisibleOracles` + hook, reads `hiddenOracleIds`),
  `OracleCollection.tsx`, `assets/AssetCardDialog/AssetCardDialog.tsx` (l.35-41, l.115).
  `AssetCardSearch.tsx` has no hidden check (search may surface hidden assets - unverified in UI).
- **Moves have no hide list**: `MovesSection/useFilterMoves.ts` filters only by search text. Truths
  (`worlds/WorldTruths/WorldTruths.tsx`) have none either.
- Dead fields: `hiddenCustomMoveIds` / `hiddenCustomOracleIds` (character-campaign-settings, DB l.240-241,
  settings slice) have no consumer outside the api/settings slice.
- Other "useFilter*" hooks (`worlds/NPCSection/useFilterNPCs.ts`, `Locations/useFilterLocations.ts`,
  `Lore/useFilterLore.ts`) filter user-authored world content, not Datasworn content.

Implication: a playset can be a filter applied once in `rebuildRules()` (or a selector over its maps), so
every consumer (lists, search, linked dialogs, rolls) agrees, rather than adding checks to each hook as the
hide lists did.

## 4. Iron Vault's definition of a playset

Source: https://github.com/iron-vault-plugin/iron-vault/blob/main/docs/Campaigns/Playsets/Custom%20playsets.md
and built-ins `packages/obsidian/src/campaigns/playsets/standard.ts` (fetched 2026-12-07).
- A playset is a list of lines; each is `[!]<type>:<path glob> [ns.tag=value & ...]` or `@include(id)`;
  `#` comments. Types: `*`, `oracle_rollable`, `move`, `asset`, `truth`, virtual `rules_package`
  (built-ins also use `move_category`). `*` matches within a segment, `**` across segments; a match covers
  embedded content.
- Tag filter values: booleans, numbers, quoted strings; only `=` documented; `&` joins conditions.
- Evaluated last line to first; first match wins (`!` = exclude); no match = excluded. So later lines override.
- 20 built-ins, e.g. `sundered_isles__assets_all` = `rules_package:starforged`, `move:starforged/**`,
  `oracle_rollable:starforged/creature/**` ("Sundered Isles p56 suggests creature oracles"), `*:sundered_isles/**`,
  `asset:starforged/** [sundered_isles.recommended=true]`; `..._technological` / `_supernatural` /
  `_historical` add `!asset:... [core.supernatural=true]` etc. Note: Iron Vault writes `core.`, data key is
  `_core`; the code doesn't document a mapping. Also note Iron Vault's SI playset **drops non-creature SF
  oracles**, whereas this app shows all SF oracles once SI is enabled.
