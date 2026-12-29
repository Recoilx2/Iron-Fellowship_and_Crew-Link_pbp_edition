/**
 * Live tests for the GM assistant's per-campaign options (#411, part of
 * spec #251): the approval mode and the vision model saved on the GM's
 * existing assistant settings row, beside the model choice and saved
 * context choice.
 *
 * Seam: the data layer through PostgREST against a real stack copy, so
 * the row-level security rules are the real ones and the new migration
 * has really run. What this catches: the options columns exist and hold
 * what the GM saves, each GM's options stay their own, and a player reads
 * and writes none.
 */
import { afterEach, describe, expect, it } from "vitest";

import { getSupabaseClient } from "config/supabase.config";
import { createCampaign } from "api-calls/campaign/createCampaign";
import { joinCampaign } from "api-calls/campaign/joinCampaign";
import { updateCampaignGM } from "api-calls/campaign/updateCampaignGM";
import { CampaignType } from "api-calls/campaign/_campaign.type";
import { ASSISTANT_SETTINGS_TABLE } from "api-calls/assistant/_getRef";
import {
  fetchAssistantSettings,
  saveAssistantSettings,
} from "api-calls/assistant/assistantSettings";
import { emptyAssistantContextChoice } from "api-calls/assistant/_assistant.type";
import {
  createPerson,
  deletePerson,
  liveStackConfig,
  personToken,
  type LivePerson,
  type LiveStackConfig,
} from "api-calls/testing/liveHarness";
// The server function's own settings read (#980), called here with a
// live caller's JWT against the real stack: the module is web-standard
// and dependency-free, so the test runner can load it as-is.
import { readApprovalMode } from "../../../supabase/functions/gm-assistant/autoMark";
import type { GmAssistantEnv } from "../../../supabase/functions/gm-assistant/env";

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

