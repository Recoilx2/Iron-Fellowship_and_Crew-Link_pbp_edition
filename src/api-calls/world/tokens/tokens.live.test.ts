import { afterEach, describe, expect, it } from "vitest";

import { getSupabaseClient } from "config/supabase.config";
import {
  adminClient,
  createPerson,
  deletePerson,
  liveStackConfig,
  type LivePerson,
  type LiveStackConfig,
} from "api-calls/testing/liveHarness";
import { listTokens } from "api-calls/world/tokens/listTokens";
import { moveToken } from "api-calls/world/tokens/moveToken";
import { placeToken } from "api-calls/world/tokens/placeToken";
import { removeToken } from "api-calls/world/tokens/removeToken";
import { TokenKind } from "api-calls/world/tokens/_token.type";

const config = liveStackConfig();

async function signInAs(person: LivePerson): Promise<void> {
  const { error } = await getSupabaseClient().auth.signInWithPassword({
    email: person.email,
    password: person.password,
  });
  if (error) throw error;
}

async function signOut(): Promise<void> {
  await getSupabaseClient().auth.signOut();
}

/**
 * Token rules end to end (tickets #335, #343, #353): tokens belong to a
 * campaign, so only that campaign's GMs place, move and remove them;
 * its players read them on locations shared with players, and an NPC
 * token only when its NPC is shared with players too, and a GM of
 * another campaign linked to the same world gets nothing. Fixtures are
 * inserted with the service key; the code under test acts as each
 * person through the tokens API.
 */
