# Database Structure

The backend is Postgres (self-hosted Supabase), not Firestore. The schema
lives in `supabase/migrations/` (applied automatically on stack start, one
migration per area); each data area's `api-calls/<area>/_getRef.ts` names its
tables, live-update channels and row mappings. Stores, pages and components
never name tables directly.

Chat splits that convention across two ref files: `chat/_getRef.ts` names
the channels and roster tables (`chat_channels`, `chat_channel_members`)
with their live-update channels, while `chat/_postRef.ts` names the posts
table (`chat_posts`) with its own channel and row mapping. The campaign
roll-log listener (`chat/listenToCampaignRollPosts.ts`) builds its own
live-update channel (`campaign:<campaignId>:rolls`), because one binding
cannot name every channel of a campaign.

```
profiles                     one row per person (display name)
user_settings                one row per person (accessibility, oracle pins)
characters                   one row per character (+ assets, tracks, notes,
                             note contents, settings, solo roll log)
campaigns                    one row per campaign (+ members, assets, tracks,
                             notes, note contents, settings,
                             chat channels)
chat_channels                one row per channel in a campaign (kind IC/OOC;
                             visibility public, private or dm; starting
                             flag, archived flag)
chat_posts                   one row per post in a channel (text, image
                             paths, roll in its existing shape, speaker,
                             GM-only flag, edited/deleted markers; the
                             campaign roll log is a client-side query over roll posts,
                             ticket #30, so the old campaign_rolls table
                             is gone)
chat_channel_members         one roster row per person in a private channel
                             or direct message (public channels need none:
                             every campaign member is already in them)
assistant_conversations        one row per GM-started assistant thread
                             (campaign, owning GM, title); only the owning
                             GM reads or writes it while still a GM
assistant_messages             one row per turn in a conversation (user or
                             assistant, text, stopped-partway flag, the
                             images the message carries as image_paths
                             (#413: a message may be images only), whether
                             the model that wrote a reply takes tools
                             (model_takes_tools, #977; null on the GM's
                             messages and on replies saved before it), and
                             for an outline proposal its outcome:
                             proposal_state applied/dismissed plus
                             applied_version_id);
                             deleting the conversation removes its messages
assistant_settings             one row per (campaign, GM) holding the GM's
                             model choice, saved context choice
                             (references only, never text) and options
                             (#411): approval mode (explicit, the default,
                             or auto-apply) and vision model (null until
                             picked, offered only from models the server
                             marks as image-capable)
assistant_outline_versions     one row per kept outline text for Undo
                             (campaign, keeping GM, text); shared by the
                             campaign's GMs like the outline; Apply keeps
                             one, Undo drops the one it restores (by id); pruned to the
                             last 20 per campaign
builder_conversations        one row per ruleset-builder thread (ruleset,
                             owning creator, title); only the ruleset's
                             creator, as owner, reads or writes it
builder_messages             one row per turn in a builder conversation
                             (user or assistant, text, stopped-partway
                             flag, and for a proposal its jsonb and state:
                             pending, applied, dismissed, or invalid saved
                             by the server; states only move pending ->
                             applied/dismissed), plus one row per proposal
                             a reply carries (each proposal row holds that
                             reply's text; applying a proposal marks its
                             own row, #330); deleting the conversation
                             removes its messages
builder_settings             one row per user holding that user's builder
                             model pick
ruleset_changes              one row per applied builder change to a
                             ruleset (ruleset, the change, the object
                             before and after, who applied it, when,
                             whether undone and what it undoes); only
                             the ruleset's creator reads or writes it,
                             and writes go through apply_ruleset_change
                             in one transaction
(function) ruleset_usage     where a ruleset is used: the campaigns
                             playing by it and the characters on it (and,
                             given an asset id, those holding that asset);
                             answers only the ruleset's creator, naming
                             the campaigns they belong to and their own
                             characters and counting the rest
worlds                       one row per world (+ locations, lore, npcs,
                             notes, images metadata; no sectors: Starforged
                             locations replaced them, see ticket #21)
homebrew_collections         one row per collection (+ stats, moves, oracles,
                             assets, editors, viewers, invite keys)
```

