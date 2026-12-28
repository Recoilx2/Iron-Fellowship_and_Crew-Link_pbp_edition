# Iron Fellowship / Crew Link (play-by-post edition)

A companion app for Ironsworn and Starforged, reshaped so a group plays a campaign by posting in chat rather than at the same table.

## Language

### Play

**Ruleset**:
The complete rules a campaign plays by: stats, moves, oracles and assets. It is a built-in one (Ironsworn, Starforged, Starforged with Sundered Isles) or one built from the owner's documents. Planned: each campaign will have exactly one, and one server will host campaigns with different rulesets side by side.
_Avoid_: Game system, rule set, flavour

**Playset**:
Planned: a reusable world-and-adventure package: locations with maps, NPCs, lore, random tables, plot steps, an introduction for everyone, and content filters. Starting a campaign from a playset copies it into a new world, so play never changes the playset.
_Avoid_: Module, setting, world (the copy a campaign plays in)

**Builder**:
Planned: the AI-assisted tool for setting up a ruleset or a playset. It reads the owner's documents (Markdown, plain text, or PDFs with real text) and works with the owner in conversation: extracting content, converting tables, and drafting house rules. Every change is a proposal the owner approves. It is separate from the GM assistant, which helps during play.
_Avoid_: Importer, parser, playset builder

**Token**:
Planned: a marker on a location's hex map for a character, an NPC or the party. Players move only their own character's token (and the party token when it is assigned to them); GMs move any token.
_Avoid_: Pin, marker, mini

**Party token**:
Planned: one token standing for the whole group, which the GM assigns to a single player to move.
_Avoid_: Group token, team token

**Campaign**:
A shared game run by one or more GMs with a group of players and their characters. Play-by-post happens only inside a campaign.
_Avoid_: Game, table, group

**GM**:
A person running a campaign. A campaign can have more than one.
_Avoid_: DM, narrator, guide

**Player**:
A person in a campaign who plays through their active character in it.
_Avoid_: User (when meaning a campaign member)

**Active character**:
The one character per campaign a player currently plays as. A player can keep any number of characters in a campaign but only one is active at a time; the rest are retired (inactive) and can be made active again. In-character posts speak as the active character.
_Avoid_: Current character, main character

**Roll**:
A dice result from a move, stat, progress track or oracle. In a campaign, a roll appears in chat as a post.
_Avoid_: Log entry, game log (for a single roll)

### Chat

**Channel**:
A named stream of posts within a campaign. Every campaign has an in-character channel and an out-of-character channel; GMs can create more.
_Avoid_: Room, chat (for a single stream)

**Private channel**:
A channel visible only to the people on its roster plus the campaign's GMs. A GM creates it for chosen members and can add or remove people at any time; someone removed loses access straight away, including live updates.
_Avoid_: Secret channel

**Direct message**:
A channel between exactly two campaign members, opened from the People list. Only those two people can read it; even a GM who is not in it cannot read it or see that it exists.
_Avoid_: DM (in prose), private message

The code shortens "direct message" to `dm` in identifiers only: the `dm`
value of `ChannelVisibility` (see `api-calls/chat/_chat.type.ts`), the
database function `get_or_create_dm_channel`, and the `getOrCreateDirectChannel`
data-layer wrapper. That `dm` never means "dungeon master" (the glossary
avoids DM for GM, above), and it never appears in user-facing prose, which
says "direct message". Renaming those identifiers would touch stored
visibility values, access rules and the client wrapper, so the docs say
this instead.

**In-character (IC)**:
Speech or action written as a character in the fiction.

**Out-of-character (OOC)**:
Speech written as the real person, under their own name, outside the fiction.
_Avoid_: Meta, table talk

**Post**:
A single entry in a channel: text, images, a roll, or a mix. It can be edited by whoever posted it.
_Avoid_: Message, entry

**Whisper**:
Planned: a post in a shared channel that only its author, its chosen recipients and the campaign's GMs can read. Everyone else sees nothing of it, not even that it exists. It stays in the channel's flow; it is not a separate channel.
_Avoid_: Secret post, private post, direct message (that is its own channel)

**Reaction**:
Planned: one of a fixed set of emoji that a person attaches to a post; each person can add several different ones to the same post.
_Avoid_: Like, emote

**Thread**:
Planned: a post together with the posts that reply to it. It is one level deep: a post inside a thread cannot start its own thread.
_Avoid_: Reply chain, reply (the GM assistant's answers are its replies)

### Oracles

**Cursed die**:
Planned: an extra d10 rolled alongside an oracle roll in a Sundered Isles campaign, when the campaign has it turned on. On a 10, the roll uses the table's cursed table.
_Avoid_: Curse roll

**Cursed table**:
Planned: the cursed version of an oracle table. Depending on its data, it either replaces the normal result (reusing the same roll) or adds a second roll on the cursed table.
_Avoid_: Curse oracle

### GM tools

**GM assistant**:
An AI helper open only to GMs, shown as a pop-out sidebar. It looks up the campaign's world, playset, ruleset and recent posts itself, talks things through with the GM, and proposes new or edited NPCs, locations, lore and notes as cards the GM applies or dismisses — or, with auto-apply on, saves them straight away — and drafts posts that only ever reach the GM's composer. It never posts by itself, and the GM's own access rules decide what it may write.
_Avoid_: AI GM, bot, narrator

**Campaign outline**:
A GM-only note holding the planned story of a campaign, which the GM can revise with the GM assistant.
_Avoid_: Plot, script, story bible

**Note document**:
The one place in the browser that reads and writes a note's text — character, campaign and world item notes, and the world description — through the note server, so a change applied while the note is open elsewhere is never lost; the world description is loaded with the world row and decoded through this module. Reads fall back to the last saved copy when the note server cannot be reached; writes fail instead of touching the saved copy. The editor keeps its own live connection.
_Avoid_: Note session, collaborative document

**Assistant context**:
The campaign material the GM has chosen to let the GM assistant read, such as specific lore, NPCs, notes or channels.
_Avoid_: Memory, knowledge base
