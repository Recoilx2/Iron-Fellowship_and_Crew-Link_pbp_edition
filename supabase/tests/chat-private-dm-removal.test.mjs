import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

const accessFile = () => {
  const files = readdirSync(dir).filter((f) =>
    f.endsWith("_chat_private_dm_removal.sql")
  );
  assert.equal(
    files.length,
    1,
    "expected one *_chat_private_dm_removal.sql migration (#117)"
  );
  return files[0];
};

const text = () => readFileSync(join(dir, accessFile()), "utf8");

describe("removed campaign members keep no private access migration (#117)", () => {
  it("follows the <UTC timestamp>_<short-name>.sql convention with a timestamp later than every migration it builds on", () => {
    assert.match(accessFile(), /^\d{14}_chat_private_dm_removal\.sql$/);
    const mine = accessFile();
    const stamp = mine.slice(0, 14);
    // Migrations that landed after #117 (e.g. #118 chat image access,
    // 20261114000000, #120 roll cleanup, 20261115000000, #125 momentum
    // burn, 20261116000000, and #118 image hardening, 20261117000000, #125
    // burn hardening, 20261118000000, and its GM-only pin,
    // 20261119000000, the storage-privileges fix, 20261120000000, and the
    // #128 assistant tables, 20261121000004, and the #131 campaign outline, 20261121000005) sort later by design, so they
    // are excluded here.
    const landedLater = new Set([
      "20261128000000_chat_email_prefs.sql",
      "20261128000001_chat_post_email_outbox.sql",
      "20261114000000_chat_image_access.sql",
      "20261115000000_chat_roll_cleanup.sql",
      "20261116000000_chat_momentum_burn.sql",
      "20261117000000_chat_image_hardening.sql",
      "20261118000000_chat_momentum_burn_hardening.sql",
      "20261119000000_chat_momentum_burn_gms_pin.sql",
      "20261120000000_chat_storage_privileges.sql",
      "20261121000000_campaign_active_character.sql",
      "20261121000001_chat_roll_lock_definer.sql",
      "20261121000002_campaign_swap_owner_guard.sql",
      "20261121000003_campaign_burn_campaign_match.sql",
      "20261121000004_assistant_conversations.sql",
      "20261121000005_campaign_outline.sql",
      "20261121000006_assistant_outline_versions.sql",
      "20261121000007_assistant_proposal_state.sql",
      "20261121000008_assistant_messages_applied_version_index.sql",
      "20261127000000_chat_post_search.sql",
      "20261128000002_realtime_shared_broadcasts.sql",
      "20261207120000_homebrew_move_oracles_cleanup.sql",
      "20261208120000_rulesets.sql",
      "20261208130000_campaign_ruleset.sql",
      "20261208140000_character_ruleset.sql",
      "20261209120000_ruleset_ids.sql",
      "20261211120000_ruleset_broadcast.sql",
      "20261215140000_tokens.sql",
      "20261216000000_npc_token_visibility.sql",
      "20261217000000_token_broadcasts.sql",
      "20261218000000_token_player_policies.sql",
      "20261219000000_party_token.sql",
      "20261220000000_token_party_holder.sql",
      "20261221000000_token_movement_switch.sql",
      "20261222000000_journey_counter.sql",
      "20261223000000_journey_prompt_post.sql",
      "20261224000000_journey_counter_holder_switch.sql",
      "20261215120000_builder_conversations.sql",
      "20261215120000_builder_documents.sql",
      "20261215130000_ruleset_changes.sql",
      "20261225000000_playsets.sql",
      "20261226000000_world_npc_voice.sql",
      "20261227000000_world_introduction.sql",
      "20261228000000_world_plot_steps.sql",
      "20261229000000_world_plot_steps_broadcast.sql",
      "20261230000000_playset_locations.sql",
      "20261231000000_playset_images.sql",
      "20270101000000_playset_npcs.sql",
      "20270102000000_playset_lore.sql",
      "20270103000000_playset_random_tables.sql",
      "20270104000000_world_random_tables.sql",
      "20270105000000_playset_plot_steps.sql",
      "20270106000000_campaign_content_filter.sql",
      "20270107000000_start_campaign_from_playset.sql",
      "20270108000000_playset_copy_id_sha256.sql",
      "20270109000000_start_from_playset_random_tables_plot_steps.sql",
      "20270110000000_playset_start_image_copy.sql",
      "20270111000000_playset_start_copies_image_filenames.sql",
      "20270112000000_builder_playset_target.sql",
      "20270113000000_playset_content_filter.sql",
      "20270114000000_playset_start_copies_content_filter.sql",
      "20270115000000_builder_documents_image_types.sql",
      "20270116000000_playset_proposal_apply.sql",
      "20270117000000_playset_proposal_apply_tables.sql",
      "20270118000000_builder_proposal_edits.sql",
      "20270119000000_playset_proposal_apply_map_image.sql",
    ]);
    const others = readdirSync(dir).filter(
      (f) => /^\d{14}_.*\.sql$/.test(f) && f !== mine && !landedLater.has(f)
    );
    for (const other of others) {
      assert.ok(
        stamp > other.slice(0, 14),
        `${mine} does not sort after ${other}`
      );
    }
  });

  it("requires current campaign membership to read private and DM channels", () => {
    const sql = text();
    assert.ok(
      /CREATE OR REPLACE FUNCTION[\s\S]*?private\.can_read_channel/i.test(sql),
      "no replacement visibility check"
    );
    assert.ok(
      /private\.is_campaign_member\(ch\.campaign_id\)[\s\S]*?AND[\s\S]*?\([\s\S]*?'public'/i.test(
        sql
      ),
      "campaign membership does not gate every visibility"
    );
    assert.ok(
      /'private'[\s\S]*?private\.is_channel_member/i.test(sql),
      "private channels no longer check the roster"
    );
    assert.ok(
      /'private'[\s\S]*?private\.is_campaign_gm/i.test(sql),
      "private channels no longer admit the campaign GMs"
    );
    assert.ok(
      /'dm'[\s\S]*?private\.is_channel_member/i.test(sql),
      "direct messages no longer check the roster"
    );
  });

  it("clears the departing member's channel roster rows when any campaign membership ends", () => {
    const sql = text();
    assert.ok(
      /AFTER DELETE ON public\.campaign_members/i.test(sql),
      "nothing runs when a campaign membership ends"
    );
    assert.ok(
      /DELETE FROM public\.chat_channel_members/i.test(sql),
      "no cleanup of the departing member's roster rows"
    );
    assert.ok(
      /campaign_id = OLD\.campaign_id[\s\S]*?user_id = OLD\.user_id|user_id = OLD\.user_id[\s\S]*?campaign_id = OLD\.campaign_id/i.test(
        sql
      ),
      "the cleanup is not scoped to the departing member's campaign channels"
    );
  });

  it("takes the roster table out of the realtime publication so membership DELETEs stop broadcasting", () => {
    const sql = text();
    assert.ok(
      /ALTER PUBLICATION supabase_realtime DROP TABLE public\.chat_channel_members/i.test(
        sql
      ),
      "chat_channel_members is not dropped from the realtime publication"
    );
    assert.ok(
      !/ADD TABLE public\.chat_channel_members/i.test(sql),
      "chat_channel_members is re-added to the realtime publication"
    );
  });
});
