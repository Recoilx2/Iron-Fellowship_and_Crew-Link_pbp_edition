import { afterEach, describe, expect, it } from "vitest";

import { CampaignType } from "api-calls/campaign/_campaign.type";
import { searchAdventureBooks } from "api-calls/playsets/searchAdventureBooks";
import { startFromPlayset } from "api-calls/playsets/startFromPlayset";
import {
  adminClient,
  createPerson,
  deletePerson,
  grantMembership,
  liveStackConfig,
  type LivePerson,
  type LiveStackConfig,
} from "api-calls/testing/liveHarness";
import {
  insertPlaysetAs,
  readAsAdmin,
  shareAdventure,
  signSingletonInAs,
  signSingletonOut,
} from "api-calls/testing/playsetLiveHarness";

const config = liveStackConfig();

// Seam under test: an adventure's source books (#834, spec #708),
// stored as heading sections and read through each person's own
// token. The creator writes books and sections and reads them; a
// GM of a world whose adventure link names the adventure reads
// them, and keeps reading after the adventure is made private
// again; a player of the campaign started from the adventure, a
// stranger, and a GM of an unlinked world read nothing and search
// returns nothing for them. Search ranks a heading match ("The
// Bell Tower") above a text-only mention, with [[ ]] snippet
// markers. They skip without a stack, like every other live test.
describe.skipIf(!config)("adventure books end to end", () => {
  const cfg = config as LiveStackConfig;
  let people: LivePerson[] = [];
  let playsetIds: string[] = [];
  let campaignIds: string[] = [];
  let worldIds: string[] = [];

  const track = (person: LivePerson) => {
    people.push(person);
    return person;
  };

  afterEach(async () => {
    await signSingletonOut().catch(() => {});
    if (worldIds.length > 0) {
      await adminClient(cfg).from("worlds").delete().in("id", worldIds);
      worldIds = [];
    }
    if (campaignIds.length > 0) {
      await adminClient(cfg).from("campaigns").delete().in("id", campaignIds);
      campaignIds = [];
    }
    if (playsetIds.length > 0) {
      await adminClient(cfg).from("playsets").delete().in("id", playsetIds);
      playsetIds = [];
    }
    await Promise.all(
      people.map((person) => deletePerson(cfg, person.userId).catch(() => {}))
    );
    people = [];
  });

  interface StartedSetup {
    creator: LivePerson;
    gm: LivePerson;
    player: LivePerson;
    stranger: LivePerson;
    unlinkedGm: LivePerson;
    playsetId: string;
    bookId: string;
  }

  // The creator's adventure with one book of two sections, shared
  // so another GM can start from it; that GM's campaign (its world
  // linked to the adventure by the start function) with its
  // player; a stranger; and a GM of a world linked to a different
  // adventure of their own.
  async function setupStartedCampaign(): Promise<StartedSetup> {
    const creator = track(await createPerson(cfg, "creator"));
    const gm = track(await createPerson(cfg, "starting-gm"));
    const player = track(await createPerson(cfg, "player"));
    const stranger = track(await createPerson(cfg, "stranger"));
    const unlinkedGm = track(await createPerson(cfg, "unlinked-gm"));

    const playsetId = await insertPlaysetAs(
      creator,
      "The Drowned Bell",
      playsetIds
    );

    // The creator writes the book and its sections as themselves.
    const { data: book, error: bookError } = await creator.client
      .from("playset_books")
      .insert({
        playset_id: playsetId,
        key: "main",
        title: "The Drowned Bell",
        sort_order: 0,
        size_bytes: 128,
      })
      .select("id")
      .single();
    expect(bookError).toBeNull();
    const bookId = (book as { id: string }).id;
    const { error: sectionsError } = await creator.client
      .from("playset_book_sections")
      .insert([
        {
          // The start section: headed with the book's title, its
          // Markdown only the preface -- a word matched by this
          // heading alone appears nowhere in its text.
          book_id: bookId,
          key: "start",
          heading: "The Drowned Bell",
          level: 0,
          position: 0,
          markdown: "Saltmere keeps its accounts in a ledger of tides.\n",
        },
        {
          book_id: bookId,
          key: "the-bell-tower",
          heading: "The Bell Tower",
          level: 2,
          position: 1,
          markdown:
            "## The Bell Tower\nStone steps climb to the lantern room.\n",
        },
        {
          book_id: bookId,
          key: "the-harbour",
          heading: "The Harbour",
          level: 2,
          position: 2,
          markdown:
            "## The Harbour\nSailors point at the bell tower across the water.\n",
        },
      ]);
    expect(sectionsError).toBeNull();

    // Shared, so the other GM may start from it (#828); starting
    // links their world to the adventure (#811).
    await shareAdventure(cfg, playsetId);
    await signSingletonInAs(gm);
    const started = await startFromPlayset({
      playsetId,
      campaignName: "Drowned Bell Campaign",
      campaignType: CampaignType.Guided,
    });
    campaignIds.push(started.campaignId);
    worldIds.push(started.worldId);
    await grantMembership(cfg, started.campaignId, player.userId, "player");

    // The unlinked GM's world is linked to their own adventure,
    // never to the creator's.
    const ownPlaysetId = await insertPlaysetAs(
      unlinkedGm,
      "An Unrelated Adventure",
      playsetIds
    );
    await signSingletonInAs(unlinkedGm);
    const ownStarted = await startFromPlayset({
      playsetId: ownPlaysetId,
      campaignName: "Unrelated Campaign",
      campaignType: CampaignType.Guided,
    });
    campaignIds.push(ownStarted.campaignId);
    worldIds.push(ownStarted.worldId);

    return { creator, gm, player, stranger, unlinkedGm, playsetId, bookId };
  }

  async function sectionKeysAs(person: LivePerson, bookId: string) {
    const { data, error } = await person.client
      .from("playset_book_sections")
      .select("key")
      .eq("book_id", bookId)
      .order("position", { ascending: true });
    expect(error).toBeNull();
    return (data ?? []).map((row) => (row as { key: string }).key);
  }

  async function searchAs(
    person: LivePerson,
    playsetId: string,
    query = "bell tower"
  ) {
    await signSingletonInAs(person);
    return searchAdventureBooks({ playsetId, query });
  }

  it("lets the creator write and read books and sections and the linked GM read them, while a player, a stranger and an unlinked GM read nothing and cannot write", { timeout: 180000 }, async () => {
    const setup = await setupStartedCampaign();
    const { creator, gm, player, stranger, unlinkedGm, playsetId, bookId } =
      setup;

    // The creator and the linked GM read the book and its sections.
    for (const person of [creator, gm]) {
      const { data: books, error: booksError } = await person.client
        .from("playset_books")
        .select("key,title")
        .eq("playset_id", playsetId);
      expect(booksError).toBeNull();
      expect(books).toEqual([{ key: "main", title: "The Drowned Bell" }]);
      expect(await sectionKeysAs(person, bookId)).toEqual([
        "start",
        "the-bell-tower",
        "the-harbour",
      ]);
    }

    // The campaign's player, a stranger, and a GM of an unlinked
    // world read no book and no section.
    for (const person of [player, stranger, unlinkedGm]) {
      const { data: books, error: booksError } = await person.client
        .from("playset_books")
        .select("key")
        .eq("playset_id", playsetId);
      expect(booksError).toBeNull();
      expect(books).toEqual([]);
      expect(await sectionKeysAs(person, bookId)).toEqual([]);
    }

    // Reading through the link is not writing through it: only the
    // creator writes, so the linked GM's insert is refused and
    // nothing lands.
    const { error: gmWriteError } = await gm.client
      .from("playset_books")
      .insert({ playset_id: playsetId, key: "forged", title: "Forged" });
    expect(gmWriteError).not.toBeNull();
    const forged = await readAsAdmin(cfg, "playset_books", "key", "forged");
    expect(forged).toEqual([]);

    // Nor may the linked GM write a section: an insert is refused,
    // and an update reaches no row.
    const { error: gmSectionError } = await gm.client
      .from("playset_book_sections")
      .insert({
        book_id: bookId,
        key: "forged-section",
        heading: "Forged",
        level: 1,
        position: 9,
        markdown: "Forged text.",
      });
    expect(gmSectionError).not.toBeNull();
    const { data: gmUpdated, error: gmUpdateError } = await gm.client
      .from("playset_book_sections")
      .update({ heading: "Forged" })
      .eq("key", "the-harbour")
      .select("key");
    expect(gmUpdateError).toBeNull();
    expect(gmUpdated).toEqual([]);
    expect(
      await readAsAdmin(cfg, "playset_book_sections", "key", "forged-section")
    ).toEqual([]);

    // Deleting the book deletes its sections with it.
    const { error: deleteError } = await creator.client
      .from("playset_books")
      .delete()
      .eq("id", bookId);
    expect(deleteError).toBeNull();
    expect(
      await readAsAdmin(cfg, "playset_book_sections", "book_id", bookId)
    ).toEqual([]);
  });

  it("ranks a heading match above a text-only mention with [[ ]] snippet markers, and a player's search returns nothing", { timeout: 180000 }, async () => {
    const setup = await setupStartedCampaign();

    // The linked GM searches with their own token: the section
    // headed "The Bell Tower" outranks the one that only mentions
    // a bell tower in its text, and the snippets mark the matches
    // with plain [[ ]] characters, never HTML.
    const gmHits = await searchAs(setup.gm, setup.playsetId);
    expect(gmHits.map((hit) => hit.sectionKey)).toEqual([
      "the-bell-tower",
      "the-harbour",
    ]);
    expect(gmHits[0]).toMatchObject({
      bookKey: "main",
      heading: "The Bell Tower",
      level: 2,
    });
    expect(gmHits[0].rank).toBeGreaterThan(gmHits[1].rank);
    for (const hit of gmHits) {
      expect(hit.snippet).toContain("[[");
      expect(hit.snippet).toContain("]]");
      expect(hit.snippet).not.toContain("<b>");
      expect(hit.snippet).not.toContain("<");
    }

    // A word matched by a heading alone -- "drowned" appears only
    // in the start section's heading, the book's title -- still
    // returns that section with its snippet marked.
    const headingHits = await searchAs(setup.gm, setup.playsetId, "drowned bell");
    expect(headingHits.map((hit) => hit.sectionKey)).toEqual(["start"]);
    expect(headingHits[0].snippet).toContain("[[");
    expect(headingHits[0].snippet).toContain("]]");
    expect(headingHits[0].snippet).not.toContain("<");

    // The creator searches their own adventure too.
    const creatorHits = await searchAs(setup.creator, setup.playsetId);
    expect(creatorHits.map((hit) => hit.sectionKey)).toEqual([
      "the-bell-tower",
      "the-harbour",
    ]);

    // A player of the campaign started from the adventure, a
    // stranger, and the unlinked GM get no hits at all.
    for (const person of [setup.player, setup.stranger, setup.unlinkedGm]) {
      expect(await searchAs(person, setup.playsetId)).toEqual([]);
    }
  });

  it("keeps the linked GM reading sections and searching after the adventure is made private again", { timeout: 180000 }, async () => {
    const setup = await setupStartedCampaign();

    // The adventure goes private again (#828): its shared switch
    // off, written by its creator.
    const { data, error } = await setup.creator.client
      .from("playsets")
      .update({ shared: false })
      .eq("id", setup.playsetId)
      .select("id, shared")
      .single();
    expect(error).toBeNull();
    expect(data).toMatchObject({ shared: false });

    // The world linked before the switch still reads the book and
    // its sections, and still searches them: the read rule keys
    // off the link, not the switch.
    expect(await sectionKeysAs(setup.gm, setup.bookId)).toEqual([
      "start",
      "the-bell-tower",
      "the-harbour",
    ]);
    const gmHits = await searchAs(setup.gm, setup.playsetId);
    expect(gmHits.map((hit) => hit.sectionKey)).toEqual([
      "the-bell-tower",
      "the-harbour",
    ]);

    // And the player, and a stranger, still read and search nothing.
    expect(await sectionKeysAs(setup.player, setup.bookId)).toEqual([]);
    expect(await searchAs(setup.player, setup.playsetId)).toEqual([]);
    expect(await searchAs(setup.stranger, setup.playsetId)).toEqual([]);
  });
});
