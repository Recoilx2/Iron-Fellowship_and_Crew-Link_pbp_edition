# Redesign mockups: design notes

PROTOTYPE, throwaway. Examples in this file use only the invented adventure "The Salt Ledger" (a drowned harbour town, a harbour-master named Orrin, tide-wives, a ledger-house).

**Design reference (repo-safe).** Every example in this file uses an invented adventure, "The Salt Ledger". The screenshots are in `shots/` next to this file, named `desktop-NN-...jpg` (1440x900) and `phone-NN-...jpg` (390x844), one per screen state at both sizes. The mockup was throwaway; treat it as a layout and behaviour reference, not code to copy. Layouts switch to the phone layout at 900px wide.

The question the mockups answer: does each screen give a tired GM on a phone, and a non-techie player, exactly one obvious thing to do, without losing anything the app does today?

## Design system

**Look.** The app's Sunset theme, cleaned up: dark stone rail and bar, light stone page (`#f4f4f6`), white panels, brand pink, Rubik for text, Bebas Neue for page titles only. Light mode only in the mockups (dark mode is unchanged and out of scope).

**Colour.**
- Brand pink `#ff6584` stays for the logo and the rail highlight.
- Filled buttons use a deeper pink `#c92a66`, because white on `#ff6584` fails contrast (2.8:1); `#c92a66` passes AA (5.6:1).
- Green means "players can see this" or a strong hit; amber means "check this" or a weak hit; red means a miss, a full threat or a destructive action.

**Spacing scale (8px base).** 4, 8, 12, 16, 24, 32, 48. Page padding 16 on a phone and 32 on desktop; panel padding 16; gap between panels 16 (24 between page sections); list rows 12 vertical, 16 horizontal; form fields 20 apart.

**Type.**
- Page title Bebas 42px (34px on a phone); panel title 17px semibold; body 16px; secondary 14.4px; captions 12.5px.
- In-fiction text (GM narration in the in-character channel, handouts, the introduction) is serif, so "this is the story" reads differently from "this is the tool".
- Sentence case everywhere, no all-caps buttons.

**Touch targets.** Every button, icon button, menu item and tab is at least 44px high on a phone; small (36px) buttons exist only on desktop. Filter chips look 36px but carry an invisible 44px hit area on a phone. Nothing floats over content: no floating action buttons, and no toast that covers tabs or the composer (feedback is inline, inside the panel).

**Page header pattern.**
- Optional back link or kicker line, then the title, then one sentence of subtitle.
- On the right (desktop) or below, full width (phone): at most one filled primary button, with any secondary (outlined) button beside it.
- A phone bar sits above: menu or back arrow, screen name.
- Wizards, the player's steps and the review screen put the primary in a bar fixed to the bottom of the screen body (a sibling of the scrolling content, not an overlay), so it is never clipped and never hides content.

**Panels and cards.**
- One panel style: white, 1px `#e4e4e7` border, 8px radius, no shadow, optional 52px title row.
- Panels never nest; inside a panel, groups are separated by a divider line.
- A card is a panel that is also a tap target (hub tiles, choice cards). Choice cards are whole-card radio targets with a 2px pink border when chosen.
- Lists: one row = icon or thumbnail, title, one-line summary, chips, then Edit and Delete icons.

**Buttons.**
1. Primary: filled pink; exactly one per screen (or per state of a screen).
2. Secondary: outlined, neutral border.
3. Accent outline (pink border and text): only for "do what the assistant suggested" (Apply, Put in the chat box).
4. Tertiary: text button (Dismiss, Back, Previous).
5. Reveal is a split button: "Reveal" (turns green and reads "Revealed"), with a caret that offers "Reveal and post" (drafts the item into the chat box) and, once revealed, "Post to chat" and "Hide again".
6. Destructive: text button in red inside the edit form, never in a row.

**Status chips.** "Hidden from players" (grey, eye-off) and "Players can see this" (green, eye). Rank chips are colour-coded by rank. "Check this" is amber. All other chips are neutral outlines.

**Empty states.** A dashed box with an icon, one sentence that says what the thing is for, and the one button that fills it ("No handouts yet. A handout is a letter, a poster or a map you can show your players." + Add handout).

**Forms.** One edit form for every item, a centred dialog on desktop and full screen on a phone, with Save at the bottom and Delete at the left. Person, place and handout forms carry a picture row (thumbnail, Choose or Change from the picture library). The same note on every form: new items start hidden from players.

**The picture-library picker.** One dialog (full screen on a phone): search, kind chips (All, Map, Portrait, Handout, Lore, Scene), a grid, and "Upload a new picture instead". It opens from the composer's attach menu and from the picture row in the handout, person and place forms.

---

## Screens

### 1. Signed-in home (`#/home`)
- **Regions:** main menu (rail on desktop; menu button and drawer on a phone, Campaigns first); header ("Welcome back, Rowan"); a hero card for the campaign played last (scenes in play, new posts, who is in it, shown as character initials); other campaigns; campaigns you play in.
- **Primary action:** Continue on the hero card.
- **Phone:** the hero card is full width with a short picture and a full-width Continue; "New campaign" drops out of the header (it is a dashed tile in the list and a menu entry), so Continue is the first thing under the title.

