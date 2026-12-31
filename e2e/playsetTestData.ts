import {
  adminClient,
  deleteCampaignAsAdmin,
  type E2EPerson,
  type StackConfig,
} from "./fixtures";

/**
 * Shared test data for specs that start campaigns from adventures
 * (#731, #763): inserting an adventure (with its suggested
 * ruleset) and one of its people, and deleting the adventure and
 * any campaign started from it afterwards. Kept out of
 * `e2e/fixtures.ts` per the tickets' approach constraints.
 */

export interface InsertE2ePlaysetOptions {
  name: string;
  description: string;
  /** The adventure's suggested ruleset id (#742), when it has one. */
  suggestedRulesetId?: string;
}

export async function insertE2ePlayset(
  config: StackConfig,
  creatorId: string,
  options: InsertE2ePlaysetOptions
): Promise<string> {
  const { data, error } = await adminClient(config)
    .from("playsets")
    .insert({
      name: options.name,
      creator: creatorId,
      description: options.description,
      ...(options.suggestedRulesetId
        ? { suggested_ruleset_id: options.suggestedRulesetId }
        : {}),
    })
    .select("id")
    .single();
  if (error || !data) {
    throw new Error(
      `e2e: could not insert the adventure ${options.name}: ${error?.message}`
    );
  }
  return data.id;
}

export async function insertE2ePlaysetNpc(
  person: E2EPerson,
  playsetId: string,
  name: string
): Promise<void> {
  const { error } = await person.client.from("playset_npcs").insert({
    playset_id: playsetId,
    name,
    voice: "Speaks in tide-table numbers.",
    shared_with_players: true,
  });
  if (error) {
    throw new Error(
      `e2e: could not insert the adventure's person: ${error.message}`
    );
  }
}

export async function deleteE2ePlayset(
  config: StackConfig,
  playsetId: string
): Promise<void> {
  await adminClient(config)
    .from("playset_npcs")
    .delete()
    .eq("playset_id", playsetId);
  await adminClient(config).from("playsets").delete().eq("id", playsetId);
}

export async function deleteE2eCampaignAndWorld(
  config: StackConfig,
  campaignId: string
): Promise<void> {
  const { data } = await adminClient(config)
    .from("campaigns")
    .select("world_id")
    .eq("id", campaignId)
    .maybeSingle();
  await deleteCampaignAsAdmin(config, campaignId).catch(() => {});
  if (data?.world_id) {
    await adminClient(config).from("worlds").delete().eq("id", data.world_id);
  }
}
