import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dir = join(root, "migrations");

// Proposal state (ticket #148, part of spec #10): the GM's outcome for an
// outline proposal is kept on the assistant message that carried it, so a
// reload shows applied and dismissed proposals, and Undo can name the
// version that reply's Apply kept. Additive, re-runnable, owner-GM only.
const stateFile = () => {
  const files = readdirSync(dir).filter((f) =>
    f.endsWith("_assistant_proposal_state.sql")
  );
  assert.equal(files.length, 1, "expected one *_assistant_proposal_state.sql");
  return files[0];
};

const text = () => readFileSync(join(dir, stateFile()), "utf8");

describe("assistant proposal state migration (#148)", () => {
  it("sorts after every migration it builds on", () => {
    const stamp = stateFile().slice(0, 14);
    assert.match(stateFile(), /^\d{14}_assistant_proposal_state\.sql$/);
    // Migrations that build on this table are allowed to sort after it
    // (the branch pattern, see campaign-outline.test.mjs).
    const landedLater = new Set([
      "20261128000000_chat_email_prefs.sql",
      "20261128000001_chat_post_email_outbox.sql",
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
    for (const other of readdirSync(dir).filter(
      (f) => /^\d{14}_/.test(f) && f !== stateFile() && !landedLater.has(f)
    )) {
      assert.ok(stamp > other.slice(0, 14), `does not sort after ${other}`);
    }
  });

  it("adds the two columns guardedly, without dropping anything", () => {
    const sql = text();
    assert.ok(/ADD COLUMN IF NOT EXISTS proposal_state text NULL/i.test(sql));
    assert.ok(
      /ADD COLUMN IF NOT EXISTS applied_version_id uuid NULL[\s\S]*?REFERENCES public\.assistant_outline_versions \(id\) ON DELETE SET NULL/i.test(
        sql
      ),
      "applied_version_id does not clear itself when its version goes"
    );
    assert.ok(!/DROP\s+(TABLE|COLUMN)/i.test(sql), "migration is not additive");
    assert.ok(!/DELETE\s+FROM|TRUNCATE/i.test(sql), "migration removes data");
  });

  it("guards the constraint so a re-run is safe", () => {
    const sql = text();
    assert.ok(
      /IF NOT EXISTS \(\s*SELECT 1 FROM pg_constraint[\s\S]*?assistant_messages_proposal_state_valid/i.test(
        sql
      )
    );
    assert.ok(/proposal_state IN \('applied', 'dismissed'\)/.test(sql));
    assert.ok(/role = 'assistant'/.test(sql));
    assert.ok(/applied_version_id IS NULL OR proposal_state = 'applied'/.test(sql));
  });

  it("leaves access to the owner-GM policies and the realtime allow-list as they are", () => {
    const sql = text();
    assert.ok(!/CREATE POLICY|DROP POLICY|GRANT|DISABLE ROW LEVEL SECURITY/i.test(sql));
    assert.ok(/ALTER TABLE public\.assistant_messages/.test(sql));
    const base = readFileSync(
      join(dir, "20261121000004_assistant_conversations.sql"),
      "utf8"
    );
    assert.ok(
      /assistant_messages_update_owner[\s\S]*?is_assistant_conversation_owner/.test(
        base
      ),
      "message updates are not owner-GM only"
    );
  });
});
