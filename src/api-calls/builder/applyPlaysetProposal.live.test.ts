/** @vitest-environment jsdom */
import { afterEach, describe, expect, it } from "vitest";

import { applyPlaysetProposal } from "api-calls/builder/applyPlaysetProposal";
import { decodeNoteContent } from "api-calls/notes/noteContent";
import { yjsUpdateToMarkdown } from "services/export/yjsToMarkdown";
import {
  adminClient,
  createPerson,
  deletePerson,
  liveStackConfig,
  type LivePerson,
  type LiveStackConfig,
} from "api-calls/testing/liveHarness";
import {
  insertPlaysetAs,
  readAsAdmin,
  signSingletonInAs,
  signSingletonOut,
} from "api-calls/testing/playsetLiveHarness";

const config = liveStackConfig();

// Applying a playset proposal through the client call (#379): the
// singleton client is signed in as the person acting, as in the
// app, and every outcome is read back with the service key,
// because the refused and applied states are the point, not the
// creator's own view of them. The call converts the proposal's
// Markdown notes to Yjs note content (#484) before the database
// function writes them, so the stored contents decode back to the
// proposal's Markdown. The proposal-message fixtures read the
// builder conversation tables (#315, #487).
describe.skipIf(!config)("applying a playset proposal (#379)", () => {
  const cfg = config as LiveStackConfig;
  let people: LivePerson[] = [];
  let playsetIds: string[] = [];

  afterEach(async () => {
    await signSingletonOut().catch(() => {});
    if (playsetIds.length > 0) {
      await adminClient(cfg).from("playsets").delete().in("id", playsetIds);
      playsetIds = [];
    }
    await Promise.all(
      people.map((person) => deletePerson(cfg, person.userId).catch(() => {}))
    );
    people = [];
  });

  async function setUpPeople() {
    const creator = await createPerson(cfg, "creator");
    const other = await createPerson(cfg, "other");
    people.push(creator, other);
    return { creator, other };
  }

  /** A pending proposal message on a playset conversation owned by its creator. */
  async function insertProposal(
    creator: LivePerson,
    playsetId: string,
    proposal: Record<string, unknown>,
    proposalState = "pending"
  ): Promise<string> {
    const { data: conversation, error: conversationError } =
      await creator.client
        .from("builder_conversations")
        .insert({
          playset_id: playsetId,
          owner_id: creator.userId,
          title: "A new playset",
        })
        .select("id")
        .single();
    if (conversationError) throw conversationError;
    const { data: message, error: messageError } = await creator.client
      .from("builder_messages")
      .insert({
        conversation_id: conversation.id,
        role: "assistant",
        content: "Here is a proposal.",
        proposal: { change: proposal },
        proposal_state: proposalState,
      })
      .select("id")
      .single();
    if (messageError) throw messageError;
    return message.id as string;
  }

  async function readProposalState(messageId: string): Promise<string> {
    const { data, error } = await adminClient(cfg)
      .from("builder_messages")
      .select("proposal_state")
      .eq("id", messageId)
      .single();
    if (error) throw error;
    return data.proposal_state as string;
  }

  async function expectRefusal(
    person: LivePerson,
    params: Parameters<typeof applyPlaysetProposal>[0],
    message: RegExp
  ): Promise<void> {
    await signSingletonInAs(person);
    let caught: unknown;
    try {
      await applyPlaysetProposal(params);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeTruthy();
    expect((caught as { message?: unknown }).message).toMatch(message);
  }

  const npcItem = {
    kind: "npc" as const,
    name: "Miri Tidewalker",
    voice: "Low and quick",
    gmDetails: {
      goal: "Get the ferry running",
      role: "Harbour pilot",
      descriptor: "Salt-stained coat",
      disposition: "Wary",
      activity: "Patrolling the quay",
      firstLook: "A lantern over one shoulder",
      revealedAspect: "She was once a pirate",
    },
    notes: {
      public: "Ask for **Miri** at the tide gate.",
      gmOnly: "She owes the harbormaster.",
    },
  };

  it("the creator's apply of an NPC writes the NPC, its GM details, both notes and both note contents, and marks the proposal applied, in one call", { timeout: 120000 }, async () => {
    const { creator } = await setUpPeople();
    const playsetId = await insertPlaysetAs(
      creator,
      "Proposal Playset",
      playsetIds
    );
    const messageId = await insertProposal(creator, playsetId, npcItem);

    await signSingletonInAs(creator);
    const result = await applyPlaysetProposal({
      proposalMessageId: messageId,
      item: npcItem,
    });
    expect(result.itemKind).toBe("npc");

    const npcs = await readAsAdmin(cfg, "playset_npcs", "id", result.itemId);
    expect(npcs).toEqual([
      expect.objectContaining({
        id: result.itemId,
        playset_id: playsetId,
        name: "Miri Tidewalker",
        voice: "Low and quick",
      }),
    ]);

    const gmDetails = await readAsAdmin(
      cfg,
      "playset_npc_gm_details",
      "npc_id",
      result.itemId
    );
    expect(gmDetails).toEqual([
      expect.objectContaining({
        goal: "Get the ferry running",
        role: "Harbour pilot",
        descriptor: "Salt-stained coat",
        disposition: "Wary",
        activity: "Patrolling the quay",
        first_look: "A lantern over one shoulder",
        revealed_aspect: "She was once a pirate",
      }),
    ]);

    const notes = await readAsAdmin(
      cfg,
      "playset_notes",
      "npc_id",
      result.itemId
    );
    expect(notes).toHaveLength(2);
    const noteByGmOnly = new Map(
      notes.map((note) => [note.gm_only as boolean, note])
    );
    expect(noteByGmOnly.get(false)).toMatchObject({
      playset_id: playsetId,
      npc_id: result.itemId,
      gm_only: false,
    });
    expect(noteByGmOnly.get(true)).toMatchObject({
      playset_id: playsetId,
      npc_id: result.itemId,
      gm_only: true,
    });

    // Both note contents were written, converted from the
    // proposal's Markdown: decoding each reads back as the
    // Markdown it came from.
    const contentsByGmOnly = new Map<boolean, string>();
    for (const gmOnly of [false, true]) {
      const note = noteByGmOnly.get(gmOnly) as { id: string };
      const contents = await readAsAdmin(
        cfg,
        "playset_note_contents",
        "note_id",
        note.id
      );
      expect(contents).toHaveLength(1);
      contentsByGmOnly.set(
        gmOnly,
        yjsUpdateToMarkdown(
          decodeNoteContent(contents[0].content as string)
        )
      );
    }
    expect(contentsByGmOnly.get(false)).toBe(
      "Ask for **Miri** at the tide gate."
    );
    expect(contentsByGmOnly.get(true)).toBe("She owes the harbormaster.");

    expect(await readProposalState(messageId)).toBe("applied");
  });

  it("a failing apply (a location whose parent belongs to another playset) writes nothing and leaves the proposal pending", { timeout: 120000 }, async () => {
    const { creator } = await setUpPeople();
    const playsetId = await insertPlaysetAs(
      creator,
      "Proposal Playset",
      playsetIds
    );
    const otherPlaysetId = await insertPlaysetAs(
      creator,
      "Foreign Playset",
      playsetIds
    );
    const { data: foreignLocation, error: foreignError } = await creator.client
      .from("playset_locations")
      .insert({ playset_id: otherPlaysetId, name: "Foreign parent" })
      .select("id")
      .single();
    if (foreignError) throw foreignError;

    const locationItem = {
      kind: "location" as const,
      name: "The Drowned Bell",
      parentLocationId: foreignLocation.id as string,
      gmDetails: { descriptor: "A bell beneath the harbour" },
      notes: { public: "Ring it once." },
    };
    const messageId = await insertProposal(creator, playsetId, locationItem);

    await expectRefusal(
      creator,
      { proposalMessageId: messageId, item: locationItem },
      /parent must belong to the same playset/i
    );

    // Nothing was written on either playset, and the proposal is
    // still pending: no location here, no notes, no contents.
    expect(
      await readAsAdmin(cfg, "playset_locations", "playset_id", playsetId)
    ).toEqual([]);
    expect(
      await readAsAdmin(cfg, "playset_notes", "playset_id", playsetId)
    ).toEqual([]);
    expect(await readProposalState(messageId)).toBe("pending");
  });

  it("another user's call, and a second apply of an applied proposal, are refused and write nothing", { timeout: 120000 }, async () => {
    const { creator, other } = await setUpPeople();
    const playsetId = await insertPlaysetAs(
      creator,
      "Proposal Playset",
      playsetIds
    );
    const messageId = await insertProposal(creator, playsetId, npcItem);

    await expectRefusal(
      other,
      { proposalMessageId: messageId, item: npcItem },
      /not in your conversation on this playset/i
    );
    expect(
      await readAsAdmin(cfg, "playset_npcs", "playset_id", playsetId)
    ).toEqual([]);
    expect(await readProposalState(messageId)).toBe("pending");

    await signSingletonInAs(creator);
    await applyPlaysetProposal({
      proposalMessageId: messageId,
      item: npcItem,
    });
    expect(await readProposalState(messageId)).toBe("applied");

    await expectRefusal(
      creator,
      { proposalMessageId: messageId, item: npcItem },
      /only a pending proposal can be applied/i
    );
    const npcs = await readAsAdmin(
      cfg,
      "playset_npcs",
      "playset_id",
      playsetId
    );
    expect(npcs).toHaveLength(1);
    expect(npcs[0]).toMatchObject({ name: "Miri Tidewalker" });
  });

  it("refuses a caller who owns the conversation but is not the playset's creator, writing nothing", { timeout: 120000 }, async () => {
    const { creator, other } = await setUpPeople();
    const playsetId = await insertPlaysetAs(
      creator,
      "Proposal Playset",
      playsetIds
    );
    // A conversation the other user owns on the creator's playset,
    // inserted as admin (row-level security would refuse the other
    // user creating it): only the creator check can refuse this
    // call, so deleting that check fails this test.
    const { data: conversation, error: conversationError } =
      await adminClient(cfg)
        .from("builder_conversations")
        .insert({
          playset_id: playsetId,
          owner_id: other.userId,
          title: "Someone else's conversation",
        })
        .select("id")
        .single();
    if (conversationError) throw conversationError;
    const { data: message, error: messageError } = await adminClient(cfg)
      .from("builder_messages")
      .insert({
        conversation_id: conversation.id,
        role: "assistant",
        content: "Here is a proposal.",
        proposal: { change: npcItem },
        proposal_state: "pending",
      })
      .select("id")
      .single();
    if (messageError) throw messageError;
    const messageId = message.id as string;

    await expectRefusal(
      other,
      { proposalMessageId: messageId, item: npcItem },
      /only the playset creator can apply a proposal/i
    );
    expect(
      await readAsAdmin(cfg, "playset_npcs", "playset_id", playsetId)
    ).toEqual([]);
    expect(await readProposalState(messageId)).toBe("pending");
  });

  it("the creator's apply of a location with a parent in the same playset, and of a lore entry, write their items and notes", { timeout: 120000 }, async () => {
    const { creator } = await setUpPeople();
    const playsetId = await insertPlaysetAs(
      creator,
      "Proposal Playset",
      playsetIds
    );
    const { data: parent, error: parentError } = await creator.client
      .from("playset_locations")
      .insert({ playset_id: playsetId, name: "Harbour Town" })
      .select("id")
      .single();
    if (parentError) throw parentError;

    const locationItem = {
      kind: "location" as const,
      name: "The Tide Gate",
      parentLocationId: parent.id as string,
      gmDetails: {
        descriptor: "A gate under the harbour wall",
        trouble: "Open only at low tide",
        locationFeatures: "Chains and a winch",
        fields: { mood: "Uneasy" },
      },
      notes: {
        public: "Ask at the gatehouse.",
        gmOnly: "The winch is rusted through.",
      },
    };
    const locationMessageId = await insertProposal(
      creator,
      playsetId,
      locationItem
    );

    const loreItem = {
      kind: "lore" as const,
      name: "The Salt Tithe",
      notes: { public: "Every harbour pays in salt." },
    };
    const loreMessageId = await insertProposal(creator, playsetId, loreItem);

    await signSingletonInAs(creator);
    const locationResult = await applyPlaysetProposal({
      proposalMessageId: locationMessageId,
      item: locationItem,
    });
    expect(locationResult.itemKind).toBe("location");
    expect(
      await readAsAdmin(cfg, "playset_locations", "id", locationResult.itemId)
    ).toEqual([
      expect.objectContaining({
        playset_id: playsetId,
        name: "The Tide Gate",
        parent_location_id: parent.id,
      }),
    ]);
    expect(
      await readAsAdmin(
        cfg,
        "playset_location_gm_details",
        "location_id",
        locationResult.itemId
      )
    ).toEqual([
      expect.objectContaining({
        descriptor: "A gate under the harbour wall",
        trouble: "Open only at low tide",
        location_features: "Chains and a winch",
        fields: { mood: "Uneasy" },
      }),
    ]);
    const locationNotes = await readAsAdmin(
      cfg,
      "playset_notes",
      "location_id",
      locationResult.itemId
    );
    expect(locationNotes).toHaveLength(2);
    const locationPublicNote = locationNotes.find(
      (note) => note.gm_only === false
    ) as { id: string };
    const locationContents = await readAsAdmin(
      cfg,
      "playset_note_contents",
      "note_id",
      locationPublicNote.id
    );
    expect(
      yjsUpdateToMarkdown(
        decodeNoteContent(locationContents[0].content as string)
      )
    ).toBe("Ask at the gatehouse.");
    expect(await readProposalState(locationMessageId)).toBe("applied");

    const loreResult = await applyPlaysetProposal({
      proposalMessageId: loreMessageId,
      item: loreItem,
    });
    expect(loreResult.itemKind).toBe("lore");
    expect(
      await readAsAdmin(cfg, "playset_lore", "id", loreResult.itemId)
    ).toEqual([
      expect.objectContaining({
        playset_id: playsetId,
        name: "The Salt Tithe",
      }),
    ]);
    const loreNotes = await readAsAdmin(
      cfg,
      "playset_notes",
      "lore_id",
      loreResult.itemId
    );
    expect(loreNotes).toHaveLength(2);
    const lorePublicNote = loreNotes.find(
      (note) => note.gm_only === false
    ) as { id: string };
    const loreContents = await readAsAdmin(
      cfg,
      "playset_note_contents",
      "note_id",
      lorePublicNote.id
    );
    expect(
      yjsUpdateToMarkdown(decodeNoteContent(loreContents[0].content as string))
    ).toBe("Every harbour pays in salt.");
    expect(await readProposalState(loreMessageId)).toBe("applied");
  });

  it("the creator's apply of a location naming a map image writes that background, an empty map and the client-generated id (#383)", { timeout: 120000 }, async () => {
    const { creator } = await setUpPeople();
    const playsetId = await insertPlaysetAs(
      creator,
      "Proposal Playset",
      playsetIds
    );
    const locationId = crypto.randomUUID();
    const locationItem = {
      kind: "location" as const,
      name: "The Mapped Harbour",
      id: locationId,
      mapBackgroundImageFilename: "harbour-map.png",
      notes: { public: "Mind the tide." },
    };
    const messageId = await insertProposal(creator, playsetId, locationItem);

    await signSingletonInAs(creator);
    const result = await applyPlaysetProposal({
      proposalMessageId: messageId,
      item: locationItem,
    });
    expect(result).toEqual({ itemId: locationId, itemKind: "location" });
    expect(
      await readAsAdmin(cfg, "playset_locations", "id", locationId)
    ).toEqual([
      expect.objectContaining({
        id: locationId,
        playset_id: playsetId,
        name: "The Mapped Harbour",
        map: {},
        map_background_image_filename: "harbour-map.png",
      }),
    ]);
    expect(await readProposalState(messageId)).toBe("applied");
  });

  it("the creator's apply of a random table, a plot step (placed last) and an introduction (replacing the old one) writes each item and marks the proposal applied in one call, and another user's call is refused (#380)", { timeout: 120000 }, async () => {
    const { creator, other } = await setUpPeople();
    const { data: playset, error: playsetError } = await creator.client
      .from("playsets")
      .insert({
        name: "Proposal Playset",
        creator: creator.userId,
        introduction: "The old introduction.",
      })
      .select("id")
      .single();
    if (playsetError) throw playsetError;
    const playsetId = playset.id as string;
    playsetIds.push(playsetId);

    // An existing step, at a sparse order: the applied step must
    // land after it, not on top of it.
    const { error: stepError } = await creator.client
      .from("playset_plot_steps")
      .insert({
        playset_id: playsetId,
        title: "Reach the tide gate",
        sort_order: 5,
      });
    if (stepError) throw stepError;

    const tableItem = {
      kind: "random-table" as const,
      name: "Harbour weather",
      dieSize: 6,
      rows: [
        { low: 1, high: 3, result: "Calm" },
        { low: 4, high: 6, result: "Storm" },
      ],
    };
    const plotStepItem = {
      kind: "plot-step" as const,
      title: "Open the tide gate",
      summary: "Miri works the winch at low tide.",
      details: "The chain is rusted through.",
    };
    const introductionItem = {
      kind: "introduction" as const,
      introduction: "The harbour towns pay the salt tithe at dawn.",
    };
    const tableMessageId = await insertProposal(creator, playsetId, tableItem);
    const plotStepMessageId = await insertProposal(
      creator,
      playsetId,
      plotStepItem
    );
    const introductionMessageId = await insertProposal(
      creator,
      playsetId,
      introductionItem
    );

    // Another user's apply is refused for each kind and writes
    // nothing: no table, no step beyond the existing one, and the
    // introduction still the old text.
    await expectRefusal(
      other,
      { proposalMessageId: tableMessageId, item: tableItem },
      /not in your conversation on this playset/i
    );
    await expectRefusal(
      other,
      { proposalMessageId: plotStepMessageId, item: plotStepItem },
      /not in your conversation on this playset/i
    );
    await expectRefusal(
      other,
      { proposalMessageId: introductionMessageId, item: introductionItem },
      /not in your conversation on this playset/i
    );
    expect(
      await readAsAdmin(cfg, "playset_random_tables", "playset_id", playsetId)
    ).toEqual([]);
    expect(
      (await readAsAdmin(cfg, "playset_plot_steps", "playset_id", playsetId)).map(
        (step) => step.title
      )
    ).toEqual(["Reach the tide gate"]);
    expect(await readAsAdmin(cfg, "playsets", "id", playsetId)).toEqual([
      expect.objectContaining({ introduction: "The old introduction." }),
    ]);
    expect(await readProposalState(tableMessageId)).toBe("pending");
    expect(await readProposalState(plotStepMessageId)).toBe("pending");
    expect(await readProposalState(introductionMessageId)).toBe("pending");

    await signSingletonInAs(creator);

    const tableResult = await applyPlaysetProposal({
      proposalMessageId: tableMessageId,
      item: tableItem,
    });
    expect(tableResult.itemKind).toBe("random-table");
    expect(
      await readAsAdmin(
        cfg,
        "playset_random_tables",
        "id",
        tableResult.itemId
      )
    ).toEqual([
      expect.objectContaining({
        playset_id: playsetId,
        name: "Harbour weather",
        die_size: 6,
        rows: [
          { low: 1, high: 3, result: "Calm" },
          { low: 4, high: 6, result: "Storm" },
        ],
      }),
    ]);
    expect(await readProposalState(tableMessageId)).toBe("applied");

    // A table with no die size set stores null (the default d100).
    const defaultDieItem = {
      kind: "random-table" as const,
      name: "Harbour fog",
      dieSize: null,
      rows: [{ low: 1, high: 100, result: "Fog" }],
    };
    const defaultDieMessageId = await insertProposal(
      creator,
      playsetId,
      defaultDieItem
    );
    const defaultDieResult = await applyPlaysetProposal({
      proposalMessageId: defaultDieMessageId,
      item: defaultDieItem,
    });
    expect(defaultDieResult.itemKind).toBe("random-table");
    expect(
      await readAsAdmin(
        cfg,
        "playset_random_tables",
        "id",
        defaultDieResult.itemId
      )
    ).toEqual([
      expect.objectContaining({
        playset_id: playsetId,
        name: "Harbour fog",
        die_size: null,
        rows: [{ low: 1, high: 100, result: "Fog" }],
      }),
    ]);
    expect(await readProposalState(defaultDieMessageId)).toBe("applied");

    const plotStepResult = await applyPlaysetProposal({
      proposalMessageId: plotStepMessageId,
      item: plotStepItem,
    });
    expect(plotStepResult.itemKind).toBe("plot-step");
    const steps = await readAsAdmin(
      cfg,
      "playset_plot_steps",
      "playset_id",
      playsetId
    );
    const appliedStep = steps.find((step) => step.id === plotStepResult.itemId);
    expect(appliedStep).toMatchObject({
      playset_id: playsetId,
      title: "Open the tide gate",
      summary: "Miri works the winch at low tide.",
      details: "The chain is rusted through.",
      done: false,
    });
    // It was placed last: after the pre-existing step's order.
    const existingStep = steps.find(
      (step) => step.title === "Reach the tide gate"
    ) as { sort_order: number };
    expect((appliedStep as { sort_order: number }).sort_order).toBeGreaterThan(
      existingStep.sort_order
    );
    expect(await readProposalState(plotStepMessageId)).toBe("applied");

    const introductionResult = await applyPlaysetProposal({
      proposalMessageId: introductionMessageId,
      item: introductionItem,
    });
    expect(introductionResult.itemKind).toBe("introduction");
    expect(introductionResult.itemId).toBe(playsetId);
    expect(await readAsAdmin(cfg, "playsets", "id", playsetId)).toEqual([
      expect.objectContaining({
        id: playsetId,
        introduction: "The harbour towns pay the salt tithe at dawn.",
      }),
    ]);
    expect(await readProposalState(introductionMessageId)).toBe("applied");
  });

  it("an applied NPC starts hidden and writes its rank, and an NPC proposal with an unknown rank is refused writing nothing (#725)", { timeout: 120000 }, async () => {
    const { creator } = await setUpPeople();
    const playsetId = await insertPlaysetAs(
      creator,
      "Proposal Playset",
      playsetIds
    );

    const rankedItem = { ...npcItem, rank: "formidable" as const };
    const rankedMessageId = await insertProposal(
      creator,
      playsetId,
      rankedItem
    );
    await signSingletonInAs(creator);
    const result = await applyPlaysetProposal({
      proposalMessageId: rankedMessageId,
      item: rankedItem,
    });
    expect(result.itemKind).toBe("npc");
    expect(
      await readAsAdmin(cfg, "playset_npcs", "id", result.itemId)
    ).toEqual([
      expect.objectContaining({
        id: result.itemId,
        playset_id: playsetId,
        name: "Miri Tidewalker",
        rank: "formidable",
        shared_with_players: false,
      }),
    ]);
    expect(await readProposalState(rankedMessageId)).toBe("applied");

    const invalidItem = {
      ...npcItem,
      name: "Bad Rank",
      rank: "legendary" as never,
    };
    const invalidMessageId = await insertProposal(
      creator,
      playsetId,
      invalidItem
    );
    await expectRefusal(
      creator,
      { proposalMessageId: invalidMessageId, item: invalidItem },
      /rank/i
    );
    expect(
      await readAsAdmin(cfg, "playset_npcs", "playset_id", playsetId)
    ).toHaveLength(1);
    expect(await readProposalState(invalidMessageId)).toBe("pending");
  });

  it("a new adventure item row inserted without a sharing value starts hidden, and one inserted shared stays shared (#725)", { timeout: 120000 }, async () => {
    const { creator } = await setUpPeople();
    const playsetId = await insertPlaysetAs(
      creator,
      "Proposal Playset",
      playsetIds
    );

    const insertRow = async (
      table: string,
      row: Record<string, unknown>
    ): Promise<string> => {
      const { data, error } = await creator.client
        .from(table)
        .insert({ playset_id: playsetId, ...row })
        .select("id")
        .single();
      if (error) throw error;
      return data.id as string;
    };

    for (const [table, name] of [
      ["playset_npcs", "Hidden NPC"],
      ["playset_locations", "Hidden Location"],
      ["playset_lore", "Hidden Lore"],
      ["playset_random_tables", "Hidden Table"],
    ] as const) {
      const id = await insertRow(table, { name });
      expect(await readAsAdmin(cfg, table, "id", id)).toEqual([
        expect.objectContaining({ id, shared_with_players: false }),
      ]);
    }

    const sharedId = await insertRow("playset_npcs", {
      name: "Shared NPC",
      shared_with_players: true,
    });
    expect(
      await readAsAdmin(cfg, "playset_npcs", "id", sharedId)
    ).toEqual([
      expect.objectContaining({ id: sharedId, shared_with_players: true }),
    ]);
  });
});
