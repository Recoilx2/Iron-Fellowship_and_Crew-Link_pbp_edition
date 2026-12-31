# Campaigns read an adventure's files; items are copied; an adventure in use is archived

Starting a campaign from an adventure copies the adventure into the campaign's
world, so play never changes the adventure. The files are the exception: an
adventure's picture library files and its source books stay with the adventure,
and campaigns started from it read them there, through their link to it. Every
item is still copied into the campaign's world: chapters, scenes, threats,
handouts, NPCs, places, lore and tables, and each picture's record (what it is,
where it is used and whether it is revealed). An adventure that a campaign
uses is archived, never deleted, so those campaigns keep reading its files.

This reopens #371's "the copy is independent of the playset" for files only.
Items stay independent copies, as #371 decided; files no longer do, because a
published adventure can carry hundreds of pictures and a book of hundreds of
thousands of words, and copying them into every campaign would store the same
bytes again and again.

## Considered options

- **Copy the files into each campaign's world too**: dropped. It duplicates
  large picture and book files for every campaign started from the adventure.
- **Campaigns read everything from the adventure, without copying items**:
  dropped. Play changes items (a scene's outcome, a threat's menace, what is
  revealed), and those changes belong to the campaign, not the adventure.

## Consequences

- An adventure can hold more than one source book, and campaigns started from
  it read them from the adventure.
- A campaign's own world holds the copied items and each picture's record,
  with its revealed state, while the picture bytes themselves stay with the
  adventure that holds the file.
- Deleting an adventure a campaign uses is refused: the adventure is archived
  instead, so the campaign's link to its files keeps working.
