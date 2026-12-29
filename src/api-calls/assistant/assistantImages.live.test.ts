import { afterEach, describe, expect, it } from "vitest";

import { getSupabaseClient } from "config/supabase.config";
import { createCampaign } from "api-calls/campaign/createCampaign";
import { joinCampaign } from "api-calls/campaign/joinCampaign";
import { updateCampaignGM } from "api-calls/campaign/updateCampaignGM";
import { CampaignType } from "api-calls/campaign/_campaign.type";
import {
  ASSISTANT_IMAGES_BUCKET,
  assistantImageFilePath,
  getAssistantImageUrl,
  removeAssistantImage,
  uploadAssistantImage,
  validateAssistantImageFile,
} from "api-calls/assistant/assistantImages";
import { ASSISTANT_MESSAGES_TABLE } from "api-calls/assistant/_getRef";
import { createConversation } from "api-calls/assistant/createConversation";
import { MAX_CHAT_IMAGE_BYTES } from "api-calls/chat/chatImageLimits";
import {
  adminClient,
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

function png(name = "map.png"): File {
  return new File([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], name, {
    type: "image/png",
  });
}

/**
 * Seam under test: the assistant images bucket's own access rules (spec
 * #251, ticket #413), as the people involved observe them. The GM who
 * uploads reads the image back and it rides on their message; a player of
 * the same campaign, and a co-GM of it, read nothing; the bucket keeps the
 * chat image types and cap.
 */
describe.skipIf(!config)("gm assistant images end to end", () => {
  const cfg = config as LiveStackConfig;
  let people: LivePerson[] = [];

  afterEach(async () => {
    await signOut().catch(() => {});
    await Promise.all(
      people.map((person) => deletePerson(cfg, person.userId).catch(() => {}))
    );
    people = [];
  });

  async function setUpCampaign(): Promise<{
    gm: LivePerson;
    coGm: LivePerson;
    player: LivePerson;
    campaignId: string;
  }> {
    const gm = await createPerson(cfg, "gm");
    const coGm = await createPerson(cfg, "cogm");
    const player = await createPerson(cfg, "player");
    people.push(gm, coGm, player);
    await signInAs(gm);
    const campaignId = await createCampaign({
      uid: gm.userId,
      campaignName: "Illustrated quest",
      campaignType: CampaignType.Coop,
    });
    await signOut();
    await signInAs(coGm);
    await joinCampaign({ campaignId });
    await signOut();
    await signInAs(gm);
    await updateCampaignGM({ campaignId, gmId: coGm.userId });
    await signOut();
    await signInAs(player);
    await joinCampaign({ campaignId });
    await signOut();
    return { gm, coGm, player, campaignId };
  }

  async function openConversationAs(
    person: LivePerson,
    campaignId: string
  ): Promise<string> {
    await signInAs(person);
    return createConversation({ campaignId, title: "Map talk" });
  }

  it("gives the uploading GM their image back, on an image-only message", { timeout: 120000 }, async () => {
    const { gm, campaignId } = await setUpCampaign();
    const conversationId = await openConversationAs(gm, campaignId);

    const path = await uploadAssistantImage(gm.userId, conversationId, png());
    expect(path).toBe(
      assistantImageFilePath(gm.userId, conversationId, "map.png")
    );

    // The GM loads the bytes with their own token.
    const { data: bytes, error: downloadError } = await gm.client.storage
      .from(ASSISTANT_IMAGES_BUCKET)
      .download(path);
    expect(downloadError).toBeNull();
    expect(bytes).not.toBeNull();
    await expect(getAssistantImageUrl(path)).resolves.toMatch(/^blob:/);

    // A message may be images only: the relaxed text rule accepts it, and
    // the attachments ride on the row.
    const messageId = crypto.randomUUID();
    const { error: insertError } = await gm.client
      .from(ASSISTANT_MESSAGES_TABLE)
      .insert({
        id: messageId,
        conversation_id: conversationId,
        role: "user",
        content: "",
        image_paths: [path],
      });
    expect(insertError).toBeNull();
    const { data: rows, error: readError } = await gm.client
      .from(ASSISTANT_MESSAGES_TABLE)
      .select("content,image_paths")
      .eq("conversation_id", conversationId);
    expect(readError).toBeNull();
    expect(
      (rows as Array<{ content: string; image_paths: string[] }>)[0]
    ).toMatchObject({ content: "", image_paths: [path] });

    // A message with neither text nor images is still refused.
    const { error: emptyError } = await gm.client
      .from(ASSISTANT_MESSAGES_TABLE)
      .insert({
        id: crypto.randomUUID(),
        conversation_id: conversationId,
        role: "user",
        content: "   ",
      });
    expect(emptyError).not.toBeNull();

    // Removing the attachment discards the upload.
    await removeAssistantImage(path);
    const reread = await gm.client.storage
      .from(ASSISTANT_IMAGES_BUCKET)
      .download(path);
    expect(reread.error).not.toBeNull();
  });

  it("keeps the GM's images from the campaign's players and co-GMs", { timeout: 120000 }, async () => {
    const { gm, coGm, player, campaignId } = await setUpCampaign();
    const conversationId = await openConversationAs(gm, campaignId);
    const path = await uploadAssistantImage(gm.userId, conversationId, png());

    for (const stranger of [player, coGm]) {
      const { error: downloadError } = await stranger.client.storage
        .from(ASSISTANT_IMAGES_BUCKET)
        .download(path);
      expect(downloadError).not.toBeNull();

      await signOut();
      await signInAs(stranger);
      await expect(getAssistantImageUrl(path)).rejects.toBeTruthy();
      await signOut();

      // Nor may they upload into the GM's conversation folder.
      await signInAs(stranger);
      const { error: uploadError } = await stranger.client.storage
        .from(ASSISTANT_IMAGES_BUCKET)
        .upload(
          assistantImageFilePath(gm.userId, conversationId, "sneaky.png"),
          png("sneaky.png")
        );
      expect(uploadError).not.toBeNull();
      await signOut();
    }
  });

  it("refuses a conversation the caller does not own and a file that is no image", { timeout: 120000 }, async () => {
    const { gm, coGm, campaignId } = await setUpCampaign();
    const conversationId = await openConversationAs(gm, campaignId);

    // The co-GM's own folder is not enough: the second path segment names
    // the GM's conversation, and owning that is what the rule checks.
    const { error: hijackError } = await coGm.client.storage
      .from(ASSISTANT_IMAGES_BUCKET)
      .upload(
        assistantImageFilePath(coGm.userId, conversationId, "sneaky.png"),
        png("sneaky.png")
      );
    expect(hijackError).not.toBeNull();

    // A file that is no image never lands: the bucket pins the types.
    await signInAs(gm);
    const pdf = new File(["not an image"], "handout.pdf", {
      type: "application/pdf",
    });
    const { error: pdfError } = await gm.client.storage
      .from(ASSISTANT_IMAGES_BUCKET)
      .upload(
        assistantImageFilePath(gm.userId, conversationId, "handout.pdf"),
        pdf,
        { contentType: "application/pdf" }
      );
    expect(pdfError).not.toBeNull();
    expect(validateAssistantImageFile(pdf)).toBe(
      "Images must be PNG, JPEG, GIF or WebP."
    );
  });

  it("keeps the chat image cap and types on the assistant bucket", { timeout: 60000 }, async () => {
    const { data: bucket, error } = await adminClient(cfg).storage.getBucket(
      ASSISTANT_IMAGES_BUCKET
    );
    expect(error).toBeNull();
    expect(bucket?.file_size_limit).toBe(MAX_CHAT_IMAGE_BYTES);
    for (const mime of ["image/png", "image/jpeg", "image/gif", "image/webp"]) {
      expect(bucket?.allowed_mime_types ?? []).toContain(mime);
    }
  });
});
