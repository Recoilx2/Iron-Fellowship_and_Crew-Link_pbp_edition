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
import { advanceJourneyCounter } from "api-calls/world/tokens/advanceJourneyCounter";
import { assignPartyTokenHolder } from "api-calls/world/tokens/assignPartyTokenHolder";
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
 * Token rules end to end (tickets #335, #343, #353, #338, #339): tokens
 * belong to a campaign, so only that campaign's GMs place, move and
 * remove any of them; a player places and moves only their own
 * character's token, by its cell alone, on a location shared with
 * players, and removes none. The party token is the GM's alone until
 * it is handed to a player (#344): a campaign holds at most one, a GM
 * moves it by cell and by location, and while it has no holder a
 * player can place, move or delete none of it; the holder moves it by
 * cell alone and nobody but a GM changes its holder. A per-campaign
 * switch (#387) can stop players placing or moving any token — its
 * own or the held party token included — while GMs move either way,
 * and only GMs change the switch. Players read
 * tokens on locations shared with players, and an NPC token only when its NPC is shared with players
 * too, and a GM of another campaign linked to the same world gets
 * nothing. Fixtures are inserted with the service key; the code under
 * test acts as each person through the tokens API.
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
    const player2 = await createPerson(cfg, "token-player2");
    const outsider = await createPerson(cfg, "token-outsider");
    people.push(gm, otherGm, player, player2, outsider);

    const admin = adminClient(cfg);
    const worldId = crypto.randomUUID();
    const otherWorldId = crypto.randomUUID();
    const campaignId = crypto.randomUUID();
    const otherCampaignId = crypto.randomUUID();
    const sharedLocationId = crypto.randomUUID();
    const secondSharedLocationId = crypto.randomUUID();
    const hiddenLocationId = crypto.randomUUID();
    const foreignLocationId = crypto.randomUUID();
    const characterId = crypto.randomUUID();
    const secondCharacterId = crypto.randomUUID();
    const retiredCharacterId = crypto.randomUUID();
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
      campaign_id: campaignId,
      user_id: player2.userId,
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
      id: secondSharedLocationId,
      world_id: worldId,
      name: "Second shared location",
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
    // The player's retired character: still theirs in this campaign,
    // but not their active one, so the one-active rule allows it.
    await insert("characters", {
      id: retiredCharacterId,
      owner_id: player.userId,
      campaign_id: campaignId,
      name: "Token retired",
      is_active: false,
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
      player2,
      outsider,
      admin,
      worldId,
      campaignId,
      otherCampaignId,
      sharedLocationId,
      secondSharedLocationId,
      hiddenLocationId,
      foreignLocationId,
      characterId,
      secondCharacterId,
      retiredCharacterId,
      sharedNpcId,
      hiddenNpcId,
    };
  }

  it("lets a campaign GM place, move and remove character tokens; the owner player moves their own but cannot place or remove another's, and a non-member can do none of these", { timeout: 90000 }, async () => {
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

    // The character's owner is a player in this campaign (#338): they
    // cannot place the GM's character's token or remove their own
    // (GMs remove tokens), but moving their own token's cell succeeds.
    // It moves back to its placed cell so the checks below start there.
    await actAs(setup.player, async () => {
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
      const movedAway = await moveToken({ tokenId: placed.id, row: 5, col: 5 });
      expect({ row: movedAway.row, col: movedAway.col }).toEqual({
        row: 5,
        col: 5,
      });
      const movedBack = await moveToken({ tokenId: placed.id, row: 2, col: 3 });
      expect({ row: movedBack.row, col: movedBack.col }).toEqual({
        row: 2,
        col: 3,
      });
    });

    // A non-member can place, move or remove none of these.
    await actAs(setup.outsider, async () => {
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

  it("lets a player place and move their own character's token on a shared location, and no other token", { timeout: 90000 }, async () => {
    const setup = await setUp();

    // Before any of these tokens exist, the player cannot place the
    // GM's character's token, an NPC token or a party token.
    await actAs(setup.player, async () => {
      await expect(
        placeToken({
          campaignId: setup.campaignId,
          locationId: setup.sharedLocationId,
          kind: TokenKind.Character,
          characterId: setup.secondCharacterId,
          row: 0,
          col: 0,
        })
      ).rejects.toBeTruthy();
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
      await expect(
        placeToken({
          campaignId: setup.campaignId,
          locationId: setup.sharedLocationId,
          kind: TokenKind.Party,
          holderId: setup.player.userId,
          row: 0,
          col: 4,
        })
      ).rejects.toBeTruthy();
    });

    const gmCharacterToken = await actAs(setup.gm, () =>
      placeToken({
        campaignId: setup.campaignId,
        locationId: setup.sharedLocationId,
        kind: TokenKind.Character,
        characterId: setup.secondCharacterId,
        row: 0,
        col: 1,
      })
    );
    const npcToken = await actAs(setup.gm, () =>
      placeToken({
        campaignId: setup.campaignId,
        locationId: setup.sharedLocationId,
        kind: TokenKind.Npc,
        npcId: setup.sharedNpcId,
        row: 1,
        col: 2,
      })
    );
    const partyToken = await actAs(setup.gm, () =>
      placeToken({
        campaignId: setup.campaignId,
        locationId: setup.sharedLocationId,
        kind: TokenKind.Party,
        holderId: setup.player.userId,
        row: 0,
        col: 4,
      })
    );

    // The player places a token for their own character when it has
    // none in this campaign, then moves it to another cell.
    const ownToken = await actAs(setup.player, () =>
      placeToken({
        campaignId: setup.campaignId,
        locationId: setup.sharedLocationId,
        kind: TokenKind.Character,
        characterId: setup.characterId,
        row: 2,
        col: 3,
      })
    );
    expect(ownToken.characterId).toBe(setup.characterId);
    expect({ row: ownToken.row, col: ownToken.col }).toEqual({
      row: 2,
      col: 3,
    });

    const movedOwnToken = await actAs(setup.player, () =>
      moveToken({ tokenId: ownToken.id, row: 4, col: 5 })
    );
    expect(movedOwnToken.id).toBe(ownToken.id);
    expect({ row: movedOwnToken.row, col: movedOwnToken.col }).toEqual({
      row: 4,
      col: 5,
    });

    // The GM sees the player's token on its new cell.
    const gmSeen = await actAs(setup.gm, () =>
      listTokens({
        campaignId: setup.campaignId,
        locationId: setup.sharedLocationId,
      })
    );
    expect(gmSeen.map((token) => token.id)).toEqual([
      gmCharacterToken.id,
      npcToken.id,
      partyToken.id,
      ownToken.id,
    ]);
    const gmSeenOwn = gmSeen.find((token) => token.id === ownToken.id);
    expect(gmSeenOwn && { row: gmSeenOwn.row, col: gmSeenOwn.col }).toEqual({
      row: 4,
      col: 5,
    });

    // The player cannot move or delete the GM's character or NPC
    // tokens, and cannot delete their own token either. The party
    // token above names this player as its holder, so the holder
    // rule from #344 lets them move it by cell — but still not
    // delete it.
    await actAs(setup.player, async () => {
      for (const token of [gmCharacterToken, npcToken]) {
        await expect(
          moveToken({ tokenId: token.id, row: 6, col: 6 })
        ).rejects.toBeTruthy();
        await expect(removeToken({ tokenId: token.id })).rejects.toBeTruthy();
      }
      const holderMovedParty = await moveToken({
        tokenId: partyToken.id,
        row: 6,
        col: 6,
      });
      expect({ row: holderMovedParty.row, col: holderMovedParty.col }).toEqual(
        { row: 6, col: 6 }
      );
      await expect(removeToken({ tokenId: partyToken.id })).rejects.toBeTruthy();
      await expect(removeToken({ tokenId: ownToken.id })).rejects.toBeTruthy();
    });

    // Every token survives those attempts where it stood, except the
    // party token, which its holder moved to its new cell above.
    const afterAttempts = await actAs(setup.gm, () =>
      listTokens({
        campaignId: setup.campaignId,
        locationId: setup.sharedLocationId,
      })
    );
    expect(
      afterAttempts.map((token) => ({
        id: token.id,
        row: token.row,
        col: token.col,
      }))
    ).toEqual([
      { id: gmCharacterToken.id, row: 0, col: 1 },
      { id: npcToken.id, row: 1, col: 2 },
      { id: partyToken.id, row: 6, col: 6 },
      { id: ownToken.id, row: 4, col: 5 },
    ]);
  });

  it("refuses a player placing their own token on a location not shared with players", { timeout: 90000 }, async () => {
    const setup = await setUp();

    await actAs(setup.player, () =>
      expect(
        placeToken({
          campaignId: setup.campaignId,
          locationId: setup.hiddenLocationId,
          kind: TokenKind.Character,
          characterId: setup.characterId,
          row: 0,
          col: 0,
        })
      ).rejects.toBeTruthy()
    );

    // No token was placed there: the GM, who reads hidden locations,
    // sees none.
    const gmHidden = await actAs(setup.gm, () =>
      listTokens({
        campaignId: setup.campaignId,
        locationId: setup.hiddenLocationId,
      })
    );
    expect(gmHidden).toEqual([]);

    // Nor can the player move their own token once the GM has placed
    // it on a hidden location: the update policy requires sharing
    // too, so the move matches no writable row.
    const hiddenToken = await actAs(setup.gm, () =>
      placeToken({
        campaignId: setup.campaignId,
        locationId: setup.hiddenLocationId,
        kind: TokenKind.Character,
        characterId: setup.characterId,
        row: 0,
        col: 0,
      })
    );
    await actAs(setup.player, () =>
      expect(
        moveToken({ tokenId: hiddenToken.id, row: 1, col: 1 })
      ).rejects.toBeTruthy()
    );
    const gmHiddenAfter = await actAs(setup.gm, () =>
      listTokens({
        campaignId: setup.campaignId,
        locationId: setup.hiddenLocationId,
      })
    );
    expect(gmHiddenAfter.map((token) => token.id)).toEqual([hiddenToken.id]);
    expect({ row: gmHiddenAfter[0].row, col: gmHiddenAfter[0].col }).toEqual({
      row: 0,
      col: 0,
    });
  });

  it("refuses a player's update to their own token that changes its location, character or kind", { timeout: 90000 }, async () => {
    const setup = await setUp();

    const ownToken = await actAs(setup.player, () =>
      placeToken({
        campaignId: setup.campaignId,
        locationId: setup.sharedLocationId,
        kind: TokenKind.Character,
        characterId: setup.characterId,
        row: 2,
        col: 3,
      })
    );

    // Direct updates as the player: moving to another shared
    // location, onto their retired character (still theirs, in the
    // same campaign) or turning the token into an NPC token each
    // change more than the cell, so the database refuses them all.
    await actAs(setup.player, async () => {
      const client = getSupabaseClient();
      const toSecondLocation = await client
        .from("tokens")
        .update({ location_id: setup.secondSharedLocationId })
        .eq("id", ownToken.id)
        .select("*");
      expect(toSecondLocation.error).not.toBeNull();

      const toRetiredCharacter = await client
        .from("tokens")
        .update({ character_id: setup.retiredCharacterId })
        .eq("id", ownToken.id)
        .select("*");
      expect(toRetiredCharacter.error).not.toBeNull();

      const toNpcKind = await client
        .from("tokens")
        .update({
          kind: TokenKind.Npc,
          npc_id: setup.sharedNpcId,
          character_id: null,
        })
        .eq("id", ownToken.id)
        .select("*");
      expect(toNpcKind.error).not.toBeNull();

      // Changing only the cell is the one update a player may make.
      const cellOnly = await client
        .from("tokens")
        .update({ cell_row: 6, cell_col: 7 })
        .eq("id", ownToken.id)
        .select("*");
      expect(cellOnly.error).toBeNull();
      expect((cellOnly.data ?? []).map((row) => row.id)).toEqual([
        ownToken.id,
      ]);
    });

    // The token kept its location, character and kind through the
    // refused updates, and stands on its new cell.
    const gmSeen = await actAs(setup.gm, () =>
      listTokens({
        campaignId: setup.campaignId,
        locationId: setup.sharedLocationId,
      })
    );
    expect(gmSeen.map((token) => token.id)).toEqual([ownToken.id]);
    expect(gmSeen[0].locationId).toBe(setup.sharedLocationId);
    expect(gmSeen[0].characterId).toBe(setup.characterId);
    expect(gmSeen[0].kind).toBe(TokenKind.Character);
    expect({ row: gmSeen[0].row, col: gmSeen[0].col }).toEqual({
      row: 6,
      col: 7,
    });
    const gmSecondShared = await actAs(setup.gm, () =>
      listTokens({
        campaignId: setup.campaignId,
        locationId: setup.secondSharedLocationId,
      })
    );
    expect(gmSecondShared).toEqual([]);
  });

  it("lets a campaign GM place, move by cell and location, and remove the party token; a campaign holds at most one, and a player can do none of these", { timeout: 90000 }, async () => {
    const setup = await setUp();

    const placed = await actAs(setup.gm, () =>
      placeToken({
        campaignId: setup.campaignId,
        locationId: setup.sharedLocationId,
        kind: TokenKind.Party,
        row: 0,
        col: 0,
      })
    );
    expect(placed.kind).toBe(TokenKind.Party);
    expect(placed.characterId).toBeUndefined();
    expect(placed.npcId).toBeUndefined();
    expect(placed.locationId).toBe(setup.sharedLocationId);
    expect({ row: placed.row, col: placed.col }).toEqual({ row: 0, col: 0 });

    // One party token per campaign, wherever it stands: a second one,
    // even on another location of the campaign's world, is refused.
    await actAs(setup.gm, () =>
      expect(
        placeToken({
          campaignId: setup.campaignId,
          locationId: setup.secondSharedLocationId,
          kind: TokenKind.Party,
          row: 1,
          col: 1,
        })
      ).rejects.toBeTruthy()
    );

    // With no holder, a player can place, move (by cell or by
    // location) or delete none of it: handing it over is #344 below,
    // and this token has no holder yet.
    await actAs(setup.player, async () => {
      await expect(
        placeToken({
          campaignId: setup.campaignId,
          locationId: setup.sharedLocationId,
          kind: TokenKind.Party,
          row: 2,
          col: 2,
        })
      ).rejects.toBeTruthy();
      await expect(
        moveToken({ tokenId: placed.id, row: 6, col: 6 })
      ).rejects.toBeTruthy();
      await expect(
        moveToken({
          tokenId: placed.id,
          row: 6,
          col: 6,
          locationId: setup.secondSharedLocationId,
        })
      ).rejects.toBeTruthy();
      await expect(removeToken({ tokenId: placed.id })).rejects.toBeTruthy();
    });

    // The GM's token survives every attempt on its original cell, and
    // a non-member can place, move or remove none of it either.
    await actAs(setup.outsider, async () => {
      await expect(
        placeToken({
          campaignId: setup.campaignId,
          locationId: setup.sharedLocationId,
          kind: TokenKind.Party,
          row: 2,
          col: 2,
        })
      ).rejects.toBeTruthy();
      await expect(
        moveToken({ tokenId: placed.id, row: 6, col: 6 })
      ).rejects.toBeTruthy();
      await expect(removeToken({ tokenId: placed.id })).rejects.toBeTruthy();
    });
    const stillThere = await actAs(setup.gm, () =>
      listTokens({
        campaignId: setup.campaignId,
        locationId: setup.sharedLocationId,
      })
    );
    expect(stillThere.map((token) => token.id)).toEqual([placed.id]);
    expect({ row: stillThere[0].row, col: stillThere[0].col }).toEqual({
      row: 0,
      col: 0,
    });

    // The GM moves it to another cell of the same location.
    const movedCell = await actAs(setup.gm, () =>
      moveToken({ tokenId: placed.id, row: 1, col: 2 })
    );
    expect({ row: movedCell.row, col: movedCell.col }).toEqual({
      row: 1,
      col: 2,
    });
    expect(movedCell.locationId).toBe(setup.sharedLocationId);

    // The GM moves it to another location of the campaign's world by
    // changing its location; a location outside that world is refused.
    await actAs(setup.gm, () =>
      expect(
        moveToken({
          tokenId: placed.id,
          row: 0,
          col: 0,
          locationId: setup.foreignLocationId,
        })
      ).rejects.toBeTruthy()
    );
    const movedLocation = await actAs(setup.gm, () =>
      moveToken({
        tokenId: placed.id,
        row: 2,
        col: 2,
        locationId: setup.secondSharedLocationId,
      })
    );
    expect(movedLocation.id).toBe(placed.id);
    expect(movedLocation.locationId).toBe(setup.secondSharedLocationId);
    expect({ row: movedLocation.row, col: movedLocation.col }).toEqual({
      row: 2,
      col: 2,
    });

    // It has left the first location and stands on the second, where
    // a player who can see that map reads it.
    const gmFirst = await actAs(setup.gm, () =>
      listTokens({
        campaignId: setup.campaignId,
        locationId: setup.sharedLocationId,
      })
    );
    expect(gmFirst).toEqual([]);
    const playerSecond = await actAs(setup.player, () =>
      listTokens({
        campaignId: setup.campaignId,
        locationId: setup.secondSharedLocationId,
      })
    );
    expect(playerSecond.map((token) => token.id)).toEqual([placed.id]);
    expect(playerSecond[0].kind).toBe(TokenKind.Party);

    // The GM removes it for good.
    await actAs(setup.gm, () => removeToken({ tokenId: placed.id }));
    const afterRemoval = await actAs(setup.gm, () =>
      listTokens({
        campaignId: setup.campaignId,
        locationId: setup.secondSharedLocationId,
      })
    );
    expect(afterRemoval).toEqual([]);
  });

  it("lets a GM assign the party token to a player who moves it by cell only, hand it to another player, and take it back; a player never changes the holder or the location", { timeout: 90000 }, async () => {
    const setup = await setUp();

    const placed = await actAs(setup.gm, () =>
      placeToken({
        campaignId: setup.campaignId,
        locationId: setup.sharedLocationId,
        kind: TokenKind.Party,
        row: 0,
        col: 0,
      })
    );
    expect(placed.holderId).toBeUndefined();

    // Assigning a non-member is refused, and a player can neither
    // move the unheld token nor assign it to anyone.
    await actAs(setup.gm, () =>
      expect(
        assignPartyTokenHolder({
          tokenId: placed.id,
          holderId: setup.outsider.userId,
        })
      ).rejects.toBeTruthy()
    );
    await actAs(setup.player, async () => {
      await expect(moveToken({ tokenId: placed.id, row: 1, col: 1 })).rejects.toBeTruthy();
      await expect(
        assignPartyTokenHolder({
          tokenId: placed.id,
          holderId: setup.player.userId,
        })
      ).rejects.toBeTruthy();
    });

    // The GM assigns it to the first player; only they (besides GMs)
    // can move it now, and only by its cell.
    const assigned = await actAs(setup.gm, () =>
      assignPartyTokenHolder({
        tokenId: placed.id,
        holderId: setup.player.userId,
      })
    );
    expect(assigned.holderId).toBe(setup.player.userId);
    expect({ row: assigned.row, col: assigned.col }).toEqual({
      row: 0,
      col: 0,
    });

    await actAs(setup.player2, () =>
      expect(
        moveToken({ tokenId: placed.id, row: 5, col: 5 })
      ).rejects.toBeTruthy()
    );

    const holderMoved = await actAs(setup.player, () =>
      moveToken({ tokenId: placed.id, row: 1, col: 2 })
    );
    expect({ row: holderMoved.row, col: holderMoved.col }).toEqual({
      row: 1,
      col: 2,
    });
    expect(holderMoved.holderId).toBe(setup.player.userId);
    expect(holderMoved.locationId).toBe(setup.sharedLocationId);

    // The holder changes only its cell: not its location, not the
    // holder column (not even to themself out or null), by the API or
    // by a raw row update either.
    await actAs(setup.player, async () => {
      await expect(
        moveToken({
          tokenId: placed.id,
          row: 6,
          col: 6,
          locationId: setup.secondSharedLocationId,
        })
      ).rejects.toBeTruthy();
      await expect(
        assignPartyTokenHolder({
          tokenId: placed.id,
          holderId: setup.player2.userId,
        })
      ).rejects.toBeTruthy();
      await expect(
        assignPartyTokenHolder({ tokenId: placed.id })
      ).rejects.toBeTruthy();
      const client = getSupabaseClient();
      const changeHolder = await client
        .from("tokens")
        .update({ holder_id: setup.player2.userId })
        .eq("id", placed.id);
      expect(changeHolder.error).not.toBeNull();
      const changeLocation = await client
        .from("tokens")
        .update({ location_id: setup.secondSharedLocationId })
        .eq("id", placed.id);
      expect(changeLocation.error).not.toBeNull();
    });

    const stillHeld = await actAs(setup.gm, () =>
      listTokens({
        campaignId: setup.campaignId,
        locationId: setup.sharedLocationId,
      })
    );
    expect(stillHeld.map((token) => token.id)).toEqual([placed.id]);
    expect({ row: stillHeld[0].row, col: stillHeld[0].col }).toEqual({
      row: 1,
      col: 2,
    });
    expect(stillHeld[0].holderId).toBe(setup.player.userId);

    // The GM hands it to the second player: the first can no longer
    // move it, the new holder can, by cell alone.
    const handed = await actAs(setup.gm, () =>
      assignPartyTokenHolder({
        tokenId: placed.id,
        holderId: setup.player2.userId,
      })
    );
    expect(handed.holderId).toBe(setup.player2.userId);
    await actAs(setup.player, () =>
      expect(
        moveToken({ tokenId: placed.id, row: 7, col: 7 })
      ).rejects.toBeTruthy()
    );
    const secondHolderMoved = await actAs(setup.player2, () =>
      moveToken({ tokenId: placed.id, row: 2, col: 3 })
    );
    expect({ row: secondHolderMoved.row, col: secondHolderMoved.col }).toEqual({
      row: 2,
      col: 3,
    });

    // The GM takes it back: only GMs move it again.
    const takenBack = await actAs(setup.gm, () =>
      assignPartyTokenHolder({ tokenId: placed.id })
    );
    expect(takenBack.holderId).toBeUndefined();
    await actAs(setup.player2, () =>
      expect(
        moveToken({ tokenId: placed.id, row: 8, col: 8 })
      ).rejects.toBeTruthy()
    );
    const gmMoved = await actAs(setup.gm, () =>
      moveToken({ tokenId: placed.id, row: 3, col: 4 })
    );
    expect({ row: gmMoved.row, col: gmMoved.col }).toEqual({
      row: 3,
      col: 4,
    });

    // A holder who is no longer a campaign member counts as
    // unassigned: their moves stop at once, but the stale holder on
    // the row does not wedge the token — a GM move that leaves the
    // holder column untouched still goes through.
    await actAs(setup.gm, () =>
      assignPartyTokenHolder({
        tokenId: placed.id,
        holderId: setup.player.userId,
      })
    );
    const removed = await setup.admin
      .from("campaign_members")
      .delete()
      .eq("campaign_id", setup.campaignId)
      .eq("user_id", setup.player.userId);
    expect(removed.error).toBeNull();
    await actAs(setup.player, () =>
      expect(
        moveToken({ tokenId: placed.id, row: 9, col: 9 })
      ).rejects.toBeTruthy()
    );
    const gmMovedAfterRemoval = await actAs(setup.gm, () =>
      moveToken({ tokenId: placed.id, row: 9, col: 9 })
    );
    expect({
      row: gmMovedAfterRemoval.row,
      col: gmMovedAfterRemoval.col,
    }).toEqual({ row: 9, col: 9 });
  });

  it("stops a player placing or moving their own or the held party token while the GM switch is off, lets GMs move either way, and refuses a player changing the switch", { timeout: 90000 }, async () => {
    const setup = await setUp();

    const ownToken = await actAs(setup.gm, () =>
      placeToken({
        campaignId: setup.campaignId,
        locationId: setup.sharedLocationId,
        kind: TokenKind.Character,
        characterId: setup.characterId,
        row: 0,
        col: 0,
      })
    );
    const partyToken = await actAs(setup.gm, () =>
      placeToken({
        campaignId: setup.campaignId,
        locationId: setup.sharedLocationId,
        kind: TokenKind.Party,
        holderId: setup.player.userId,
        row: 0,
        col: 2,
      })
    );

    const setSwitch = async (enabled: boolean) => {
      const { error } = await getSupabaseClient()
        .from("campaigns")
        .update({ players_move_tokens: enabled })
        .eq("id", setup.campaignId)
        .select("id, players_move_tokens")
        .single();
      expect(error).toBeNull();
    };
    const storedSwitch = async () => {
      const { data, error } = await setup.admin
        .from("campaigns")
        .select("players_move_tokens")
        .eq("id", setup.campaignId)
        .single();
      expect(error).toBeNull();
      return data?.players_move_tokens;
    };

    // On by default: the player moves their own token and the party
    // token they hold, and cannot turn the switch off either.
    expect(await storedSwitch()).toBe(true);
    await actAs(setup.player, async () => {
      const flip = await getSupabaseClient()
        .from("campaigns")
        .update({ players_move_tokens: false })
        .eq("id", setup.campaignId);
      expect(flip.error).not.toBeNull();
    });
    expect(await storedSwitch()).toBe(true);
    await actAs(setup.player, async () => {
      const own = await moveToken({ tokenId: ownToken.id, row: 1, col: 1 });
      expect({ row: own.row, col: own.col }).toEqual({ row: 1, col: 1 });
      const party = await moveToken({ tokenId: partyToken.id, row: 1, col: 2 });
      expect({ row: party.row, col: party.col }).toEqual({ row: 1, col: 2 });
    });

    // The GM turns the switch off.
    await actAs(setup.gm, () => setSwitch(false));
    expect(await storedSwitch()).toBe(false);

    // While it is off, the player cannot place their retired
    // character's token, move their own token, or move the party
    // token they hold.
    await actAs(setup.player, async () => {
      await expect(
        placeToken({
          campaignId: setup.campaignId,
          locationId: setup.sharedLocationId,
          kind: TokenKind.Character,
          characterId: setup.retiredCharacterId,
          row: 2,
          col: 0,
        })
      ).rejects.toBeTruthy();
      await expect(
        moveToken({ tokenId: ownToken.id, row: 3, col: 3 })
      ).rejects.toBeTruthy();
      await expect(
        moveToken({ tokenId: partyToken.id, row: 3, col: 4 })
      ).rejects.toBeTruthy();

      // And a player cannot turn the switch back on.
      const flip = await getSupabaseClient()
        .from("campaigns")
        .update({ players_move_tokens: true })
        .eq("id", setup.campaignId);
      expect(flip.error).not.toBeNull();
    });
    expect(await storedSwitch()).toBe(false);

    // GMs move any token either way, switch off included, and the
    // player's refused moves left both tokens where the GM then puts
    // them.
    await actAs(setup.gm, async () => {
      const own = await moveToken({ tokenId: ownToken.id, row: 4, col: 4 });
      expect({ row: own.row, col: own.col }).toEqual({ row: 4, col: 4 });
      const party = await moveToken({ tokenId: partyToken.id, row: 4, col: 5 });
      expect({ row: party.row, col: party.col }).toEqual({ row: 4, col: 5 });
    });

    // Switch on again: the same player moves work.
    await actAs(setup.gm, () => setSwitch(true));
    expect(await storedSwitch()).toBe(true);
    await actAs(setup.player, async () => {
      const own = await moveToken({ tokenId: ownToken.id, row: 5, col: 5 });
      expect({ row: own.row, col: own.col }).toEqual({ row: 5, col: 5 });
      const party = await moveToken({ tokenId: partyToken.id, row: 5, col: 6 });
      expect({ row: party.row, col: party.col }).toEqual({ row: 5, col: 6 });
      const placedRetired = await placeToken({
        campaignId: setup.campaignId,
        locationId: setup.sharedLocationId,
        kind: TokenKind.Character,
        characterId: setup.retiredCharacterId,
        row: 2,
        col: 0,
      });
      expect({
        row: placedRetired.row,
        col: placedRetired.col,
      }).toEqual({ row: 2, col: 0 });
    });
  });

  it("advances a campaign's journey counter for the party holder and a GM, refuses anyone else, signals and resets at N, and keeps two campaigns on one world separate", { timeout: 90000 }, async () => {
    const setup = await setUp();

    const partyToken = await actAs(setup.gm, () =>
      placeToken({
        campaignId: setup.campaignId,
        locationId: setup.sharedLocationId,
        kind: TokenKind.Party,
        holderId: setup.player.userId,
        row: 0,
        col: 0,
      })
    );
    expect(partyToken.holderId).toBe(setup.player.userId);

    const storedCounter = async (campaignId: string) => {
      const { data, error } = await setup.admin
        .from("campaigns")
        .select("journey_counter")
        .eq("id", campaignId)
        .single();
      expect(error).toBeNull();
      return data?.journey_counter;
    };
    expect(await storedCounter(setup.campaignId)).toBe(0);
    expect(await storedCounter(setup.otherCampaignId)).toBe(0);

    // The holder advances the counter by one hex; no signal yet.
    await actAs(setup.player, async () => {
      await expect(
        advanceJourneyCounter({
          campaignId: setup.campaignId,
          steps: 1,
          hexes: 3,
        })
      ).resolves.toBeNull();
    });
    expect(await storedCounter(setup.campaignId)).toBe(1);

    // A GM of the campaign advances it too.
    await actAs(setup.gm, async () => {
      await expect(
        advanceJourneyCounter({
          campaignId: setup.campaignId,
          steps: 1,
          hexes: 3,
        })
      ).resolves.toBeNull();
    });
    expect(await storedCounter(setup.campaignId)).toBe(2);

    // A player who does not hold the party token, a non-member, and
    // a GM of another campaign on the same world cannot advance it,
    // and the holder cannot write the counter directly either: only
    // the database function writes it.
    await actAs(setup.player2, () =>
      expect(
        advanceJourneyCounter({
          campaignId: setup.campaignId,
          steps: 1,
          hexes: 3,
        })
      ).rejects.toBeTruthy()
    );
    await actAs(setup.outsider, () =>
      expect(
        advanceJourneyCounter({
          campaignId: setup.campaignId,
          steps: 1,
          hexes: 3,
        })
      ).rejects.toBeTruthy()
    );
    await actAs(setup.otherGm, () =>
      expect(
        advanceJourneyCounter({
          campaignId: setup.campaignId,
          steps: 1,
          hexes: 3,
        })
      ).rejects.toBeTruthy()
    );
    await actAs(setup.player, async () => {
      const direct = await getSupabaseClient()
        .from("campaigns")
        .update({ journey_counter: 0 })
        .eq("id", setup.campaignId)
        .select("id, journey_counter");
      expect(direct.error).not.toBeNull();
    });
    expect(await storedCounter(setup.campaignId)).toBe(2);

    // The other campaign on the same world counts separately: its GM
    // advances its own counter, this campaign's stays put.
    await actAs(setup.otherGm, async () => {
      await expect(
        advanceJourneyCounter({
          campaignId: setup.otherCampaignId,
          steps: 1,
          hexes: 3,
        })
      ).resolves.toBeNull();
    });
    expect(await storedCounter(setup.otherCampaignId)).toBe(1);
    expect(await storedCounter(setup.campaignId)).toBe(2);

    // The holder's next hex reaches N: the function signals
    // "prompt now" and leaves the counter at 0, in one step.
    await actAs(setup.player, async () => {
      await expect(
        advanceJourneyCounter({
          campaignId: setup.campaignId,
          steps: 1,
          hexes: 3,
        })
      ).resolves.toBe("prompt now");
    });
    expect(await storedCounter(setup.campaignId)).toBe(0);
    expect(await storedCounter(setup.otherCampaignId)).toBe(1);

    // From zero, a move of N steps signals again straight away.
    await actAs(setup.gm, async () => {
      await expect(
        advanceJourneyCounter({
          campaignId: setup.campaignId,
          steps: 3,
          hexes: 3,
        })
      ).resolves.toBe("prompt now");
    });
    expect(await storedCounter(setup.campaignId)).toBe(0);
  });

  it("refuses the party token holder's journey advance while the GM switch stops players moving tokens, lets a GM advance either way, and lets the holder advance once the switch is back on", { timeout: 90000 }, async () => {
    const setup = await setUp();

    const partyToken = await actAs(setup.gm, () =>
      placeToken({
        campaignId: setup.campaignId,
        locationId: setup.sharedLocationId,
        kind: TokenKind.Party,
        holderId: setup.player.userId,
        row: 0,
        col: 0,
      })
    );
    expect(partyToken.holderId).toBe(setup.player.userId);

    const storedCounter = async () => {
      const { data, error } = await setup.admin
        .from("campaigns")
        .select("journey_counter")
        .eq("id", setup.campaignId)
        .single();
      expect(error).toBeNull();
      return data?.journey_counter;
    };
    const setSwitch = async (enabled: boolean) => {
      const { error } = await getSupabaseClient()
        .from("campaigns")
        .update({ players_move_tokens: enabled })
        .eq("id", setup.campaignId)
        .select("id, players_move_tokens")
        .single();
      expect(error).toBeNull();
    };
    expect(await storedCounter()).toBe(0);

    // The GM turns the switch off: the holder's advance is refused
    // with 42501 and the counter does not move, though a GM still
    // advances it while the switch is off.
    await actAs(setup.gm, () => setSwitch(false));
    await actAs(setup.player, async () => {
      await expect(
        advanceJourneyCounter({
          campaignId: setup.campaignId,
          steps: 1,
          hexes: 3,
        })
      ).rejects.toMatchObject({ code: "42501" });
    });
    expect(await storedCounter()).toBe(0);

    await actAs(setup.gm, async () => {
      await expect(
        advanceJourneyCounter({
          campaignId: setup.campaignId,
          steps: 1,
          hexes: 3,
        })
      ).resolves.toBeNull();
    });
    expect(await storedCounter()).toBe(1);

    // Switch on again: the holder advances the counter once more.
    await actAs(setup.gm, () => setSwitch(true));
    await actAs(setup.player, async () => {
      await expect(
        advanceJourneyCounter({
          campaignId: setup.campaignId,
          steps: 1,
          hexes: 3,
        })
      ).resolves.toBeNull();
    });
    expect(await storedCounter()).toBe(2);
  });
});
