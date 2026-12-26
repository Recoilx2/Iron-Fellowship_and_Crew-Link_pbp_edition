import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

// The campaign outline (ticket #131, part of spec #10) lands as its own
// migration: existing migrations are never edited, and it sorts after
// every migration on the branch, so filename order alone decides the
// outcome.
const outlineFile = () => {
  const files = readdirSync(dir).filter((f) =>
    f.endsWith("_campaign_outline.sql")
  );
  assert.ok(files.length > 0, "no *_campaign_outline.sql migration");
  assert.equal(
    files.length,
    1,
    "more than one *_campaign_outline.sql migration"
  );
  return files[0];
};

const text = () => readFileSync(join(dir, outlineFile()), "utf8");

describe("campaign outline migration (#131)", () => {
  it("follows the <UTC timestamp>_<short-name>.sql convention on a later stamp", () => {
    assert.match(outlineFile(), /^\d{14}_campaign_outline\.sql$/);
    const stamp = outlineFile().slice(0, 14);
    // Migrations that landed after the outline (the #133 outline
    // versions) sort later by design, so they are excluded here.
    const landedLater = new Set([
      "20261128000000_chat_email_prefs.sql",
      "20261128000001_chat_post_email_outbox.sql",
      "20261121000008_assistant_messages_applied_version_index.sql",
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
    // Later migrations (the search trigram index among them) sort after the
    // outline, so they are excluded here. Each new migration re-adds this
    // file to its own landedLater set, following the branch pattern.
    const others = readdirSync(dir).filter(
      (f) => /^\d{14}_/.test(f) && f !== outlineFile() && !landedLater.has(f)
    );
    assert.ok(others.length > 0, "no earlier migrations to sort after");
    for (const other of others) {
      assert.ok(
        stamp > other.slice(0, 14),
        `${outlineFile()} does not sort after ${other}`
      );
    }
  });

  it("marks the outline with a kind column that ordinary notes never take", () => {
    const sql = text();
    assert.ok(
      /ADD COLUMN IF NOT EXISTS kind/i.test(sql),
      "no kind column is added to campaign notes"
    );
    assert.ok(
      /CHECK[\s\S]*?kind IN \('note',\s*'outline'\)/i.test(sql),
      "kind is not limited to note and outline"
    );
  });

  it("keeps at most one outline per campaign, never shared", () => {
    const sql = text();
    assert.ok(
      /CREATE UNIQUE INDEX[\s\S]*?campaign_notes[\s\S]*?WHERE kind = 'outline'/i.test(sql),
      "no partial unique index keeps one outline per campaign"
    );
    assert.ok(
      /CHECK[\s\S]*?kind <> 'outline' OR shared = false/i.test(sql),
      "no check keeps the outline unshared"
    );
    assert.ok(
      /kind cannot be changed/i.test(sql),
      "the update guard does not lock kind"
    );
    assert.ok(
      /never shared/i.test(sql),
      "the update guard does not refuse sharing the outline"
    );
  });

  it("restricts every outline write to GMs of the campaign", () => {
    const sql = text();
    for (const op of ["INSERT", "UPDATE", "DELETE"]) {
      assert.ok(
        new RegExp(
          `campaign_notes[\\s\\S]*?FOR ${op}\\b[\\s\\S]*?kind IS DISTINCT FROM 'outline' OR private\\.is_campaign_gm`,
          "i"
        ).test(sql),
        `${op} on campaign notes does not require GM membership for outline rows`
      );
    }
  });
});