### 2. New campaign, four steps (`#/new/1` to `#/new/4`)
- **Regions:** step indicator; one panel per step; Back and Next.
- **Steps:** name; rules (Ironsworn, Starforged, Starforged with Sundered Isles, your own); adventure (use one, make one from a book, or open play, as whole-card radios); invite (copy link, summary, Create).
- **Primary action:** "Next: <step>", and "Create campaign" on the last step.
- **Phone:** Back and Next sit in a sticky bottom bar. If the chosen adventure's ruleset differs from step 2, an inline notice offers one-tap Switch.

### 3. The adventure page (`#/adventure`, `#/adventure/<section>`)
- **Regions:** header (title, subtitle, Start a campaign, Break down a book, a "more" menu); a one-line banner ("Everything except the introduction is hidden from your players until you reveal it during play"); section list (Story, Threats, People, Places, Lore, Tables, Handouts, Pictures, Source book); the section.
- **Story:** the introduction (shown to every player when they join; editable), then chapters with their scenes. Each scene has an edit form (opening, stakes, what is meant to happen, outcomes, people, places, handouts, source passage) and a "Read the passage" link.
- **Threats, People** (rank, role, wants, voice, picture), **Places** (notes for you only, picture or map), **Lore**, **Tables** (with a "GM only" rolls setting), **Handouts** (paper-look cards, text and optional picture).
- **Pictures:** a drop zone for a whole folder; search and filter chips (which wrap, never scroll off-screen); a grid; "Match N by name"; a detail form with caption, tags and "Attach to".
- **Source book:** contents list with search (snippets, highlighted hits), a reader pane, "Scenes that use this passage", Previous and Next. Only GMs can read it.
- **Primary action:** Start a campaign.
- **Phone:** the section list becomes a hub of nine tiles, each opening its own page with a back arrow; the book is contents, then passage. Edit forms go full screen.

### 4. Break it down (`#/breakdown?state=estimate|running|review`)
- **Estimate:** the book (name, pages, words), a three-way model pick with a price each, the total as a range, time, and the stop-loss line. **Primary: Break it down.**
- **Progress:** one bar, five stages, money spent so far, "you can close this page". **Primary: Review the draft so far.**
- **Review:** the whole draft in one scroll: introduction, then scenes, threats, people, places, lore, tables and handouts as collapsible groups with counts. Every row has Edit, Delete and a Draft or Approved chip; items the builder is unsure of carry an amber "Check this" and a switch filters to them; "Ask the builder for changes" opens the refinement chat. **Primary: Approve all (N),** in a sticky bar that says what happens.

