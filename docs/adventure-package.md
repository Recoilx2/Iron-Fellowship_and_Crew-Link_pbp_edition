# Adventure package, format version 1

This document is the published reference for adventure package format version 1. The JSON schema is committed beside it as [`docs/adventure-package.schema.json`](adventure-package.schema.json) and reproduced in section 15 below. The importer validates against that same schema file, so the published schema and the app can't drift. ADR 0005 records why the format exists; `GLOSSARY.md` defines the words used here.

Everything in this document's example is invented for illustration. No third-party content.

## 1. What a package is

An **adventure package** is a folder, or a zip of that folder, that the app imports as one new adventure and that the app's export writes. Any outside tool can write one: a script, or Claude Code turning a book into an adventure. It holds:

- `adventure.json`, the **manifest**: what the adventure is, and any ready-made chapters, scenes, threats, NPCs, places, lore, random tables, handouts and pictures;
- the **source books** as Markdown files;
- the **pictures** the manifest lists.

Whatever a manifest leaves out, the builder's "Break it down" (Spec 3) can fill in later from the source book.

## 2. Layout

```
the-drowned-bell/
  adventure.json
  books/
    main.md
  pictures/
    saltmere-harbour.jpg
    brother-anselm.png
    letter-from-the-abbot.jpg
```

- The manifest must be named `adventure.json` and sit at the package root. In a zip, the root is either the zip's own root or its one top-level folder (what zipping a folder usually makes).
- Every file the manifest names is a path relative to the package root, with forward slashes. Paths are case-sensitive. Absolute paths, backslashes and `..` segments are refused.
- `books/` and `pictures/` are conventions, not rules: the manifest's paths decide.
- Files the manifest doesn't name are ignored, and the import summary lists them as a warning.
- Text files are UTF-8. A byte-order mark is dropped; Windows and old Mac line endings become plain line feeds.

## 3. The manifest at a glance

```json
{
  "format": "adventure-package",
  "formatVersion": 1,
  "generator": "Claude Code",
  "adventure": { "name": "The Drowned Bell" },
  "books": [],
  "pictures": [],
  "places": [],
  "npcs": [],
  "lore": [],
  "tables": [],
  "handouts": [],
  "threats": [],
  "chapters": []
}
```

Only `format`, `formatVersion` and `adventure.name` are required. Every list is optional and may be empty.

**Extension fields.** Any object may carry fields whose names start with `x-` (for example `"x-source-page": 42`). The app ignores them and doesn't keep them. Any other field the format doesn't define is refused, so a typo such as `"stake"` for `"stakes"` is caught instead of silently dropped.

## 4. Keys and references

- Every item has a `key`: lowercase letters, digits and hyphens, starting with a letter or digit, at most 64 characters (`saltmere-harbour`, `ch-2`, `otto`).
- Keys are unique within their kind: two NPCs can't share a key, but an NPC and a place can. Scene keys are unique across all chapters.
- Items refer to each other by key, always from the item that uses the other one: a scene lists its NPCs, an NPC names the place it was last seen, a handout names its picture, a hex map cell lists the places on it. A reference to a key that doesn't exist is an error.
- Keys only matter inside the package. The app gives every imported item its own id, and the app's export writes readable keys made from names (section 12).

## 5. Item kinds

"Players see" means what a campaign's players can read once a GM reveals the item. Fields marked GM are never shown to players.

### 5.1 `adventure` (required)

| Field | Type | Default | Notes |
| --- | --- | --- | --- |
| `name` | text, 1 to 200 characters | required | The adventure's name. |
| `description` | plain text | `""` | One or two lines for the adventure list. |
| `introduction` | Markdown | `""` | Everyone reads it, players included, from the start. |
| `suggestedRuleset` | object | none | The ruleset the adventure suggests. It fills Spec 1's suggested-ruleset column: `id` and/or `name`. Built-in ids are `classic` (Ironsworn) and `starforged` (Starforged, with or without Sundered Isles). On import, the app looks for a ruleset with that id, then one with that name; if neither exists, the adventure suggests none and the summary says so. It is a default for the New campaign steps, never binding. |
| `useSettingTruths` | true or false | `false` | Whether campaigns started from it show the ruleset's setting truths. Off means no Ironsworn or Starforged truths appear in its campaigns. |
| `contentFilter` | object | none | The app's content filter: `presetId` (text) and `lines` (filter lines, see `docs/research/playset-tags.md`). |

### 5.2 `books[]`: source books

| Field | Type | Default | Notes |
| --- | --- | --- | --- |
| `key` | key | required | Scenes name it in `passage.book`. |
| `title` | text | required | Shown in the GM reader's book list. |
| `file` | path | required | A Markdown file in the package, up to 5 MB of text. |

Source books are GM-only. Section 6 explains how a book splits into sections and how sections get their keys.

### 5.3 `pictures[]`: the picture library

