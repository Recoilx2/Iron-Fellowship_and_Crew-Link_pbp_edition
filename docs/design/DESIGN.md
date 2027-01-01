# Redesign mockups: design notes

PROTOTYPE, throwaway. Examples in this file use only the invented adventure "The Salt Ledger" (a drowned harbour town, a harbour-master named Orrin, tide-wives, a ledger-house).

**Design reference (repo-safe).** Every example in this file uses an invented adventure, "The Salt Ledger". The screenshots are in `shots/` next to this file, named `desktop-NN-...jpg` (1440x900) and `phone-NN-...jpg` (390x844), one per screen state at both sizes (the two keyboard shots are 390x508). The mockup was throwaway; treat it as a layout and behaviour reference, not code to copy. Layouts switch to the phone layout at 900px wide.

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
5. Reveal is a split button: "Reveal" (turns green and reads "Revealed"), with a caret that offers "Reveal and post" (drafts the item's card into the chat box) and, once revealed, "Post to chat" and "Hide again" (`desktop-05-gm-reveal-menu`, `-revealed-menu`). It is the same button on every hidden row, wherever the row is: scene card, World, threat card, handout viewer.
6. Destructive: text button in red inside the edit form, never in a row.

**Status chips.** "Hidden from players" (grey, eye-off) and "Players can see this" (green, eye). Rank chips are colour-coded by rank. "Check this" is amber. All other chips are neutral outlines.

**Empty states.** A dashed box with an icon, one sentence that says what the thing is for, and the one button that fills it ("No handouts yet. A handout is a letter, a poster or a map you can show your players." + Add handout).

**Reveal cards and handouts.** A reveal post in chat is a card: a picture, or a paper-look excerpt (cream sheet, serif, a thin darker edge) when there is none; below it the kind, the name and one line; "Open in World". Handouts are the only item with a viewer of their own, and there is exactly one (paper-look sheet, picture first, serif text; GMs also get Reveal).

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
- **Regions:** campaign header (name, rules chip, **Chat | World** tabs, people, Invite); chat (about 880px) with a channel switcher on top; the GM panel (460px) with a party strip and five tabs. The old channel column, the left Moves/Oracles panel and the right-hand panel that repeated the main tabs are gone.
- **Channel switcher:** "# In character ▾" opens a menu with three sections: Channels (in-character, out-of-character, GM-made ones), Private (GM only, with a lock) and Direct messages, each with an unread dot. A "⋯" menu holds Search posts, New channel, Rename, Archive and Mark all as read (GM-only items hidden from players). A dot on the switcher means another channel has something unread. IC/OOC is a channel, not a per-post tag.
- **Composer (today's behaviour, new look):**
  - A "post as" chip (the GM, or any NPC's voice; a GM who also plays a character sees that character too). Players have no such chip: the channel decides their voice, as today.
  - A paperclip with "Upload from this device" and "Pick from the picture library" (`desktop-05-gm-attach-menu`). As today, several pictures can also be dropped or pasted into the box.
  - A picture chip. For a library picture that is still hidden from players the chip is amber and says "Hidden from players. Posting it reveals it." (Q16: nothing reaches players until the GM posts or reveals it.)
  - A **Roll** button with a visible label (the paperclip stays an icon).
  - A rolled result waits in the box as a **pending roll chip**: name, working, result, a remove button, **Burn momentum** when burning would improve the result, and, for a GM, the **Only I see this** switch. Send posts the roll with whatever the user typed. A roll alone can be sent.
  - The box, Send. An assistant or reveal draft drops into the box with a pink banner ("Draft for # In character. Edit it, then Send.") and a ring.
- **Roll sheet:** tabs **Moves** (whenever the viewer has an active character, including a GM who plays one: `desktop-05-gm-roll-sheet-coop`), **Oracles** and **Dice**. Oracles holds **Ask the Oracle** (a yes-or-no with five odds), **Roll a stat** (only with an active character), then the adventure's tables (GM-only ones shown to the GM only) and the ruleset's. A GM always has the **Only I see this** switch above the Roll button; it is on and locked for a GM-only table. Choosing a move folds the list down to that move and shows its "Roll with" stats (only the ones the move allows, and a single-stat move is pre-selected) and the Adds stepper above the fold. The one **Roll** button never rolls on a single tap, and **the sheet closes after a successful roll**: the result is waiting in the chat box (`desktop-05-gm-roll-waiting`).
- **Reveal cards and the handout viewer:** a reveal post is a **card**: a picture or, for a handout without one, a paper-look excerpt; the name; one line; "Open in World". It opens the item in World (the right section, the row marked). A handout opens in the **handout viewer**, which is the same dialog everywhere (a centred dialog on desktop, full screen on a phone): paper look, the picture first when there is one, serif text, Close. For a GM it also carries the Reveal split button (`desktop-05-gm-handout-viewer`).
- **World tab:** ten chips that wrap: **Map, Places, People, Lore, Handouts, Threats, Characters, Tracks, Introduction, Notes**, so everything that was reachable before has a home.
  - Every hidden row (place, person, lore, handout, threat) carries the same **Reveal split button** as the scene card (`desktop-05-gm-world`, `-world-handouts`). The status chip is dropped there because the button is the status.
  - **Characters** rows open the full character card (stats, condition meters, assets, conditions, vows), as the GM gets today (`desktop-05-gm-character-card`).
  - **Tracks** is today's Tracks tab: shared condition meters and the campaign's progress tracks (`desktop-05-gm-world-tracks`). Shared meters appear only if the ruleset has them.
  - **Introduction** shows the text players read when they joined, rereadable by them and visible to the GM, with a link to edit it in the adventure.
  - **Threats** for a player shows only revealed threats: name, kind, what it wants. Never the menace, which only the GM sees. The chip itself is hidden for a player until the GM has revealed one.
  - **Map** is a placeholder picture. The real map's toolbar and labels (audit F8) are fixed in the spec for the map, not here.
- **GM panel:** a **party strip** on top (a player's initials and one meter, health, per character; tap one for the full card), then the tabs Scenes, Threats, Rolls, Outline, Assistant. The tab strip scrolls sideways if the labels ever stop fitting.
  - **Scenes:** an "Off-book scene" button pinned at the top of the tab with an opaque bar, a divider and one line of help ("For when the party goes somewhere the book does not cover."); then **assistant suggestions**; In play (several allowed); Next, with Start.
  - **Assistant suggestions stack.** Each "How did it go?", and each full threat's "What changes now?", adds its own block, newest first. The next one never replaces the last. A block closes when all its items are applied or dismissed (`desktop-05-gm-proposals`).
  - **In-play scene card:** stakes, how it opens, "How did it go?" (three plain choices showing what follows each), a passage link, and "Who and where" with the Reveal split button for each person, place and handout. **Every in-play scene has it, an off-book one included**, with **Add a person, place or handout** at the bottom: a dialog lists what the adventure holds (People, Places, Handouts), one tap adds, anything added starts hidden, and "Make a new one in the adventure" is the way out (`desktop-05-gm-offbook`, `-offbook-add`).
  - **Threats:** the 10-box menace track with minus and plus, Reveal. When a track is full the card says what happens and offers **What changes now?**, which adds a suggestions block (consequence, rewrite, new scene) to apply or dismiss.
  - **Rolls:** the adventure's tables with a Roll button; the result card has the **Only I see this** switch and **Put in the chat box** (it lands as a pending roll chip, like a sheet roll).
  - **Outline:** the GM's big-picture notes, which the assistant reads (`desktop-05-gm-outline`).
  - **Assistant:** one line, "The assistant reads: scenes in play, threats, outline, recent posts", with a link to **Context** (audit F15): a checklist of what it may read with an approximate size each, a size bar against what the model can hold, and how many recent posts to read (`desktop-05-gm-context`). Then the suggested prompts, the conversation and "Put in the chat box". A draft that has a picture brings the picture too, into the picture chip (`desktop-05-gm-draft-in-composer`).
- **A split party** is run with the channels that exist (a GM-made channel per group if the table wants one). **Scenes do not own channels**: nothing links a scene to characters or a channel, and that is out of scope. A scene's draft lands in **the channel the GM has open**; it never switches channels for them. The stack of suggestions and the folded phone cards (below) are what make several scenes in play workable.
- **Feedback:** inline, at the top of the panel (or of World on a phone) ("Harbour office revealed. A card is waiting in the chat box."). No toast.
- **Primary action:** Send.

### 6. GM campaign on a phone (`#/gm` at 390)
- **Regions:** phone bar; three tabs: Chat, GM panel (badge for waiting suggestions), World; the channel switcher heads the chat.
- **Chat tab:** full height; the composer is pinned at the bottom in one row: avatar button (the GM only: who the post is as, with that voice's initial), paperclip, **Roll** (icon over a visible label), the box, Send, all 44px tall or more. Players have no post-as control at all, so their row is paperclip, Roll, box, Send. Waiting things (draft banner, card, picture chip, roll chip) appear above the row only while there is one. Nothing floats; the roll sheet is a bottom drawer that opens only when asked.
- **Keyboard open (`phone-06-gm-phone-keyboard`, `phone-07-player-keyboard`):** the phone bar and the tab strip fold away while the box has focus and return when it loses it; what is left is the channel switcher, the messages and the composer. **Target: at least 6 lines of messages visible with the keyboard open on a 390 by 844 screen.** The shots simulate a 336px keyboard, so they are 390 by 508; the messages area measures 348px for a GM (a three-line message in the box, because the GM's row is narrower) and 371px for a player (two lines), about 14 and 15 lines of text at 24px, more than twice the target. Build note: size the page from the visual viewport (`window.visualViewport.height`), because `100dvh` does not shrink with the keyboard on iOS or recent Android. Tapping the messages, or closing the keyboard, ends focus.
- **GM panel tab:** the **party strip** first, then the same five sub-tabs as desktop (the strip scrolls if it must), Off-book pinned at the top of Scenes. **Only one in-play scene card is open at a time**; each other one is folded to its title and two actions, "How did it go?" and "Open", so Next is never two screens away (`phone-06-gm-phone-gm-tab`). "Reveal and post" or "Put in the chat box" leaves a dot on the Chat tab ("a draft is waiting"); the GM is never yanked out of the panel.
- **World tab:** the same ten sections as chips that wrap, with Reveal split buttons under each row's text.

### 7. The player's campaign (`#/player`)
- **Flow (phone first), in the owner's order:** **join → introduction → character → post → roll.** Join (the invitation), the introduction ("Next: make your character"), the character in three steps, then play: the first post, then the first roll. Every step's one button sits in a fixed footer of the screen body, so it is never clipped.
  - **Join** shows the campaign's name, the GM and the ruleset. It never shows the adventure's name or blurb (adventures are private to their creator, and the name can spoil the plot). While the join is pending the button reads **"Joining..."** with a spinner and is disabled (`phone-07-player-join-pending`).
  - **Introduction:** dark, serif, the opening picture, "What you know", and a line saying it can be reread under World.
  - **Character** reuses **today's character creation, and its stat rules**, inside the footer frame: step 1 name and an optional portrait; step 2 stats (today's standard array: place 3, 2, 2, 1 and 1 across the five stats, one number each, with "Still to place" and a "Use custom stat values" link); step 3 a first asset. Do not build any other stat logic. The mockup opens step 2 with Ada's numbers already placed, so what you see there is what Me shows afterwards (2, 1, 2, 1, 3 for Edge, Heart, Iron, Shadow and Wits). There is no free-text "who were you" field because today's form has none.
- **Play tabs:** Chat, World, Me.
- **Chat:** the same channel switcher, minus GM-only items; direct messages show the GM and other players. The composer has the paperclip, **Roll**, the box and Send, and the same pending roll chip with **Burn momentum** (`phone-07-player-roll-waiting`, `-roll-burned`). A reveal post is a card in the feed; tapping it opens the item in World (`phone-07-player-handout`).
- **Roll sheet (player):** Moves, Oracles, Dice. Moves are searchable; choosing one folds the list to that move and shows its allowed stats and an Adds stepper, or a track picker for progress moves such as Fulfill Your Vow. Oracles holds Ask the Oracle and Roll a stat, then the tables the GM has not hidden. Roll closes the sheet and leaves the result in the box.
- **World:** only what the GM revealed (map, places, people, lore, handouts, threats), plus the characters (full card on tap), tracks, **the introduction** and "My notes". **Me:** name, stats, health, spirit, supply, momentum (drawn over its real range, -6 to +10, with a mark at 0), **vows and tracks**, asset and bond.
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
| Dialogs, the handout viewer, the character card | Full-screen, with Close or Save at the bottom | Keyboard-friendly, nothing clipped. |
| "Post as" chip row above the box (GM) | An avatar button in the input row; no control for a player | A player has one voice, and the row cost about 48px. |
| App bar and tab strip above chat | Fold away while the box has focus | Six lines of messages must stay visible with the keyboard open. |
| Party strip at the top of the GM panel | The same strip at the top of the GM tab | Health at a glance without leaving the panel. |
| Every in-play scene card open | One open, the rest a title and two actions | Next stays reachable. |
| Roll dialog | Bottom drawer | Thumb reach. |

## Open design questions, with a recommendation

1. **Does the channel model stay?** Yes (decided): channels, private channels and direct messages stay, with IC/OOC as channels; the change is presentational (a switcher instead of a column, no repeated tabs). Open: whether the switcher should remember the last channel per device. Recommendation: yes, and open on in-character for a player's first visit.
2. **Where does the GM panel live on a tablet (600 to 899px)?** The mockup uses the phone layout below 900px. Recommendation: keep it until 900, because chat needs about 560px to feel roomy.
3. **Is "Passage" in the scene card enough to reach the book, or should the book open beside the chat?** The mockup opens the reader as its own page. Recommendation: keep it as a page; add a side drawer only if flipping back and forth proves annoying.
4. **Apply suggestions one by one, or "Apply all"?** One by one, because each changes the story. Recommendation: add "Apply all" only after play shows suggestions are usually right.
5. **How many models in the estimate?** Three plain names with prices. Recommendation: keep three, fast and cheap by default, with the model's real name in small type under each.
6. **"Reveal and post" drafts a card into the composer rather than posting.** Recommendation: keep; it is one extra tap, never posts by surprise, and lets the GM add a line. A setting "always post when I reveal" can come later.
7. **Dark mode.** Not mocked. Recommendation: build on theme tokens so it comes free, then check it.
8. **A hand-made adventure with no book.** The page works the same without a source book (empty state and a drop zone). Recommendation: a "Write your own" start on New campaign step 3 can follow after first use.
9. **Characters and Rules menu entries** are unchanged and not designed here.
10. **Should a scene own a channel?** No (decided for this spec): scenes do not own channels, so a split party is run with the channels that exist and a draft lands in the channel the GM has open. Recommendation: revisit only if play shows GMs struggling to tell two groups apart.
11. **Where does an assistant draft land?** In the channel the GM has open, never switching it. Recommendation: keep; a draft that suits another channel is one channel change away.

## Known gaps in the mockups

- Pictures are generated placeholders, not real images.
- Delve sites (spec 5) are not mocked.
- Dark mode and the other three themes are not mocked.
- The map is a placeholder; its toolbar and labels (audit F8) are fixed in the spec for the map.
- Nothing persists; reloading resets all state. The player's join and character steps are a sketch of the flow around today's character creation, not a second builder. Burn momentum, Ask the Oracle's odds and the Context sizes are sketches of today's rules and today's panel.
- The keyboard is simulated by shrinking the screen to 390 by 508 (a 336px keyboard); it is not drawn. Real keyboards vary, so check the 6-line target on a device.
- Dice are random. `?seed=N` on the address repeats them, which is how the shots show a weak hit that Burn momentum turns into a strong one. `?coop=1` on `#/gm` makes the GM also play a character.