### 5. GM campaign on desktop (`#/gm` at 1440)
- **Regions:** campaign header (name, rules chip, **Chat | World** tabs, people, Invite); chat (about 880px) with a channel switcher on top; the GM panel (460px) with five tabs. The old channel column, the left Moves/Oracles panel and the right-hand panel that repeated the main tabs are gone.
- **Channel switcher:** "# In character ▾" opens a menu with three sections: Channels (in-character, out-of-character, GM-made ones), Private (GM only, with a lock) and Direct messages, each with an unread dot. A "⋯" menu holds Search posts, New channel, Rename, Archive and Mark all as read (GM-only items hidden from players). A dot on the switcher means another channel has something unread. IC/OOC is a channel, not a per-post tag.
- **Composer:** a "post as" chip (the GM or any NPC's voice), an attached-picture chip, a paperclip (upload or picks from the picture library), one Roll button, the box, Send. An assistant or reveal draft drops into the box with a pink banner and a ring.
- **Roll sheet (GM):** two tabs, Oracles (the adventure's tables including GM-only ones, and the ruleset's) and Dice. Search, choose, then press the one Roll button; it never rolls on a single tap. A GM-only table shows its result only to the GM, with "Share with players". A GM sees no stat picker.
- **World tab:** Map, Places, People, Lore, Characters and Notes, so everything that was reachable before still has a home. GMs see hidden items with a status chip.
- **GM panel tabs:** Scenes, Threats, Rolls, Outline, Assistant.
  - **Scenes:** an "Off-book scene" button pinned at the top of the tab (it stays put while the list scrolls); assistant suggestions when present; In play (several allowed); Next, with Start.
  - **In-play scene card:** stakes, how it opens, "How did it go?" (three plain choices showing what follows each), a passage link, and "Who and where" with the Reveal split button for each person, place and handout.
  - **Threats:** the 10-box menace track with minus and plus, Reveal. When a track is full the card says what happens and offers **What changes now?**, which opens assistant proposals (consequence, rewrite, new scene) to apply or dismiss.
  - **Rolls, Outline, Assistant** as before; "Put in the chat box" moves a draft into the composer.
- **Feedback:** inline, at the top of the panel ("Harbour office revealed. A draft is waiting in the chat box."). No toast.
- **Primary action:** Send.

### 6. GM campaign on a phone (`#/gm` at 390)
- **Regions:** phone bar; three tabs: Chat, GM panel (badge for waiting suggestions), World; the channel switcher heads the chat.
- **Chat tab:** full height; the composer is pinned at the bottom (post-as chip, then paperclip, Roll, box, Send, all 44px). Nothing floats; the roll sheet is a bottom drawer that opens only when asked.
- **GM panel tab:** the same five sub-tabs as desktop, which fit at 390 without scrolling; Off-book pinned at the top of Scenes. "Reveal and post" or "Put in the chat box" leaves a dot on the Chat tab ("a draft is waiting"); the GM is never yanked out of the panel.
- **World tab:** the same sections as chips that wrap.

### 7. The player's campaign (`#/player`)
- **Flow (phone first):** Join (the invitation, the adventure, the GM) → Character in three steps (who you are, what you are best at, a first asset) → the introduction ("Start playing") → play. Every step's one button sits in a fixed footer of the screen body, so it is never clipped.
- **Play tabs:** Chat, World, Me.
- **Chat:** the same channel switcher, minus GM-only items; direct messages show the GM and other players. The composer has the paperclip (upload or library) and one Roll button.
- **Roll sheet (player):** Moves, Oracles, Dice. Moves are searchable; choosing one shows what it needs (stat chips plus an "adds" stepper, or a track picker for progress moves such as Fulfill Your Vow); the one Roll button rolls and posts. Oracles lists only what the GM has not hidden.
- **World:** only what the GM revealed (map, places, people, lore), the party, and "My notes". **Me:** name, stats, health, spirit, supply, momentum, **vows and tracks**, asset and bond.
- **Desktop:** chat in the middle and a right column with Me.

### 8. Ruleset editor (`#/rulesets`)
- **Regions:** a ruleset picker (built-ins with a lock, your own); the name, renamed in place with the pencil, with chips; three tabs: Moves, Oracle tables, Assets; a list with an Add button.
- **Built-in rulesets** are read-only with one primary, "Copy to edit", which makes the copy and puts its name field in edit mode.
- **Edit forms:** a move (name, roll with, when you..., strong, weak, miss), an oracle table (name, dice, results one per line), an asset (name, type, abilities). Cancel and Save are 44px.
- **Primary action:** Add move, Add oracle table or Add asset; Copy to edit on a built-in.

---

## What moves where on a phone, and why

| Desktop | Phone | Why |
|---|---|---|
| Rail with five entries | Menu button and drawer | The screen is for the task. The drawer is one tap from anywhere. |
| Section list beside the adventure | A hub of tiles, then a page per section | Nine tabs do not fit, and tiles show counts. |
| Book contents and reader side by side | Contents, then reader | One thing on screen at a time. |
| Chat and GM panel side by side | Tabs: Chat, GM panel, World | The GM needs both but never at once. |
| Chat / World tabs in the header | The same tabs, under the phone bar | One place to look for the map, people and notes. |
| Approve bar floating at the bottom of the page | Approve bar fixed to the bottom | The list is long and the action is the point. |
| Dialogs | Full-screen forms with Save at the bottom | Keyboard-friendly, nothing clipped. |
| Roll dialog | Bottom drawer | Thumb reach. |

## Open design questions, with a recommendation

1. **Does the channel model stay?** Yes (decided): channels, private channels and direct messages stay, with IC/OOC as channels; the change is presentational (a switcher instead of a column, no repeated tabs). Open: whether the switcher should remember the last channel per device. Recommendation: yes, and open on in-character for a player's first visit.
2. **Where does the GM panel live on a tablet (600 to 899px)?** The mockup uses the phone layout below 900px. Recommendation: keep it until 900, because chat needs about 560px to feel roomy.
3. **Is "Passage" in the scene card enough to reach the book, or should the book open beside the chat?** The mockup opens the reader as its own page. Recommendation: keep it as a page; add a side drawer only if flipping back and forth proves annoying.
4. **Apply suggestions one by one, or "Apply all"?** One by one, because each changes the story. Recommendation: add "Apply all" only after play shows suggestions are usually right.
5. **How many models in the estimate?** Three plain names with prices. Recommendation: keep three, fast and cheap by default, with the model's real name in small type under each.
6. **"Reveal and post" drafts into the composer rather than posting.** Recommendation: keep; it is one extra tap, never posts by surprise, and lets the GM add a line. A setting "always post when I reveal" can come later.
7. **Dark mode.** Not mocked. Recommendation: build on theme tokens so it comes free, then check it.
8. **A hand-made adventure with no book.** The page works the same without a source book (empty state and a drop zone). Recommendation: a "Write your own" start on New campaign step 3 can follow after first use.
9. **Characters and Rules menu entries** are unchanged and not designed here.

## Known gaps in the mockups

- Pictures are generated placeholders, not real images.
- Delve sites (spec 5) are not mocked.
- Dark mode and the other three themes are not mocked.
- Nothing persists; reloading resets all state. The player's join and character steps are a sketch of the flow, not the full character builder.