| Field | Type | Default | Notes |
| --- | --- | --- | --- |
| `key` | key | required | Items name it in `pictures`, `hexMap.background` or `picture`. |
| `file` | path | required | PNG, JPEG, WebP or GIF, checked by content as well as name. |
| `caption` | text, up to 2,000 characters | `""` | Players see it with the picture once revealed. Searchable. |
| `tags` | list of text | `[]` | Searchable words, each up to 50 characters. |
| `kind` | `map`, `portrait`, `handout`, `lore`, `scene` or `other` | `other` | What the picture is, for filtering and suggestions. |
| `hidden` | true or false | `true` | See section 8. |

Section 7 covers sizes and how pictures are stored.

### 5.4 `places[]`

| Field | Type | Default | Notes |
| --- | --- | --- | --- |
| `key`, `name` | key, text | required | |
| `parent` | place key | none | The place it sits inside, making a tree. A place can't be its own ancestor. |
| `description` | Markdown | `""` | Players see it. Stored as the place's public note. |
| `gmNotes` | Markdown | `""` | GM. Stored as the place's GM-only note. |
| `descriptor`, `trouble`, `features` | text | `""` | GM details. |
| `pictures` | list of picture keys | `[]` | The first is the main one. |
| `hexMap` | object | none | A hex map: `rows` and `cols` (1 to 100; left out, the app's own layout), `hexSize` (the editor uses 12 to 40; the bounds here are wider, so a stored map outside the editor's ranges still exports), `background` (a picture key), `backgroundFit` (`contain` or `cover`), `strokeColor` (`light` or `dark`), `shown`, and `cells` (below). |
| `hidden` | true or false | `true` | |
| `app` | object | none | App-only values the app writes and reads back: the place's location type, its icon, and its custom fields. Outside tools leave it out. |

**Hex map cells.** `hexMap.cells` lists the cells that hold something; empty cells are left out. Each cell is `{ "row": 2, "col": 4, "type": "location", "color": "water", "places": ["saltmere"] }`:

- `row` and `col` count from 0. Odd rows have one column fewer, as on the app's map. A cell outside the map is an error.
- `type` is `location` or `path`, and may be left out for a cell that only has a colour.
- `color` is one of `grass`, `water`, `rock`, `sand`, `dirt`, `treeCover`, `snow`, `mesa`, `cherry`, `magma`, `amethyst` or `basalt`.
- `places` lists the keys of the places shown on a `location` cell. Like every reference, each must name a place in the package. The app turns the keys into its own ids on import and back into keys on export.

The cell types, colours, background fits and stroke colours above are the app's own values (from `src/types/Locations.type.ts`, with map sizes from `mapDimensions.ts`); the schema's size bounds stay wider than the editor's so every stored map exports.

### 5.5 `npcs[]`

NPCs never carry stat blocks: rank, role, wants and voice are what the GM and the assistant use.

| Field | Type | Default | Notes |
| --- | --- | --- | --- |
| `key`, `name` | key, text | required | |
| `rank` | `troublesome`, `dangerous`, `formidable`, `extreme` or `epic` | none | |
| `role` | text | `""` | GM. For example "harbourmaster". |
| `wants` | text | `""` | GM. What they're after. Stored as the NPC's goal. |
| `voice` | text | `""` | How they talk. Players see it, as for every NPC today. |
| `pronouns`, `species`, `callsign` | text | `""` | `callsign` is Starforged's. |
| `descriptor`, `disposition`, `activity`, `firstLook`, `revealedAspect` | text | `""` | GM details. |
| `lastSeenAt` | place key | none | |
| `description` | Markdown | `""` | Players see it (public note). |
| `gmNotes` | Markdown | `""` | GM (GM-only note). |
| `pictures` | list of picture keys | `[]` | The first is the portrait. |
| `hidden` | true or false | `true` | |
| `app` | object | none | App-only values the app writes and reads back: the NPC's icon. Outside tools leave it out. |

### 5.6 `lore[]`

| Field | Type | Default | Notes |
| --- | --- | --- | --- |
| `key`, `name` | key, text | required | |
| `tags` | list of text | `[]` | |
| `text` | Markdown | `""` | Players see it (public note). |
| `gmNotes` | Markdown | `""` | GM. |
| `pictures` | list of picture keys | `[]` | |
| `hidden` | true or false | `true` | |
| `app` | object | none | App-only values the app writes and reads back: the lore entry's icon. Outside tools leave it out. |

### 5.7 `tables[]`: random tables

| Field | Type | Default | Notes |
| --- | --- | --- | --- |
| `key`, `name` | key, text | required | |
| `die` | whole number, 2 to 1,000 | `100` | One die of that many sides. |
| `gmOnly` | true or false | `true` | A GM-only table is invisible to players, and a roll on it shows only to GMs. |
| `rows` | list | required | Each row is `{ "low": 1, "high": 3, "result": "A squall from the north" }`. Together the rows cover 1 to `die` exactly once, with no gaps or overlaps. |