Campaign notes carry `kind` (`note` or `outline`, ticket #131): at most
one `outline` row per campaign (partial unique index), shared by the
campaign's GMs and never shared with players. Ordinary notes are `note`.
The outline is edited in the assistant panel's Outline tab; its replaced
texts are kept in `assistant_outline_versions` for Undo (last 20 per
campaign, best-effort prune on Apply).

Assistant conversation rename (`renameConversation`) stays data-layer only
with its unit test: the panel's history menu switches, creates and
deletes conversations (ticket #128), and rename is available through the
same data layer for a later UI pass.

Images live in the private `chat-images` storage bucket, one folder per
campaign and post (`chat-images/<campaignId>/<postId>/<filename>`); posts
carry their attachments as `image_paths` beside the text (ticket #28). Reads
go through the same checks as the posts they belong to (ticket #118,
`private.can_read_chat_image` in `20261114000000_chat_image_access.sql`):
channel members through the `private.can_read_channel` visibility check,
GMs alone for GM-only roll posts. A file uploaded before its post exists
(the composer attaches at once so sending is instant) reads only for its
uploader. Uploads land only in a not-yet-posted folder or the uploader's
own post, and nobody overwrites a sent file's bytes -- a post
edit changes the text, never the images (#118); the author of a
post or a GM of its campaign may still remove the post's files when clearing
the post. The bucket backstops what the composer accepts (PNG, JPEG, GIF
and WebP through `allowed_mime_types`, and the `CHAT_IMAGE_MAX_MB`
deployment setting through `file_size_limit`, re-applied on every start).
Signed links stay short-lived on the client (minutes, re-signed when shown, see
`src/api-calls/chat/chatImages.ts`).

The GM assistant's images live in the private `assistant-images` bucket, one
folder per owning GM and conversation
(`assistant-images/<uid>/<conversationId>/<filename>`); an assistant message
carries its attachments as `image_paths` and may be images only, with no text
(#413, see `20270124000000_assistant_images.sql`). The rules are the owning
GM's alone: the first path segment must be the caller and the second a
conversation they own, so a player or a co-GM of the same campaign reads
nothing (`src/api-calls/assistant/assistantImages.ts`). The bucket keeps the
chat image types and the same `CHAT_IMAGE_MAX_MB` cap, re-applied on every
start alongside the chat-images cap (`supabase/migrate/apply.sh`). Upload,
removal and loading for both buckets are the one shared module
(`src/api-calls/storage/bucketImages.ts`); each side's file names only its
bucket and folders.

## Type Links

| Type                         | File                                                                                                     |
| ---------------------------- | -------------------------------------------------------------------------------------------------------- |
| CharacterDocument            | [\_character.type](./character/_character.type.ts)                                                       |
| CampaignDocument             | [\_campaign.type](./campaign/_campaign.type.ts)                                                          |
| AssetDocument                | [\_asset.type](./assets/_asset.type.ts)                                                                  |
| NoteDocument                 | [\_notes.type](./notes/_notes.type.ts)                                                                   |
| ChannelDocument              | [\_chat.type](./chat/_chat.type.ts)                                                                     |
| PostDocument                 | [\_chat.type](./chat/_chat.type.ts)                                                                     |
| AssistantConversationDocument | [\_assistant.type](./assistant/_assistant.type.ts)                                                      |
| AssistantMessageDocument      | [\_assistant.type](./assistant/_assistant.type.ts)                                                      |
| AssistantSettingsDocument     | [\_assistant.type](./assistant/_assistant.type.ts)                                                      |
| AssistantOutlineVersion       | [\_getRef](./assistant/_getRef.ts)                                                                    |
| BuilderConversationDocument   | [\_builder.type](./builder/_builder.type.ts)                                                          |
| BuilderMessageDocument        | [\_builder.type](./builder/_builder.type.ts)                                                          |
| BuilderSettingsDocument       | [\_builder.type](./builder/_builder.type.ts)                                                          |
| SettingsDocument             | [\_character-campaign-settings.type](./character-campaign-settings/_character-campaign-settings.type.ts) |
| **Worlds**                   |                                                                                                          |
| WorldDocument                | [\_world.type](./world/_world.type.ts)                                                                   |
| Location (and related)         | [Locations.type](../types/Locations.type.ts)                                                            |
| Lore (and related)           | [Lore.type](../types/Lore.type.ts)                                                                        |
| NPC (and related)            | [NPCs.type](../types/NPCs.type.ts)                                                                        |
| **Homebrew**                 |                                                                                                          |
| HomebrewCollectionDocument   | [\_homebrewCollection.type](./homebrew/_homebrewCollection.type.ts)                                      |
| UserDocument (device prefs)  | [\_user.type](./user/_user.type.ts)                                                                      |
| Profile                      | [\_profile.type](./profiles/_profile.type.ts)                                                            |
| AccessibilitySettingsDocument | [\_settings.type](./user/settings/_settings.type.ts)                                                    |
| OracleSettingsDocument       | [\_settings.type](./user/settings/_settings.type.ts)                                                     |

Device preferences (`UserDocument`: sidebar side, seen update version, dice
animation choice) live in the browser's local storage, not in the database.

---

# Related Notes

## Converting Yjs bytes to another format

Rich text across the app (not including homebrew) is stored as Yjs update
bytes in note/world content rows, and then converted to markdown or HTML.
The reason for doing this instead of using a more common form (like markdown), is so that I can take advantage of the realtime collaboration features from [YDocs](https://yjs.dev/) and [TipTap](https://tiptap.dev/docs/editor/guide/output#introduction).
If you are looking to export one of these fields (Hi Kat!), you can convert this either to JSON (in a structure very specific to Prosemirror Rich Text) or to HTML.

In order to do this, you will need to read it into a TipTap editor (using the same extensions as the original), and then call the [export function](https://tiptap.dev/docs/editor/guide/output#introduction) of your choice.
I've done this once before, so feel free to reach out if you need a hand!