describe.skipIf(!config)("gm assistant options data layer", () => {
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
      campaignName: "Options quest",
      campaignType: CampaignType.Coop,
    });
    await signOut();
    await signInAs(coGm);
    await joinCampaign({ campaignId });
    await signOut();
    // The founder promotes the second member to co-GM.
    await signInAs(gm);
    await updateCampaignGM({ campaignId, gmId: coGm.userId });
    await signOut();
    await signInAs(player);
    await joinCampaign({ campaignId });
    await signOut();
    return { gm, coGm, player, campaignId };
  }

  async function readRowsAs(
    person: LivePerson,
    column: string,
    value: string
  ) {
    const { data, error } = await person.client
      .from(ASSISTANT_SETTINGS_TABLE)
      .select("*")
      .eq(column, value);
    expect(error).toBeNull();
    return (data ?? []) as Array<Record<string, unknown>>;
  }

  it("lets a GM read and write their own options", { timeout: 120000 }, async () => {
    const { gm, campaignId } = await setUpCampaign();
    await signInAs(gm);

    // No settings row until the GM saves one.
    await expect(fetchAssistantSettings({ campaignId })).resolves.toBeNull();

    await saveAssistantSettings({
      campaignId,
      model: "chat-model",
      context: emptyAssistantContextChoice(),
      approvalMode: "auto-apply",
      visionModel: "vision-model",
    });
    await expect(fetchAssistantSettings({ campaignId })).resolves.toMatchObject({
      model: "chat-model",
      approvalMode: "auto-apply",
      visionModel: "vision-model",
    });
    // The row itself carries the new columns next to the model choice.
    const rows = await readRowsAs(gm, "campaign_id", campaignId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      gm_id: gm.userId,
      model: "chat-model",
      approval_mode: "auto-apply",
      vision_model: "vision-model",
    });

    // Saving again replaces the GM's own row: back to explicit approval
    // with the vision model cleared, still one row.
    await saveAssistantSettings({
      campaignId,
      model: "chat-model",
      context: emptyAssistantContextChoice(),
      approvalMode: "explicit",
      visionModel: null,
    });
    await expect(fetchAssistantSettings({ campaignId })).resolves.toMatchObject({
      approvalMode: "explicit",
      visionModel: null,
    });
    expect(await readRowsAs(gm, "campaign_id", campaignId)).toHaveLength(1);

    // The check constraint refuses any mode but the two offered.
    const bad = await gm.client
      .from(ASSISTANT_SETTINGS_TABLE)
      .update({ approval_mode: "sometimes" })
      .eq("campaign_id", campaignId)
      .select("campaign_id");
    expect(bad.error).not.toBeNull();
    await signOut();
  });

  it("keeps another GM's options separate and a player reads none", { timeout: 120000 }, async () => {
    const { gm, coGm, player, campaignId } = await setUpCampaign();
    await signInAs(gm);
    await saveAssistantSettings({
      campaignId,
      model: "gm-chat",
      context: emptyAssistantContextChoice(),
      approvalMode: "auto-apply",
      visionModel: "gm-vision",
    });
    await signOut();

    // The co-GM reads none of the owner's row...
    expect(await readRowsAs(coGm, "campaign_id", campaignId)).toEqual([]);
    await signInAs(coGm);
    await expect(fetchAssistantSettings({ campaignId })).resolves.toBeNull();
    // ...but keeps their own options beside it.
    await saveAssistantSettings({
      campaignId,
      model: "cogm-chat",
      context: emptyAssistantContextChoice(),
      approvalMode: "explicit",
      visionModel: "cogm-vision",
    });
    await expect(fetchAssistantSettings({ campaignId })).resolves.toMatchObject({
      model: "cogm-chat",
      approvalMode: "explicit",
      visionModel: "cogm-vision",
    });
    const coRows = await readRowsAs(coGm, "campaign_id", campaignId);
    expect(coRows).toHaveLength(1);
    expect(coRows[0]).toMatchObject({
      gm_id: coGm.userId,
      approval_mode: "explicit",
      vision_model: "cogm-vision",
    });
    await signOut();

    // The owner still reads only their own options.
    await signInAs(gm);
    await expect(fetchAssistantSettings({ campaignId })).resolves.toMatchObject({
      model: "gm-chat",
      approvalMode: "auto-apply",
      visionModel: "gm-vision",
    });
    expect(await readRowsAs(gm, "campaign_id", campaignId)).toHaveLength(1);
    await signOut();

    // A player reads none of the rows and writes none.
    expect(await readRowsAs(player, "campaign_id", campaignId)).toEqual([]);
    await signInAs(player);
    await expect(fetchAssistantSettings({ campaignId })).resolves.toBeNull();
    const saved = await player.client.from(ASSISTANT_SETTINGS_TABLE).upsert({
      campaign_id: campaignId,
      gm_id: player.userId,
      model: "sneaky-model",
      context: {},
      approval_mode: "auto-apply",
      vision_model: "sneaky-vision",
    });
    expect(saved.error).not.toBeNull();
    await signOut();
    expect(await readRowsAs(player, "campaign_id", campaignId)).toEqual([]);
  });

  it("reads each GM's approval mode for the campaign the server asks about (#980)", { timeout: 120000 }, async () => {
    const { gm, coGm, campaignId } = await setUpCampaign();

    // The GM's own modes differ by campaign, and the co-GM's mode for
    // this campaign differs from the GM's: a read filtered by the
    // wrong campaign (or returning another GM's row) answers wrong.
    await signInAs(gm);
    const otherCampaignId = await createCampaign({
      uid: gm.userId,
      campaignName: "Other quest",
      campaignType: CampaignType.Coop,
    });
    await saveAssistantSettings({
      campaignId,
      model: "gm-chat",
      context: emptyAssistantContextChoice(),
      approvalMode: "auto-apply",
      visionModel: null,
    });
    await saveAssistantSettings({
      campaignId: otherCampaignId,
      model: "gm-chat",
      context: emptyAssistantContextChoice(),
      approvalMode: "explicit",
      visionModel: null,
    });
    await signOut();
    await signInAs(coGm);
    await saveAssistantSettings({
      campaignId,
      model: "cogm-chat",
      context: emptyAssistantContextChoice(),
      approvalMode: "explicit",
      visionModel: null,
    });
    await signOut();

    // The server function's own read, with each caller's real JWT
    // against the real database and its access rules.
    const env = {
      supabaseUrl: cfg.url,
      anonKey: cfg.anonKey,
    } as unknown as GmAssistantEnv;
    const gmToken = await personToken(gm);
    const coGmToken = await personToken(coGm);
    await expect(
      readApprovalMode(env, gmToken, gm.userId, campaignId, fetch)
    ).resolves.toBe("auto-apply");
    await expect(
      readApprovalMode(env, gmToken, gm.userId, otherCampaignId, fetch)
    ).resolves.toBe("explicit");
    await expect(
      readApprovalMode(env, coGmToken, coGm.userId, campaignId, fetch)
    ).resolves.toBe("explicit");
    // Asked for the GM's mode with the co-GM's JWT, no row answers:
    // explicit, never the other GM's auto-apply.
    await expect(
      readApprovalMode(env, coGmToken, gm.userId, campaignId, fetch)
    ).resolves.toBe("explicit");
  });
});