describe.skipIf(!config)("tokens end to end", () => {
  const cfg = config as LiveStackConfig;
  let people: LivePerson[] = [];

  afterEach(async () => {
    await signOut().catch(() => {});
    await Promise.all(
      people.map((person) => deletePerson(cfg, person.userId).catch(() => {}))
    );
    people = [];
  });

  async function actAs<T>(
    person: LivePerson,
    run: () => Promise<T>
  ): Promise<T> {
    await signOut().catch(() => {});
    await signInAs(person);
    try {
      return await run();
    } finally {
      await signOut().catch(() => {});
    }
  }

  async function setUp() {
    const gm = await createPerson(cfg, "token-gm");
    const otherGm = await createPerson(cfg, "token-other-gm");
    const player = await createPerson(cfg, "token-player");
    const outsider = await createPerson(cfg, "token-outsider");
    people.push(gm, otherGm, player, outsider);

    const admin = adminClient(cfg);
    const worldId = crypto.randomUUID();
    const otherWorldId = crypto.randomUUID();
    const campaignId = crypto.randomUUID();
    const otherCampaignId = crypto.randomUUID();
    const sharedLocationId = crypto.randomUUID();
    const hiddenLocationId = crypto.randomUUID();
    const foreignLocationId = crypto.randomUUID();
    const characterId = crypto.randomUUID();
    const secondCharacterId = crypto.randomUUID();
    const sharedNpcId = crypto.randomUUID();
    const hiddenNpcId = crypto.randomUUID();

    const insert = async (
      table: string,
      row: Record<string, unknown>
    ): Promise<void> => {
      const { error } = await admin.from(table).insert(row);
      expect(error).toBeNull();
    };

    await insert("worlds", {
      id: worldId,
      name: "Token world",
      setting_key: "ironlands",
      owner_ids: [gm.userId],
    });
    await insert("worlds", {
      id: otherWorldId,
      name: "Foreign world",
      setting_key: "ironlands",
      owner_ids: [gm.userId],
    });
    await insert("campaigns", {
      id: campaignId,
      name: "Token campaign",
      type: "co-op",
      world_id: worldId,
    });
    await insert("campaigns", {
      id: otherCampaignId,
      name: "Other token campaign",
      type: "co-op",
      world_id: worldId,
    });
    await insert("campaign_members", {
      campaign_id: campaignId,
      user_id: gm.userId,
      role: "gm",
    });
    await insert("campaign_members", {
      campaign_id: campaignId,
      user_id: player.userId,
      role: "player",
    });
    await insert("campaign_members", {
      campaign_id: otherCampaignId,
      user_id: otherGm.userId,
      role: "gm",
    });
    await insert("world_locations", {
      id: sharedLocationId,
      world_id: worldId,
      name: "Shared location",
      shared_with_players: true,
    });
    await insert("world_locations", {
      id: hiddenLocationId,
      world_id: worldId,
      name: "Hidden location",
      shared_with_players: false,
    });
    await insert("world_locations", {
      id: foreignLocationId,
      world_id: otherWorldId,
      name: "Foreign location",
      shared_with_players: true,
    });
    await insert("characters", {
      id: characterId,
      owner_id: player.userId,
      campaign_id: campaignId,
      name: "Token one",
    });
    // The GM's own character: a player holds at most one active
    // character per campaign, so the second character is not theirs.
    await insert("characters", {
      id: secondCharacterId,
      owner_id: gm.userId,
      campaign_id: campaignId,
      name: "Token two",
    });
    await insert("world_npcs", {
      id: sharedNpcId,
      world_id: worldId,
      name: "Shared NPC",
      shared_with_players: true,
    });
    await insert("world_npcs", {
      id: hiddenNpcId,
      world_id: worldId,
      name: "Hidden NPC",
      shared_with_players: false,
    });

    return {
      gm,
      otherGm,
      player,
      outsider,
      admin,
      worldId,
      campaignId,
      sharedLocationId,
      hiddenLocationId,
      foreignLocationId,
      characterId,
      secondCharacterId,
      sharedNpcId,
      hiddenNpcId,
    };
  }

  it("lets a campaign GM place, move and remove character tokens; a player and a non-member can do none of these", { timeout: 90000 }, async () => {
    const setup = await setUp();

    const placed = await actAs(setup.gm, () =>
      placeToken({
        campaignId: setup.campaignId,
        locationId: setup.sharedLocationId,
        kind: TokenKind.Character,
        characterId: setup.characterId,
        row: 2,
        col: 3,
      })
    );
    expect(placed.characterId).toBe(setup.characterId);
    expect({ row: placed.row, col: placed.col }).toEqual({ row: 2, col: 3 });

    // A character stands on the map at most once per campaign.
    await actAs(setup.gm, () =>
      expect(
        placeToken({
          campaignId: setup.campaignId,
          locationId: setup.sharedLocationId,
          kind: TokenKind.Character,
          characterId: setup.characterId,
          row: 1,
          col: 1,
        })
      ).rejects.toBeTruthy()
    );

    for (const person of [setup.player, setup.outsider]) {
      await actAs(person, async () => {
        await expect(
          placeToken({
            campaignId: setup.campaignId,
            locationId: setup.sharedLocationId,
            kind: TokenKind.Character,
            characterId: setup.secondCharacterId,
            row: 0,
            col: 1,
          })
        ).rejects.toBeTruthy();
        await expect(removeToken({ tokenId: placed.id })).rejects.toBeTruthy();
        // Moving the GM's token is refused too: the update matches no
        // writable row, so the move call fails.
        await expect(
          moveToken({ tokenId: placed.id, row: 5, col: 5 })
        ).rejects.toBeTruthy();
      });
    }

    // The GM's token survives every attempt on its original cell.
    const stillThere = await actAs(setup.gm, () =>
      listTokens({
        campaignId: setup.campaignId,
        locationId: setup.sharedLocationId,
      })
    );
    expect(stillThere.map((token) => token.id)).toEqual([placed.id]);
    expect({ row: stillThere[0].row, col: stillThere[0].col }).toEqual({
      row: 2,
      col: 3,
    });

    // The GM moves the token to another cell of the same location, and
    // the move persists where a reader of the location sees it.
    const movedToken = await actAs(setup.gm, () =>
      moveToken({ tokenId: placed.id, row: 4, col: 5 })
    );
    expect(movedToken.id).toBe(placed.id);
    expect({ row: movedToken.row, col: movedToken.col }).toEqual({
      row: 4,
      col: 5,
    });
    const afterMove = await actAs(setup.gm, () =>
      listTokens({
        campaignId: setup.campaignId,
        locationId: setup.sharedLocationId,
      })
    );
    expect(afterMove.map((token) => token.id)).toEqual([placed.id]);
    expect({ row: afterMove[0].row, col: afterMove[0].col }).toEqual({
      row: 4,
      col: 5,
    });

    // The GM removes it for good.
    await actAs(setup.gm, () => removeToken({ tokenId: placed.id }));
    const afterRemoval = await actAs(setup.gm, () =>
      listTokens({
        campaignId: setup.campaignId,
        locationId: setup.sharedLocationId,
      })
    );
    expect(afterRemoval).toEqual([]);
  });

  it("keeps a GM of another campaign on the same world out entirely", { timeout: 90000 }, async () => {
    const setup = await setUp();

    const placed = await actAs(setup.gm, () =>
      placeToken({
        campaignId: setup.campaignId,
        locationId: setup.sharedLocationId,
        kind: TokenKind.Character,
        characterId: setup.characterId,
        row: 0,
        col: 0,
      })
    );

    await actAs(setup.otherGm, async () => {
      const seen = await listTokens({
        campaignId: setup.campaignId,
        locationId: setup.sharedLocationId,
      });
      expect(seen).toEqual([]);
      await expect(
        placeToken({
          campaignId: setup.campaignId,
          locationId: setup.sharedLocationId,
          kind: TokenKind.Character,
          characterId: setup.secondCharacterId,
          row: 0,
          col: 1,
        })
      ).rejects.toBeTruthy();
      await expect(removeToken({ tokenId: placed.id })).rejects.toBeTruthy();
      await expect(
        moveToken({ tokenId: placed.id, row: 5, col: 5 })
      ).rejects.toBeTruthy();
    });

    const rows = await setup.admin
      .from("tokens")
      .select("id")
      .eq("id", placed.id);
    expect(rows.error).toBeNull();
    expect((rows.data ?? []).map((row) => row.id)).toEqual([placed.id]);
  });

  it("refuses a token outside the campaign's world, and deleting a character deletes its token", { timeout: 90000 }, async () => {
    const setup = await setUp();

    await actAs(setup.gm, () =>
      expect(
        placeToken({
          campaignId: setup.campaignId,
          locationId: setup.foreignLocationId,
          kind: TokenKind.Character,
          characterId: setup.characterId,
          row: 0,
          col: 0,
        })
      ).rejects.toBeTruthy()
    );

    const placed = await actAs(setup.gm, () =>
      placeToken({
        campaignId: setup.campaignId,
        locationId: setup.sharedLocationId,
        kind: TokenKind.Character,
        characterId: setup.characterId,
        row: 0,
        col: 0,
      })
    );

    // The character's owner deletes the character (players write only
    // their own characters); the token goes with it.
    const deleted = await setup.player.client
      .from("characters")
      .delete()
      .eq("id", setup.characterId);
    expect(deleted.error).toBeNull();

    const rows = await setup.admin
      .from("tokens")
      .select("id")
      .eq("id", placed.id);
    expect(rows.error).toBeNull();
    expect(rows.data ?? []).toEqual([]);
  });

  it("shows a player tokens on a shared location and none on a hidden one", { timeout: 90000 }, async () => {
    const setup = await setUp();

    const shared = await actAs(setup.gm, () =>
      placeToken({
        campaignId: setup.campaignId,
        locationId: setup.sharedLocationId,
        kind: TokenKind.Character,
        characterId: setup.characterId,
        row: 0,
        col: 0,
      })
    );
    await actAs(setup.gm, () =>
      placeToken({
        campaignId: setup.campaignId,
        locationId: setup.hiddenLocationId,
        kind: TokenKind.Character,
        characterId: setup.secondCharacterId,
        row: 0,
        col: 0,
      })
    );

    const playerShared = await actAs(setup.player, () =>
      listTokens({
        campaignId: setup.campaignId,
        locationId: setup.sharedLocationId,
      })
    );
    expect(playerShared.map((token) => token.id)).toEqual([shared.id]);

    const playerHidden = await actAs(setup.player, () =>
      listTokens({
        campaignId: setup.campaignId,
        locationId: setup.hiddenLocationId,
      })
    );
    expect(playerHidden).toEqual([]);

    const outsiderShared = await actAs(setup.outsider, () =>
      listTokens({
        campaignId: setup.campaignId,
        locationId: setup.sharedLocationId,
      })
    );
    expect(outsiderShared).toEqual([]);
  });

  it("lets a campaign GM place, move and remove NPC tokens; a player and a non-member can do none of these", { timeout: 90000 }, async () => {
    const setup = await setUp();

    const placed = await actAs(setup.gm, () =>
      placeToken({
        campaignId: setup.campaignId,
        locationId: setup.sharedLocationId,
        kind: TokenKind.Npc,
        npcId: setup.sharedNpcId,
        row: 1,
        col: 2,
      })
    );
    expect(placed.npcId).toBe(setup.sharedNpcId);
    expect({ row: placed.row, col: placed.col }).toEqual({ row: 1, col: 2 });

    // An NPC stands on one location of a campaign at most once.
    await actAs(setup.gm, () =>
      expect(
        placeToken({
          campaignId: setup.campaignId,
          locationId: setup.sharedLocationId,
          kind: TokenKind.Npc,
          npcId: setup.sharedNpcId,
          row: 0,
          col: 0,
        })
      ).rejects.toBeTruthy()
    );

    // The same NPC may still stand on another location.
    const elsewhere = await actAs(setup.gm, () =>
      placeToken({
        campaignId: setup.campaignId,
        locationId: setup.hiddenLocationId,
        kind: TokenKind.Npc,
        npcId: setup.sharedNpcId,
        row: 0,
        col: 0,
      })
    );
    await actAs(setup.gm, () => removeToken({ tokenId: elsewhere.id }));

    for (const person of [setup.player, setup.outsider]) {
      await actAs(person, async () => {
        await expect(
          placeToken({
            campaignId: setup.campaignId,
            locationId: setup.sharedLocationId,
            kind: TokenKind.Npc,
            npcId: setup.hiddenNpcId,
            row: 0,
            col: 1,
          })
        ).rejects.toBeTruthy();
        await expect(removeToken({ tokenId: placed.id })).rejects.toBeTruthy();
        // Moving the GM's NPC token is refused too: the update matches no
        // writable row, so the move call fails.
        await expect(
          moveToken({ tokenId: placed.id, row: 5, col: 5 })
        ).rejects.toBeTruthy();
      });
    }

    // The GM's token survives every attempt on its original cell.
    const stillThere = await actAs(setup.gm, () =>
      listTokens({
        campaignId: setup.campaignId,
        locationId: setup.sharedLocationId,
      })
    );
    expect(stillThere.map((token) => token.id)).toEqual([placed.id]);
    expect({ row: stillThere[0].row, col: stillThere[0].col }).toEqual({
      row: 1,
      col: 2,
    });

    // The GM moves the NPC token to another cell of the same location.
    const movedToken = await actAs(setup.gm, () =>
      moveToken({ tokenId: placed.id, row: 3, col: 4 })
    );
    expect(movedToken.id).toBe(placed.id);
    expect({ row: movedToken.row, col: movedToken.col }).toEqual({
      row: 3,
      col: 4,
    });

    // The GM removes it for good.
    await actAs(setup.gm, () => removeToken({ tokenId: placed.id }));
    const afterRemoval = await actAs(setup.gm, () =>
      listTokens({
        campaignId: setup.campaignId,
        locationId: setup.sharedLocationId,
      })
    );
    expect(afterRemoval).toEqual([]);
  });

  it("shows a player an NPC token only when the location and the NPC are both shared with players", { timeout: 90000 }, async () => {
    const setup = await setUp();

    const sharedNpcToken = await actAs(setup.gm, () =>
      placeToken({
        campaignId: setup.campaignId,
        locationId: setup.sharedLocationId,
        kind: TokenKind.Npc,
        npcId: setup.sharedNpcId,
        row: 0,
        col: 0,
      })
    );
    const hiddenNpcToken = await actAs(setup.gm, () =>
      placeToken({
        campaignId: setup.campaignId,
        locationId: setup.sharedLocationId,
        kind: TokenKind.Npc,
        npcId: setup.hiddenNpcId,
        row: 0,
        col: 1,
      })
    );
    const hiddenLocationToken = await actAs(setup.gm, () =>
      placeToken({
        campaignId: setup.campaignId,
        locationId: setup.hiddenLocationId,
        kind: TokenKind.Npc,
        npcId: setup.sharedNpcId,
        row: 0,
        col: 0,
      })
    );

    // The GM reads every NPC token, hidden NPC and hidden location alike.
    const gmShared = await actAs(setup.gm, () =>
      listTokens({
        campaignId: setup.campaignId,
        locationId: setup.sharedLocationId,
      })
    );
    expect(gmShared.map((token) => token.id)).toEqual([
      sharedNpcToken.id,
      hiddenNpcToken.id,
    ]);

    // The player on the shared location sees the shared NPC's token and
    // never the hidden NPC's, though it stands on the same shared map.
    const playerShared = await actAs(setup.player, () =>
      listTokens({
        campaignId: setup.campaignId,
        locationId: setup.sharedLocationId,
      })
    );
    expect(playerShared.map((token) => token.id)).toEqual([sharedNpcToken.id]);

    // A shared NPC on a hidden location is hidden from players too.
    const playerHidden = await actAs(setup.player, () =>
      listTokens({
        campaignId: setup.campaignId,
        locationId: setup.hiddenLocationId,
      })
    );
    expect(playerHidden).toEqual([]);

    const gmHidden = await actAs(setup.gm, () =>
      listTokens({
        campaignId: setup.campaignId,
        locationId: setup.hiddenLocationId,
      })
    );
    expect(gmHidden.map((token) => token.id)).toEqual([
      hiddenLocationToken.id,
    ]);
  });
});
