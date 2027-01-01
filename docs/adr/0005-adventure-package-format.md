# Adventures import from a versioned package that outside tools can produce

A published adventure can run past 100,000 words and hundreds of images; the
test book is 164 pages in a 158 MB PDF. The owner wants any outside tool, such
as Claude Code or a script, to be able to prepare an adventure and hand the app
the finished result. So the app imports, and its export writes, one documented
adventure package: a folder or zip with the source book as Markdown, a pictures
folder, and a manifest that says what each picture is and can carry ready-made
chapters, scenes, threats, NPCs, places, lore, tables and handouts. Whatever the
manifest leaves out, the builder's breakdown of the source book fills in. The
manifest carries a format version, and changes stay backward compatible so
older packages keep loading.

## Considered options

- **Pull pictures out of PDFs inside the app**: dropped. It is slow on a book
  this size and often picks up page decoration instead of maps and handouts.
  The playsets spec's choice, that maps come from images the GM supplies, still
  stands.
- **Keep the playset export zip as an internal format**: dropped, because
  outside tools could not rely on a format that changes without notice.

## Consequences

- The package format is a public interface. It is documented, versioned and
  checked on import, and import errors name the file and field at fault.
- The playset export zip moves to this format, so exporting, editing and
  importing again works.
