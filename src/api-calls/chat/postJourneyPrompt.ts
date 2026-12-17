import { getSupabaseClient } from "config/supabase.config";
import { createApiFunction } from "api-calls/createApiFunction";
import { CHAT_CHANNELS_TABLE } from "./_getRef";
import { createPost } from "./createPost";

/**
 * Posts a journey prompt to a campaign's starting IC channel (#346):
 * the one post the mover's client makes when the campaign's journey
 * counter reaches the ruleset setting's N (#341). The text names the
 * move (`moveName` when the caller resolved it from the loaded
 * ruleset, else the move id itself), the move id also travels as the
 * structured `journeyPromptMoveId` field so the roll-button ticket
 * renders from the field rather than parsing the text, and the post
 * never carries a roll. It posts as the mover themselves — no
 * character or NPC speaker — so the mover can edit or delete it like
 * any of their own posts. Only the client that made the move calls
 * this, so only that client posts.
 */
export const postJourneyPrompt = createApiFunction<
  {
    campaignId: string;
    moveId: string;
    moveName?: string;
  },
  string
>(async (params) => {
  const { campaignId, moveId, moveName } = params;

  if (!campaignId) {
    throw new Error("A campaign is required to post its journey prompt.");
  }
  if (!moveId?.trim()) {
    throw new Error("A move is required to post a journey prompt.");
  }

  const { data: sessionData, error: sessionError } =
    await getSupabaseClient().auth.getSession();
  const authorId = sessionData.session?.user.id;
  if (sessionError || !authorId) {
    throw sessionError ?? new Error("You must be logged in to post.");
  }

  const { data, error } = await getSupabaseClient()
    .from(CHAT_CHANNELS_TABLE)
    .select("id")
    .eq("campaign_id", campaignId)
    .eq("kind", "IC")
    .eq("is_starting", true)
    .limit(1)
    .single();
  if (error || !data) {
    throw error ?? new Error("The campaign has no in-character channel.");
  }

  const name = moveName?.trim() ? moveName.trim() : moveId;
  return createPost({
    channelId: (data as { id: string }).id,
    text: `Journey prompt: roll ${name}.`,
    speakerCharacterId: null,
    speakerNpcId: null,
    journeyPromptMoveId: moveId,
  });
}, "Failed to post the journey prompt to the campaign.");
