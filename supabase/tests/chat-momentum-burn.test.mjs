import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

const hardeningFile = () => {
  const files = readdirSync(dir).filter((f) =>
    f.endsWith("_chat_momentum_burn_hardening.sql")
  );
  assert.ok(files.length > 0, "no *_chat_momentum_burn_hardening.sql migration");
  assert.equal(
    files.length,
    1,
    "more than one *_chat_momentum_burn_hardening.sql migration"
  );
  return files[0];
};

const text = () => readFileSync(join(dir, hardeningFile()), "utf8");

describe("chat momentum burn hardening migration (#125)", () => {
  it("follows the <UTC timestamp>_<short-name>.sql convention on a later stamp", () => {
    assert.match(
      hardeningFile(),
      /^\d{14}_chat_momentum_burn_hardening\.sql$/
    );
    const stamp = hardeningFile().slice(0, 14);
    // The GM-only pin (20261119000000) lands after #125 hardening by
    // design, so it is excluded here. The storage-privileges fix
    // (20261120000000) lands later still, as does the #128 assistant-tables
    // migration (20261121000004), and the #131 campaign outline (20261121000005).
    const landedLater = new Set([
      "20261128000000_chat_email_prefs.sql",
      "20261128000001_chat_post_email_outbox.sql",
      "20261121000008_assistant_messages_applied_version_index.sql",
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
      (f) =>
        /^\d{14}_/.test(f) &&
        f !== hardeningFile() &&
        !landedLater.has(f)
    );
    for (const other of others) {
      assert.ok(
        other.slice(0, 14) < stamp,
        `${hardeningFile()} does not sort after ${other}`
      );
    }
    assert.ok(
      stamp > "20261116000000",
      "hardening must sort later than the base burn migration"
    );
  });

  it("pins search_path on the roll lock", () => {
    const sql = text();
    assert.ok(
      /keep_chat_roll_immutable\(\)[\s\S]*?SET\s+search_path\s*=\s*(''|"")/i.test(
        sql
      ),
      "keep_chat_roll_immutable does not pin search_path"
    );
  });

  it("ties the burn to the speaker character's current momentum", () => {
    const sql = text();
    assert.ok(
      /characters[\s\S]*?momentum/i.test(sql),
      "nothing reads the speaker character's momentum"
    );
    assert.ok(
      /momentumBurned[\s\S]*?momentum/i.test(sql),
      "the burn value is never compared to the character's momentum"
    );
  });

  it("requires the new outcome to be strictly better than the old one", () => {
    const sql = text();
    assert.ok(
      /strictly better/i.test(sql),
      "nothing requires the burned outcome to improve on the posted one"
    );
  });

  it("resets momentum in the same transaction as the burn", () => {
    const sql = text();
    assert.ok(
      /AFTER\s+INSERT\s+OR\s+UPDATE\s+ON\s+public\.chat_posts/i.test(sql),
      "no single-transaction reset trigger on chat posts"
    );
    assert.ok(
      /UPDATE\s+public\.characters[\s\S]*?momentum\s*=/i.test(sql),
      "the reset trigger never writes the character's momentum"
    );
    assert.ok(
      /SECURITY\s+DEFINER[\s\S]*?SET\s+search_path\s*=\s*(''|"")/i.test(sql),
      "helpers are not security definer with a pinned search_path"
    );
  });

  it("validates composer sends carrying a burn at insert", () => {
    const sql = text();
    assert.ok(
      /BEFORE\s+INSERT\s+ON\s+public\.chat_posts/i.test(sql),
      "no insert-side burn validation for composer sends"
    );
  });
});
