import { afterEach, describe, expect, it } from "vitest";

import { getSupabaseClient } from "config/supabase.config";
import { createCampaign } from "api-calls/campaign/createCampaign";
import { joinCampaign } from "api-calls/campaign/joinCampaign";
import { CampaignType } from "api-calls/campaign/_campaign.type";
import { CHAT_CHANNELS_TABLE } from "api-calls/chat/_getRef";
import { CHAT_POSTS_TABLE, type PostRow } from "api-calls/chat/_postRef";
import { createPost } from "api-calls/chat/createPost";
import { ROLL_TYPE, type Roll } from "types/DieRolls.type";
import {
  createPerson,
  deletePerson,
  liveStackConfig,
  type LivePerson,
  type LiveStackConfig,
} from "api-calls/testing/liveHarness";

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

/** The roll a GM-only world table produces (#806), stamped GM-only. */
function gmOnlyTableRoll(uid: string): Roll {
  return {
    type: ROLL_TYPE.ORACLE_TABLE,
    rollLabel: "Harbour rumours",
    roll: 2,
    result: "A whisper from the docks",
    oracleId: "world-table-harbour-rumours",
    timestamp: new Date(),
    characterId: null,
    uid,
    gmsOnly: true,
  };
}

describe.skipIf(!config)("a GM-only table roll post (#806)", () => {
  const cfg = config as LiveStackConfig;
  let people: LivePerson[] = [];

  afterEach(async () => {
    await signOut().catch(() => {});
    await Promise.all(
      people.map((person) => deletePerson(cfg, person.userId).catch(() => {}))
    );
    people = [];
  });

  it("posts with gms_only set as the GM, readable by the GM and never by a player", { timeout: 90000 }, async () => {
    const gm = await createPerson(cfg, "gm");
    const player = await createPerson(cfg, "player");
    people.push(gm, player);

    await signInAs(gm);
    const campaignId = await createCampaign({
      uid: gm.userId,
      campaignName: "Quiet harbour",
      campaignType: CampaignType.Coop,
    });
    await signOut();
    await signInAs(player);
    await joinCampaign({ campaignId });
    await signOut();

    const { data: channel, error: channelError } = await gm.client
      .from(CHAT_CHANNELS_TABLE)
      .select("id")
      .eq("campaign_id", campaignId)
      .eq("kind", "IC")
      .eq("is_starting", true)
      .single();
    expect(channelError).toBeNull();
    const icChannelId = (channel as { id: string }).id;

    // The GM posts the GM-only table's roll with gms_only set.
    await signInAs(gm);
    const postId = await createPost({
      channelId: icChannelId,
      text: "The harbour stays quiet.",
      roll: gmOnlyTableRoll(gm.userId),
      gmsOnly: true,
    });

    // The GM's token reads the post back with the flag set.
    const { data: gmData, error: gmError } = await gm.client
      .from(CHAT_POSTS_TABLE)
      .select("*")
      .eq("id", postId)
      .single();
    expect(gmError).toBeNull();
    const row = gmData as unknown as PostRow;
    expect(row.gms_only).toBe(true);
    expect(row.roll).toMatchObject({
      type: ROLL_TYPE.ORACLE_TABLE,
      rollLabel: "Harbour rumours",
      gmsOnly: true,
    });

    // A player's token reads nothing from the channel.
    const { data: playerData, error: playerError } = await player.client
      .from(CHAT_POSTS_TABLE)
      .select("*")
      .eq("channel_id", icChannelId);
    expect(playerError).toBeNull();
    expect(playerData ?? []).toEqual([]);
  });
});