### 5.8 `handouts[]`

A player-facing item such as a letter, a wanted poster or a map: text, a picture or both.

| Field | Type | Default | Notes |
| --- | --- | --- | --- |
| `key`, `title` | key, text | required | |
| `text` | Markdown | `""` | Players see it. |
| `picture` | picture key | none | Players see it. Revealing the handout reveals its picture. |
| `hidden` | true or false | `true` | |

A handout needs `text`, `picture` or both.

### 5.9 `threats[]`

A danger with its own goal, such as a cult, a demon or a rival, with a menace track. The menace track has the standard 10 boxes of 4 ticks each (40 ticks). Marking menace adds ticks by the threat's rank: troublesome 12, dangerous 8, formidable 4, extreme 2, epic 1. When the track is full, the threat achieves its goal.

| Field | Type | Default | Notes |
| --- | --- | --- | --- |
| `key`, `name` | key, text | required | |
| `rank` | rank, as for NPCs | `dangerous` | Sets how much one mark of menace fills. |
| `goal` | text | `""` | GM. What it's trying to do. |
| `description` | Markdown | `""` | What players see if the GM reveals the threat. |
| `whenFull` | Markdown | `""` | GM. What happens when the menace track fills ("the bell tolls and the drowned rise"). |
| `notes` | Markdown | `""` | GM. |
| `menaceTicks` | whole number, 0 to 40 | `0` | Starting menace. |
| `pictures` | list of picture keys | `[]` | |
| `hidden` | true or false | `true` | |

### 5.10 `chapters[]` and their `scenes[]`

Chapters hold scenes in story order. A scene is a set piece, not a script: how it opens, what's at stake, what's meant to happen, who and where it involves, and how it can turn out.

Chapter:

| Field | Type | Default | Notes |
| --- | --- | --- | --- |
| `key`, `title` | key, text | required | |
| `summary` | Markdown | `""` | GM. |
| `scenes` | list of scenes | `[]` | In story order. |

Scene (all GM):

| Field | Type | Default | Notes |
| --- | --- | --- | --- |
| `key`, `title` | key, text | required | |
| `opening` | Markdown | `""` | How it opens. Read-aloud text belongs here. |
| `stakes` | Markdown | `""` | What's at stake. |
| `intent` | Markdown | `""` | What's meant to happen. |
| `outcomes` | object | none | `win`, `lose` and `skip`, each Markdown saying what follows that outcome. |
| `npcs`, `places`, `handouts`, `threats`, `pictures` | lists of keys | `[]` | Who and what the scene involves. |
| `passage` | object | none | The source passage: `section` (a section key, required) and `book` (a book key; optional when the package has exactly one book). |
| `notes` | Markdown | `""` | Anything else the GM needs. |

## 6. Source books and section keys

The app splits each book into **sections** at its headings, so the GM can read it section by section, the builder and the GM assistant can search it and open only what they need, and a scene can point at its passage.

**Headings.** A heading is an ATX heading line, one to six `#` characters at the start of a line (up to three spaces of indent allowed), outside fenced code blocks (fences of three or more backticks or tildes). A closing run of `#` at the end of the line is dropped. Underlined (Setext) headings don't split the book, so tools should write `#` headings.

**Sections.** A section runs from its heading line up to the next heading line of any level. Text before the first heading, if it isn't blank, is a section of its own with the key `start` and the book's title as its heading. Joining every section's text in order gives back the book as stored: the imported text after the clean-up in section 2 (no byte-order mark, line feeds only). Export writes that stored text, so a book that came in clean comes back byte for byte, and any other comes back cleaned.

**Section keys.** Scenes link to sections by key, so keys must be predictable:

1. **An explicit key wins.** A heading ending in `{#some-key}` gets that key, and `{#some-key}` isn't shown in the reader. Explicit keys follow the key rules in section 4 and must be unique in their book; a repeat is an error naming both headings.
2. **Otherwise the key comes from the heading text.** Formatting goes (link text and image alt text are kept; the `*`, `_` and backtick marks go). Accented letters lose their accents (Unicode NFKD normalisation, then combining marks removed). Everything is lowercased. Each run of characters other than `a` to `z` and `0` to `9` becomes one hyphen. Hyphens at either end are dropped. The result is cut to 64 characters (and any hyphen left at the end dropped). An empty result becomes `section`.
3. **Repeats get numbers.** Explicit keys are reserved first. Then, in book order, a key that's already taken gets `-2`, or `-3` and so on, whichever is free first.

Examples:

| Heading line | Key |
| --- | --- |
| `## The Ferry Crossing` | `the-ferry-crossing` |
| `#### SHADOWS OVER SALTMÈRE` | `shadows-over-saltmere` |
| `### 3. The Courtyard` | `3-the-courtyard` |
| a second `#### RESOLUTION` | `resolution-2` |
| `## Rumours at the Inn {#rumours}` | `rumours` |
| `## **Handout 1:** _Wanted!_` | `handout-1-wanted` |
| `## 第一章` | `section` (give such headings explicit keys) |

