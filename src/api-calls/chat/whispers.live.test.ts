import { afterEach, describe, expect, it } from "vitest";

import { getSupabaseClient } from "config/supabase.config";
import { createCampaign } from "api-calls/campaign/createCampaign";
import { joinCampaign } from "api-calls/campaign/joinCampaign";
import { CampaignType } from "api-calls/campaign/_campaign.type";
import { CHAT_CHANNELS_TABLE } from "api-calls/chat/_getRef";
import { CHAT_POSTS_TABLE } from "api-calls/chat/_postRef";
import { searchCampaignPosts } from "api-calls/chat/searchCampaignPosts";
import {
  CHAT_IMAGES_BUCKET,
  uploadChatImage,
} from "api-calls/chat/chatImages";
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

function png(name = "lantern.png"): File {
  return new File([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], name, {
    type: "image/png",
  });
}

interface WhisperRow {
  id: string;
  text: string;
  whisper_recipient_ids: string[];
}

describe.skipIf(!config)("chat whispers end to end", () => {
  const cfg = config as LiveStackConfig;
  let people: LivePerson[] = [];

  afterEach(async () => {
    await signOut().catch(() => {});
    await Promise.all(
      people.map((person) => deletePerson(cfg, person.userId).catch(() => {}))
    );
    people = [];
  });

  async function setUp(): Promise<{
    gm: LivePerson;
    author: LivePerson;
    recipient: LivePerson;
    bystander: LivePerson;
    outsider: LivePerson;
    campaignId: string;
    icChannelId: string;
  }> {
    const gm = await createPerson(cfg, "gm");
    const author = await createPerson(cfg, "player");
    const recipient = await createPerson(cfg, "other");
    const bystander = await createPerson(cfg, "bystander");
    const outsider = await createPerson(cfg, "outsider");
    people.push(gm, author, recipient, bystander, outsider);

    await signInAs(gm);
    const campaignId = await createCampaign({
      uid: gm.userId,
      campaignName: "Whispering quest",
      campaignType: CampaignType.Coop,
    });
    await signOut();
    for (const member of [author, recipient, bystander]) {
      await signInAs(member);
      await joinCampaign({ campaignId });
      await signOut();
    }

    const { data, error } = await gm.client
      .from(CHAT_CHANNELS_TABLE)
      .select("id")
      .eq("campaign_id", campaignId)
      .eq("kind", "IC")
      .eq("is_starting", true)
      .single();
    expect(error).toBeNull();
    return {
      gm,
      author,
      recipient,
      bystander,
      outsider,
      campaignId,
      icChannelId: (data as { id: string }).id,
    };
  }

  /**
   * Inserts a post through the person's own client, so the insert rule is
   * the only gate. Returns the would-be id beside any refusal instead of
   * throwing, so refused posts can be asserted on directly.
   */
  async function insertPostAs(
    person: LivePerson,
    channelId: string,
    text: string,
    extra: Record<string, unknown> = {}
  ): Promise<{ id: string; error: { message: string } | null }> {
    const id = typeof extra.id === "string" ? extra.id : crypto.randomUUID();
    const { error } = await person.client.from(CHAT_POSTS_TABLE).insert({
      id,
      channel_id: channelId,
      author_id: person.userId,
      text,
      ...extra,
    });
    return { id, error };
  }

  async function postWhisperAs(
    person: LivePerson,
    channelId: string,
    text: string,
    recipientIds: string[],
    extra: Record<string, unknown> = {}
  ): Promise<{ id: string; error: { message: string } | null }> {
    return insertPostAs(person, channelId, text, {
      ...extra,
      whisper_recipient_ids: recipientIds,
    });
  }

  async function readPostsAs(
    person: LivePerson,
    channelId: string
  ): Promise<WhisperRow[]> {
    const { data, error } = await person.client
      .from(CHAT_POSTS_TABLE)
      .select("*")
      .eq("channel_id", channelId)
      .order("created_at", { ascending: true });
    expect(error).toBeNull();
    return (data ?? []) as unknown as WhisperRow[];
  }

  async function searchTextsAs(
    person: LivePerson,
    campaignId: string,
    query: string
  ): Promise<string[]> {
    await signInAs(person);
    const result = await searchCampaignPosts({ campaignId, query });
    await signOut();
    return result.posts.map((post) => post.text);
  }

  it(
    "a whisper is readable by its author, recipients and GMs, and by nobody else, in the feed and in search",
    { timeout: 180000 },
    async () => {
      const { gm, author, recipient, bystander, outsider, campaignId, icChannelId } =
        await setUp();
      const word = `whisperneedle${Date.now().toString(36)}`;
      const whisperText = `Secret for you: ${word}`;

      const whisper = await postWhisperAs(author, icChannelId, whisperText, [
        recipient.userId,
      ]);
      expect(whisper.error).toBeNull();
      const ordinary = await insertPostAs(
        author,
        icChannelId,
        `Out loud: ${word}`
      );
      expect(ordinary.error).toBeNull();

      // The stored row carries the recipient list the rules read.
      const authorRows = await readPostsAs(author, icChannelId);
      expect(
        authorRows.find((row) => row.id === whisper.id)?.whisper_recipient_ids
      ).toEqual([recipient.userId]);
      expect(
        authorRows.find((row) => row.id === ordinary.id)
          ?.whisper_recipient_ids
      ).toEqual([]);

      const seenBy = async (person: LivePerson) =>
        (await readPostsAs(person, icChannelId)).map((row) => row.id);
      expect(await seenBy(author)).toContain(whisper.id);
      expect(await seenBy(recipient)).toContain(whisper.id);
      expect(await seenBy(gm)).toContain(whisper.id);
      // A fellow player in the same channel sees the ordinary post and
      // nothing of the whisper -- not even its id.
      const bystanderIds = await seenBy(bystander);
      expect(bystanderIds).toContain(ordinary.id);
      expect(bystanderIds).not.toContain(whisper.id);
      expect(await seenBy(outsider)).toEqual([]);

      // Search runs with the caller's rights, so it finds the whisper
      // only for those who may read it.
      expect(await searchTextsAs(author, campaignId, word)).toContain(
        whisperText
      );
      expect(await searchTextsAs(recipient, campaignId, word)).toContain(
        whisperText
      );
      expect(await searchTextsAs(gm, campaignId, word)).toContain(whisperText);
      const bystanderTexts = await searchTextsAs(bystander, campaignId, word);
      expect(bystanderTexts).not.toContain(whisperText);
      expect(bystanderTexts).toContain(`Out loud: ${word}`);
      expect(await searchTextsAs(outsider, campaignId, word)).toEqual([]);
    }
  );

  it(
    "refuses a whisper to someone who cannot read the channel and any later change of recipients",
    { timeout: 180000 },
    async () => {
      const { gm, author, recipient, bystander, outsider, campaignId, icChannelId } =
        await setUp();

      // A whisper to a person outside the campaign is refused outright.
      const toOutsider = await postWhisperAs(
        author,
        icChannelId,
        "For nobody's ears.",
        [outsider.userId]
      );
      expect(toOutsider.error).not.toBeNull();
      expect(
        (await readPostsAs(author, icChannelId)).map((row) => row.id)
      ).not.toContain(toOutsider.id);

      // A whisper in a private channel to a campaign member who is not
      // in that channel is refused too: recipients must read the channel.
      const { data: privateData, error: privateError } = await gm.client.rpc(
        "create_private_channel",
        {
          cid: campaignId,
          cname: "Hidden side",
          ckind: "IC",
          member_ids: [author.userId],
        }
      );
      expect(privateError).toBeNull();
      const privateChannelId = (
        Array.isArray(privateData) ? privateData[0] : privateData
      ) as string;
      expect(privateChannelId).toBeTruthy();

      const toBystander = await postWhisperAs(
        author,
        privateChannelId,
        "Not for the whole table.",
        [bystander.userId]
      );
      expect(toBystander.error).not.toBeNull();

      // The GM of a private channel can be whispered to: they read it.
      const toGm = await postWhisperAs(
        author,
        privateChannelId,
        "A word with the GM.",
        [gm.userId]
      );
      expect(toGm.error).toBeNull();

      // A posted whisper's recipients are pinned: neither a bare
      // recipient change nor one smuggled beside a text edit lands.
      const whisper = await postWhisperAs(
        author,
        icChannelId,
        "Between us only.",
        [recipient.userId]
      );
      expect(whisper.error).toBeNull();

      const bareChange = await author.client
        .from(CHAT_POSTS_TABLE)
        .update({ whisper_recipient_ids: [bystander.userId] })
        .eq("id", whisper.id)
        .select("id");
      expect(bareChange.error).not.toBeNull();

      const smuggled = await author.client
        .from(CHAT_POSTS_TABLE)
        .update({
          text: "Edited, with new ears.",
          whisper_recipient_ids: [bystander.userId],
        })
        .eq("id", whisper.id)
        .select("id");
      expect(smuggled.error).not.toBeNull();

      const reread = await readPostsAs(author, icChannelId);
      expect(reread.find((row) => row.id === whisper.id)).toMatchObject({
        text: "Between us only.",
        whisper_recipient_ids: [recipient.userId],
      });
      expect(
        (await readPostsAs(bystander, icChannelId)).map((row) => row.id)
      ).not.toContain(whisper.id);

      // Editing the words alone still works and keeps the same ears.
      const textEdit = await author.client
        .from(CHAT_POSTS_TABLE)
        .update({ text: "Between us, still." })
        .eq("id", whisper.id)
        .select("id");
      expect(textEdit.error).toBeNull();
      expect(
        (await readPostsAs(recipient, icChannelId)).find(
          (row) => row.id === whisper.id
        )
      ).toMatchObject({
        text: "Between us, still.",
        whisper_recipient_ids: [recipient.userId],
      });
    }
  );

  it(
    "keeps a whisper's stored image from another player while a recipient reads it",
    { timeout: 180000 },
    async () => {
      const { gm, author, recipient, bystander, campaignId, icChannelId } =
        await setUp();

      // The upload lands under the pending post id before the post exists.
      await signInAs(author);
      const postId = crypto.randomUUID();
      const path = await uploadChatImage(campaignId, postId, png());
      await signOut();

      const whisper = await insertPostAs(
        author,
        icChannelId,
        "Look at this, quietly.",
        {
          id: postId,
          image_paths: [path],
          whisper_recipient_ids: [recipient.userId],
        }
      );
      expect(whisper.error).toBeNull();
      expect(whisper.id).toBe(postId);

      // Another player in the channel reads neither the post row nor
      // the stored bytes.
      expect(
        (await readPostsAs(bystander, icChannelId)).map((row) => row.id)
      ).not.toContain(postId);
      const { error: bystanderError } = await bystander.client.storage
        .from(CHAT_IMAGES_BUCKET)
        .download(path);
      expect(bystanderError).not.toBeNull();

      // A recipient -- and the GM, and the author -- read the bytes back.
      const { data: recipientBytes, error: recipientError } =
        await recipient.client.storage.from(CHAT_IMAGES_BUCKET).download(path);
      expect(recipientError).toBeNull();
      expect(recipientBytes).not.toBeNull();

      const { error: gmError } = await gm.client.storage
        .from(CHAT_IMAGES_BUCKET)
        .download(path);
      expect(gmError).toBeNull();

      const { error: authorError } = await author.client.storage
        .from(CHAT_IMAGES_BUCKET)
        .download(path);
      expect(authorError).toBeNull();
    }
  );
});