The app ships this algorithm as one module, used by the importer and the GM reader alike. Spec 3's outside-route helper reuses it, so a tool that links scenes can ask the same code for the keys rather than re-implement them.

**Pictures inside a book.** A Markdown image in a book (`![The harbour](pictures/saltmere-harbour.jpg)`) shows in the reader when its path matches a picture the manifest lists. Anything else, remote addresses included, shows as its alt text: the reader never loads images from other sites.

## 7. Pictures

- **Types.** PNG, JPEG, WebP and GIF, recognised by their content. Anything else, SVG included, is refused with the file named.
- **Size.** A picture larger than 4,096 pixels on its long side is shrunk to 4,096 in the browser before upload. A picture that is still over 10 MB after that is refused with the file named (10 MB is the storage server's per-file limit).
- **Storage.** The app stores each picture once per adventure under a name made from a SHA-256 digest of its bytes, with a small preview for the library grid. A file listed twice is stored once. Campaigns started from the adventure read the adventure's files rather than copying them; each campaign keeps its own record of what's revealed.
- **Hidden until revealed.** The app loads every picture with the reader's own sign-in, never with a shared or signed link (ADR 0003), so the storage server's access rules are the only gate. A player's request for a hidden picture's file is refused by those rules until a GM reveals it in their campaign.

## 8. Hidden by default

Everything a package creates starts hidden from players unless the manifest says otherwise: places, NPCs, lore, handouts, threats and pictures default to `"hidden": true`, and tables default to `"gmOnly": true`. A GM reveals things during play, one tap each, optionally posting them in chat.

A manifest may set `"hidden": false` (or `"gmOnly": false`) for things the players know from the start, such as their home town. The app's own export writes the adventure's current settings, so a round trip keeps them.

The adventure's `introduction` is always for everyone. Chapters, scenes and source books are always GM-only.

## 9. Versions and compatibility

- `formatVersion` is a whole number. This document describes version 1.
- A change that older packages can't satisfy makes a new version with its own schema file, and this document gains a section on what changed: a field removed or renamed, a new required field, or a field whose meaning changes. Adding an optional field or section doesn't: packages written without it stay valid at the same version.
- The app reads every version it has ever written: an older package is upgraded step by step to the current version before it's checked. Older packages keep loading.
- A package with a newer version than the app knows is refused: "This package uses format version 2; this app reads versions up to 1. Update the app, or export the package again from a version that matches."
- Old playset exports (a zip with `playset.json` instead of `adventure.json`) still import: section 11.

## 10. Checks and error messages

Nothing is written until the whole package passes. The importer reports every problem it finds at once, up to 50, then "and N more".

1. **Reading.** The folder or zip opens, `adventure.json` exists and is valid JSON, and `format` and `formatVersion` are known.
2. **Shape.** The manifest matches the JSON schema below.
3. **Package checks.** Keys are unique per kind. Every reference names an existing key. A place isn't its own ancestor. Every named file exists in the package and its path is safe. Pictures are a supported type and small enough. Books are UTF-8 and within size, with no repeated explicit section keys. Every scene's passage names a book and a section that exist. Every table's rows cover its die exactly. Every handout has text or a picture. Every hex map cell sits inside its map when the map gives its size.

Messages name the file, the item (by kind, position, key and name) and the field, in plain words:

- `adventure.json: npcs[2] "otto" (Otto Brandt): rank must be one of troublesome, dangerous, formidable, extreme, epic.`
- `adventure.json: chapters[0].scenes[3] "the-ferry" (The Ferry): npcs names "otto-b", but no NPC has that key.`
- `adventure.json: pictures[7] "abbey-map": the file pictures/abbey-map.jpeg is not in the package.`
- `pictures/abbey-plan.svg: SVG pictures aren't accepted; use PNG, JPEG, WebP or GIF.`
- `adventure.json: chapters[1].scenes[0] "bell-tower": passage section "the-belltower" is not a heading in book "main" (did you mean "the-bell-tower"?).`
- `adventure.json: tables[1] "coast-weather" (Coast weather): rows leave 7 to 8 uncovered on a d10.`
- `books/main.md: two headings use the key "rumours" (lines 120 and 388).`

Warnings don't stop an import. They are listed in its summary: files nobody names, pictures nothing uses, and book images that match no picture.

These messages are about the package itself, so they show in full. A failure inside the app (a network or database error) shows the app's usual generic message with its `ref:` code instead.

## 11. Old playset exports

A zip holding `playset.json` with `schemaVersion: 1` (the playset export the app wrote before this format) is upgraded to version 1 of this format, then checked and imported like any package:

| Old playset export | Becomes |
| --- | --- |
| playset name, description, introduction, content filter | `adventure` fields |
| locations, with GM details, notes, parents and hex maps | `places` (notes become Markdown), each with a key made from its name by the rule in section 12 |
| a location's hex map cells (rows of columns, each cell naming locations by their old ids) | `hexMap.cells` as a list: each old location id becomes the key the upgrade gave that location, an id that names no location in the zip is dropped (as the old importer does), and the cell keeps its type and colour |
| a location's images and its map background | pictures attached to that place (`kind: map` for the background, which becomes `hexMap.background`) |
| NPCs, with GM details, voice, notes and images | `npcs` (the goal becomes `wants`) |
| lore, with notes and images | `lore` |
| random tables | `tables` (a table shared with players becomes `gmOnly: false`) |
| plot steps | one chapter, "Story", holding one scene per plot step in order: the title stays the title, the summary becomes the intent and the GM-only details become the notes. Done flags are dropped. |
| each item's "shared with players" flag | `hidden` (shared means `hidden: false`) |

The upgrade gives every item a key the way the app's export does (section 12), and rewrites every reference from old ids to those keys: parents, last-seen places, hex map cells and attached pictures. As in the old importer, a reference to an id that isn't in the zip is dropped rather than reported, because old exports could hold such links.

## 12. What the app's export writes

- `formatVersion: 1` and `"generator": "Iron Fellowship"` (the site's name).
- The suggested ruleset, if the adventure has one, as both its `id` and its `name`, so the same server matches it by id and another server can match it by name.
- Readable keys made from each item's name or title by the section-key rule (section 6, steps 2 and 3), numbered within their kind when names repeat.
- Each book as `books/{book key}.md`, as stored: the imported text after the clean-up in section 2, so not always byte for byte the file that came in.
- Each picture at the path it had in its package, or under `pictures/` with its original file name (numbered if names clash). Pictures attached to items the old way, before the library existed, are exported as library pictures attached to the same items.
- Notes as Markdown. The app's note editor uses headings, paragraphs, bold, italic, lists and links, and all of these survive the round trip.
- A zip by default. Browsers that can write to a folder also offer "Save to a folder".

Exporting, editing the folder and importing it again makes a new adventure with the edits.

## 13. Advice for tools that write packages

- Write `#` headings. Put `{#key}` on any heading a scene links to, so that later edits to the heading text don't break the link.
- Keep keys short and readable; they are what a person edits.
- Leave `hidden` alone unless players really know the thing from the start.
- Describe each picture in `caption` and `tags`. That is how the GM and the GM assistant find it during play.
- Validate `adventure.json` against `docs/adventure-package.schema.json` before zipping.
- Packages made from a published book are for the group that owns the book. Keep them out of public repositories.

## 14. A small example (invented)

```json
{
  "format": "adventure-package",
  "formatVersion": 1,
  "generator": "hand-written example",
  "adventure": {
    "name": "The Drowned Bell",
    "description": "A coastal mystery for two to four players.",
    "introduction": "The bell of Saltmere Abbey has rung beneath the waves for three nights.",
    "useSettingTruths": false
  },
  "books": [
    { "key": "main", "title": "The Drowned Bell", "file": "books/main.md" }
  ],
  "pictures": [
    { "key": "harbour-map", "file": "pictures/saltmere-harbour.jpg", "caption": "Saltmere harbour at low tide", "tags": ["harbour", "map"], "kind": "map" },
    { "key": "anselm", "file": "pictures/brother-anselm.png", "caption": "Brother Anselm, keeper of the bell", "kind": "portrait" },
    { "key": "abbot-letter", "file": "pictures/letter-from-the-abbot.jpg", "caption": "The abbot's letter", "kind": "handout" }
  ],
  "places": [
    {
      "key": "saltmere",
      "name": "Saltmere Harbour",
      "description": "A grey fishing town under a ruined abbey.",
      "trouble": "The tide no longer goes out.",
      "hexMap": {
        "rows": 8,
        "cols": 10,
        "background": "harbour-map",
        "cells": [{ "row": 3, "col": 4, "type": "location", "places": ["abbey"] }]
      },
      "hidden": false
    },
    { "key": "abbey", "name": "Saltmere Abbey", "parent": "saltmere" }
  ],
  "npcs": [
    {
      "key": "anselm",
      "name": "Brother Anselm",
      "rank": "dangerous",
      "role": "Bell-keeper",
      "wants": "To keep the bell silent, whatever it costs",
      "voice": "Whispers, never finishes a sentence",
      "lastSeenAt": "abbey",
      "pictures": ["anselm"]
    }
  ],
  "tables": [
    {
      "key": "coast-weather",
      "name": "Coast weather",
      "die": 6,
      "gmOnly": false,
      "rows": [
        { "low": 1, "high": 3, "result": "Fog off the water" },
        { "low": 4, "high": 5, "result": "Driving rain" },
        { "low": 6, "high": 6, "result": "A squall from the north" }
      ]
    }
  ],
  "handouts": [
    { "key": "letter", "title": "A letter from the abbot", "text": "Do not ring the bell.", "picture": "abbot-letter" }
  ],
  "threats": [
    {
      "key": "drowned-choir",
      "name": "The Drowned Choir",
      "rank": "formidable",
      "goal": "Ring the bell at the spring tide",
      "whenFull": "The bell rings at the spring tide and the drowned walk into Saltmere.",
      "menaceTicks": 4
    }
  ],
  "chapters": [
    {
      "key": "arrival",
      "title": "Arrival",
      "scenes": [
        {
          "key": "harbour",
          "title": "The harbour at dusk",
          "opening": "The ferry grinds against a jetty that should be dry.",
          "stakes": "Whether the town trusts the newcomers.",
          "intent": "The party meets Brother Anselm and hears the bell.",
          "outcomes": {
            "win": "Anselm takes them to the abbey that night.",
            "lose": "The town shuts its doors; the choir marks menace.",
            "skip": "The party goes straight to the abbey; Anselm follows them."
          },
          "npcs": ["anselm"],
          "places": ["saltmere"],
          "handouts": ["letter"],
          "threats": ["drowned-choir"],
          "passage": { "section": "the-harbour-at-dusk" }
        }
      ]
    }
  ]
}
```

`books/main.md` could start:

```markdown
# The Drowned Bell

A short adventure.

## The harbour at dusk

The ferry grinds against a jetty that should be dry...
```

That excerpt has two sections: `the-drowned-bell` (the title heading and the line under it) and `the-harbour-at-dusk`. The scene's passage names the second, and leaves out `book` because the package has only one.

## 15. JSON schema (format version 1)

JSON Schema draft-07, because the app already validates with Ajv 6, which reads draft-07. Using it adds no dependency. The published schema file is [`docs/adventure-package.schema.json`](adventure-package.schema.json); the text below is that file.

```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "$id": "adventure-package-v1.schema.json",
  "title": "Adventure package manifest (adventure.json), format version 1",
  "type": "object",
  "required": ["format", "formatVersion", "adventure"],
  "properties": {
    "format": { "const": "adventure-package" },
    "formatVersion": { "const": 1 },
    "generator": { "type": "string", "maxLength": 200 },
    "adventure": { "$ref": "#/definitions/adventure" },
    "books": { "type": "array", "maxItems": 20, "items": { "$ref": "#/definitions/book" } },
    "pictures": { "type": "array", "maxItems": 2000, "items": { "$ref": "#/definitions/picture" } },
    "places": { "type": "array", "maxItems": 1000, "items": { "$ref": "#/definitions/place" } },
    "npcs": { "type": "array", "maxItems": 1000, "items": { "$ref": "#/definitions/npc" } },
    "lore": { "type": "array", "maxItems": 1000, "items": { "$ref": "#/definitions/loreEntry" } },
    "tables": { "type": "array", "maxItems": 500, "items": { "$ref": "#/definitions/table" } },
    "handouts": { "type": "array", "maxItems": 1000, "items": { "$ref": "#/definitions/handout" } },
    "threats": { "type": "array", "maxItems": 200, "items": { "$ref": "#/definitions/threat" } },
    "chapters": { "type": "array", "maxItems": 200, "items": { "$ref": "#/definitions/chapter" } }
  },
  "patternProperties": { "^x-": true },
  "additionalProperties": false,
  "definitions": {
    "key": { "type": "string", "pattern": "^[a-z0-9][a-z0-9-]{0,63}$" },
    "keyList": { "type": "array", "maxItems": 200, "uniqueItems": true, "items": { "$ref": "#/definitions/key" } },
    "name": { "type": "string", "minLength": 1, "maxLength": 200 },
    "shortText": { "type": "string", "maxLength": 2000 },
    "markdown": { "type": "string", "maxLength": 100000 },
    "path": { "type": "string", "minLength": 1, "maxLength": 500, "pattern": "^[^/\\\\\\u0000-\\u001f][^\\\\\\u0000-\\u001f]*$" },
    "rank": { "enum": ["troublesome", "dangerous", "formidable", "extreme", "epic"] },
    "hidden": { "type": "boolean" },
    "tags": { "type": "array", "maxItems": 30, "uniqueItems": true, "items": { "type": "string", "minLength": 1, "maxLength": 50 } },
    "appValues": { "type": "object" },
    "adventure": {
      "type": "object",
      "required": ["name"],
      "properties": {
        "name": { "$ref": "#/definitions/name" },
        "description": { "type": "string", "maxLength": 5000 },
        "introduction": { "$ref": "#/definitions/markdown" },
        "suggestedRuleset": {
          "type": "object",
          "minProperties": 1,
          "properties": {
            "id": { "type": "string", "minLength": 1, "maxLength": 200 },
            "name": { "type": "string", "minLength": 1, "maxLength": 200 }
          },
          "patternProperties": { "^x-": true },
          "additionalProperties": false
        },
        "useSettingTruths": { "type": "boolean" },
        "contentFilter": {
          "type": "object",
          "properties": {
            "presetId": { "type": "string", "minLength": 1, "maxLength": 200 },
            "lines": { "type": "array", "maxItems": 500, "items": { "type": "string", "maxLength": 500 } }
          },
          "patternProperties": { "^x-": true },
          "additionalProperties": false
        }
      },
      "patternProperties": { "^x-": true },
      "additionalProperties": false
    },
    "book": {
      "type": "object",
      "required": ["key", "title", "file"],
      "properties": {
        "key": { "$ref": "#/definitions/key" },
        "title": { "$ref": "#/definitions/name" },
        "file": { "$ref": "#/definitions/path" }
      },
      "patternProperties": { "^x-": true },
      "additionalProperties": false
    },
    "picture": {
      "type": "object",
      "required": ["key", "file"],
      "properties": {
        "key": { "$ref": "#/definitions/key" },
        "file": { "$ref": "#/definitions/path" },
        "caption": { "$ref": "#/definitions/shortText" },
        "tags": { "$ref": "#/definitions/tags" },
        "kind": { "enum": ["map", "portrait", "handout", "lore", "scene", "other"] },
        "hidden": { "$ref": "#/definitions/hidden" }
      },
      "patternProperties": { "^x-": true },
      "additionalProperties": false
    },
    "hexCell": {
      "type": "object",
      "required": ["row", "col"],
      "properties": {
        "row": { "type": "integer", "minimum": 0, "maximum": 99 },
        "col": { "type": "integer", "minimum": 0, "maximum": 99 },
        "type": { "enum": ["location", "path"] },
        "color": {
          "enum": ["grass", "water", "rock", "sand", "dirt", "treeCover", "snow", "mesa", "cherry", "magma", "amethyst", "basalt"]
        },
        "places": { "$ref": "#/definitions/keyList" }
      },
      "patternProperties": { "^x-": true },
      "additionalProperties": false
    },
    "hexMap": {
      "type": "object",
      "properties": {
        "rows": { "type": "integer", "minimum": 1, "maximum": 100 },
        "cols": { "type": "integer", "minimum": 1, "maximum": 100 },
        "hexSize": { "type": "integer", "minimum": 8, "maximum": 400 },
        "background": { "$ref": "#/definitions/key" },
        "backgroundFit": { "enum": ["contain", "cover"] },
        "strokeColor": { "enum": ["light", "dark"] },
        "shown": { "type": "boolean" },
        "cells": { "type": "array", "maxItems": 10000, "items": { "$ref": "#/definitions/hexCell" } }
      },
      "patternProperties": { "^x-": true },
      "additionalProperties": false
    },
    "place": {
      "type": "object",
      "required": ["key", "name"],
      "properties": {
        "key": { "$ref": "#/definitions/key" },
        "name": { "$ref": "#/definitions/name" },
        "parent": { "$ref": "#/definitions/key" },
        "description": { "$ref": "#/definitions/markdown" },
        "gmNotes": { "$ref": "#/definitions/markdown" },
        "descriptor": { "$ref": "#/definitions/shortText" },
        "trouble": { "$ref": "#/definitions/shortText" },
        "features": { "$ref": "#/definitions/shortText" },
        "pictures": { "$ref": "#/definitions/keyList" },
        "hexMap": { "$ref": "#/definitions/hexMap" },
        "hidden": { "$ref": "#/definitions/hidden" },
        "app": { "$ref": "#/definitions/appValues" }
      },
      "patternProperties": { "^x-": true },
      "additionalProperties": false
    },
    "npc": {
      "type": "object",
      "required": ["key", "name"],
      "properties": {
        "key": { "$ref": "#/definitions/key" },
        "name": { "$ref": "#/definitions/name" },
        "rank": { "$ref": "#/definitions/rank" },
        "role": { "$ref": "#/definitions/shortText" },
        "wants": { "$ref": "#/definitions/shortText" },
        "voice": { "$ref": "#/definitions/shortText" },
        "pronouns": { "type": "string", "maxLength": 50 },
        "species": { "type": "string", "maxLength": 100 },
        "callsign": { "type": "string", "maxLength": 100 },
        "descriptor": { "$ref": "#/definitions/shortText" },
        "disposition": { "$ref": "#/definitions/shortText" },
        "activity": { "$ref": "#/definitions/shortText" },
        "firstLook": { "$ref": "#/definitions/shortText" },
        "revealedAspect": { "$ref": "#/definitions/shortText" },
        "lastSeenAt": { "$ref": "#/definitions/key" },
        "description": { "$ref": "#/definitions/markdown" },
        "gmNotes": { "$ref": "#/definitions/markdown" },
        "pictures": { "$ref": "#/definitions/keyList" },
        "hidden": { "$ref": "#/definitions/hidden" },
        "app": { "$ref": "#/definitions/appValues" }
      },
      "patternProperties": { "^x-": true },
      "additionalProperties": false
    },
    "loreEntry": {
      "type": "object",
      "required": ["key", "name"],
      "properties": {
        "key": { "$ref": "#/definitions/key" },
        "name": { "$ref": "#/definitions/name" },
        "tags": { "$ref": "#/definitions/tags" },
        "text": { "$ref": "#/definitions/markdown" },
        "gmNotes": { "$ref": "#/definitions/markdown" },
        "pictures": { "$ref": "#/definitions/keyList" },
        "hidden": { "$ref": "#/definitions/hidden" },
        "app": { "$ref": "#/definitions/appValues" }
      },
      "patternProperties": { "^x-": true },
      "additionalProperties": false
    },
    "tableRow": {
      "type": "object",
      "required": ["low", "high", "result"],
      "properties": {
        "low": { "type": "integer", "minimum": 1 },
        "high": { "type": "integer", "minimum": 1 },
        "result": { "type": "string", "minLength": 1, "maxLength": 2000 }
      },
      "patternProperties": { "^x-": true },
      "additionalProperties": false
    },
    "table": {
      "type": "object",
      "required": ["key", "name", "rows"],
      "properties": {
        "key": { "$ref": "#/definitions/key" },
        "name": { "$ref": "#/definitions/name" },
        "die": { "type": "integer", "minimum": 2, "maximum": 1000 },
        "gmOnly": { "type": "boolean" },
        "rows": { "type": "array", "minItems": 1, "maxItems": 1000, "items": { "$ref": "#/definitions/tableRow" } }
      },
      "patternProperties": { "^x-": true },
      "additionalProperties": false
    },
    "handout": {
      "type": "object",
      "required": ["key", "title"],
      "anyOf": [{ "required": ["text"] }, { "required": ["picture"] }],
      "properties": {
        "key": { "$ref": "#/definitions/key" },
        "title": { "$ref": "#/definitions/name" },
        "text": { "$ref": "#/definitions/markdown" },
        "picture": { "$ref": "#/definitions/key" },
        "hidden": { "$ref": "#/definitions/hidden" }
      },
      "patternProperties": { "^x-": true },
      "additionalProperties": false
    },
    "threat": {
      "type": "object",
      "required": ["key", "name"],
      "properties": {
        "key": { "$ref": "#/definitions/key" },
        "name": { "$ref": "#/definitions/name" },
        "rank": { "$ref": "#/definitions/rank" },
        "goal": { "$ref": "#/definitions/shortText" },
        "description": { "$ref": "#/definitions/markdown" },
        "whenFull": { "$ref": "#/definitions/markdown" },
        "notes": { "$ref": "#/definitions/markdown" },
        "menaceTicks": { "type": "integer", "minimum": 0, "maximum": 40 },
        "pictures": { "$ref": "#/definitions/keyList" },
        "hidden": { "$ref": "#/definitions/hidden" }
      },
      "patternProperties": { "^x-": true },
      "additionalProperties": false
    },
    "outcomes": {
      "type": "object",
      "properties": {
        "win": { "$ref": "#/definitions/markdown" },
        "lose": { "$ref": "#/definitions/markdown" },
        "skip": { "$ref": "#/definitions/markdown" }
      },
      "patternProperties": { "^x-": true },
      "additionalProperties": false
    },
    "passage": {
      "type": "object",
      "required": ["section"],
      "properties": {
        "book": { "$ref": "#/definitions/key" },
        "section": { "$ref": "#/definitions/key" }
      },
      "patternProperties": { "^x-": true },
      "additionalProperties": false
    },
    "scene": {
      "type": "object",
      "required": ["key", "title"],
      "properties": {
        "key": { "$ref": "#/definitions/key" },
        "title": { "$ref": "#/definitions/name" },
        "opening": { "$ref": "#/definitions/markdown" },
        "stakes": { "$ref": "#/definitions/markdown" },
        "intent": { "$ref": "#/definitions/markdown" },
        "outcomes": { "$ref": "#/definitions/outcomes" },
        "npcs": { "$ref": "#/definitions/keyList" },
        "places": { "$ref": "#/definitions/keyList" },
        "handouts": { "$ref": "#/definitions/keyList" },
        "threats": { "$ref": "#/definitions/keyList" },
        "pictures": { "$ref": "#/definitions/keyList" },
        "passage": { "$ref": "#/definitions/passage" },
        "notes": { "$ref": "#/definitions/markdown" }
      },
      "patternProperties": { "^x-": true },
      "additionalProperties": false
    },
    "chapter": {
      "type": "object",
      "required": ["key", "title"],
      "properties": {
        "key": { "$ref": "#/definitions/key" },
        "title": { "$ref": "#/definitions/name" },
        "summary": { "$ref": "#/definitions/markdown" },
        "scenes": { "type": "array", "maxItems": 500, "items": { "$ref": "#/definitions/scene" } }
      },
      "patternProperties": { "^x-": true },
      "additionalProperties": false
    }
  }
}
```
