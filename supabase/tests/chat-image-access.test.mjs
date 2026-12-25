import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const testsDir = join(dirname(fileURLToPath(import.meta.url)));
const migrationsDir = join(testsDir, "..", "migrations");
const repoDir = join(testsDir, "..", "..");
const readRepo = (p) => readFileSync(join(repoDir, p), "utf8");

// The #118 fix lands as its own migration: existing migrations are never
// edited, and the final chat policies sort after every migration on the
// branch, so filename order alone decides the outcome.
const accessFile = () => {
  const files = readdirSync(migrationsDir).filter((f) =>
    f.endsWith("_chat_image_access.sql")
  );
  assert.ok(files.length > 0, "no *_chat_image_access.sql migration");
  assert.equal(files.length, 1, "more than one *_chat_image_access.sql migration");
  return files[0];
};

const sql = () => readFileSync(join(migrationsDir, accessFile()), "utf8");

describe("chat image access rules (#118)", () => {
  it("follows the <UTC timestamp>_<short-name>.sql convention on a later stamp", () => {
    assert.match(accessFile(), /^\d{14}_chat_image_access\.sql$/);
    const stamp = accessFile().slice(0, 14);
    // Migrations that landed after #118 (e.g. #120 roll cleanup,
    // 20261115000000, #125 momentum burn, 20261116000000, and #118 image
    // hardening, 20261117000000) sort later by design, so they are
    // excluded here. The #125 burn hardening (20261118000000) and its
    // GM-only pin (20261119000000) land later still, as does the
    // storage-privileges fix (20261120000000), and the #128 assistant tables
    // (20261121000004), and the #131 campaign outline (20261121000005).
    const landedLater = new Set([
      "20261128000000_chat_email_prefs.sql",
      "20261128000001_chat_post_email_outbox.sql",
      "20261121000008_assistant_messages_applied_version_index.sql",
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
    const others = readdirSync(migrationsDir).filter(
      (f) => /^\d{14}_/.test(f) && f !== accessFile() && !landedLater.has(f)
    );
    for (const other of others) {
      assert.ok(
        stamp > other.slice(0, 14),
        `${accessFile()} does not sort after ${other}`
      );
    }
  });

  it("replaces the campaign-member-only storage rules", () => {
    const text = sql();
    for (const op of ["SELECT", "INSERT", "UPDATE", "DELETE"]) {
      assert.ok(
        new RegExp(`FOR ${op}\\b`, "i").test(text),
        `no ${op} rule on the chat-images bucket`
      );
    }
    assert.ok(/storage\.objects/i.test(text), "rules are not on storage.objects");
    assert.ok(
      !/\bTO\s+anon\b/i.test(text),
      "signed-out readers are granted access"
    );
    assert.ok(
      !/\bTO\s+PUBLIC\b/i.test(text),
      "everyone is granted access"
    );
  });

  it("reads through the channel visibility and GM-only rules", () => {
    const text = sql();
    assert.ok(
      /private\.can_read_channel/i.test(text),
      "reads do not go through private.can_read_channel"
    );
    assert.ok(/gms_only/i.test(text), "GM-only roll posts are not narrowed");
    assert.ok(
      /image_paths/i.test(text),
      "reads are not bound to the post's attached image paths"
    );
  });

  it("keeps pending uploads readable only by their uploader", () => {
    const text = sql();
    assert.ok(
      /owner\s*=\s*\(select auth\.uid\(\)\)/i.test(text),
      "no uploader-only (owner) read rule for unattached images"
    );
  });

  it("lets nobody overwrite or delete another person's image", () => {
    const text = sql();
    assert.ok(
      /FOR UPDATE[\s\S]*?owner\s*=\s*\(select auth\.uid\(\)\)/i.test(text),
      "overwrites are not restricted to the uploader"
    );
    assert.ok(
      /FOR DELETE[\s\S]*?owner\s*=\s*\(select auth\.uid\(\)\)/i.test(text),
      "deletes are not open to the uploader"
    );
    assert.ok(
      /author_id\s*=\s*\(select auth\.uid\(\)\)/i.test(text),
      "a post's author cannot remove its files"
    );
    assert.ok(
      /is_campaign_gm/i.test(text),
      "a campaign GM cannot remove a post's files"
    );
  });

  it("caps the bucket at the deployment's image size, not a hard-coded value", () => {
    const text = sql();
    assert.ok(
      /CHAT_IMAGE_MAX_MB/.test(text),
      "the bucket cap does not read the CHAT_IMAGE_MAX_MB deployment setting"
    );
    assert.ok(
      !/file_size_limit\s*=\s*10485760/.test(text),
      "the 10 MB cap is still hard-coded in the migration"
    );
  });

  it("restricts the bucket to the composer's image types", () => {
    const text = sql();
    assert.ok(
      /allowed_mime_types/i.test(text),
      "the bucket does not set allowed_mime_types"
    );
    for (const mime of ["image/png", "image/jpeg", "image/gif", "image/webp"]) {
      assert.ok(text.includes(mime), `${mime} is not an allowed bucket type`);
    }
  });

  it("takes the size cap from one deployment setting the bucket and client share", () => {
    const example = readRepo("supabase/.env.example");
    assert.ok(
      /^CHAT_IMAGE_MAX_MB=\d+$/m.test(example),
      "CHAT_IMAGE_MAX_MB default missing from supabase/.env.example"
    );
    const compose = readRepo("supabase/docker-compose.yml");
    assert.ok(
      /CHAT_IMAGE_MAX_MB/.test(compose),
      "docker-compose.yml does not pass CHAT_IMAGE_MAX_MB through"
    );
    const apply = readRepo("supabase/migrate/apply.sh");
    assert.ok(
      /CHAT_IMAGE_MAX_MB/.test(apply),
      "supabase/migrate/apply.sh does not hand CHAT_IMAGE_MAX_MB to psql"
    );
    const dockerfile = readRepo("supabase/site/Dockerfile");
    assert.ok(
      /VITE_CHAT_IMAGE_MAX_MB/.test(dockerfile),
      "the site build does not bake in VITE_CHAT_IMAGE_MAX_MB"
    );
    const limits = readRepo("src/api-calls/chat/chatImageLimits.ts");
    assert.ok(
      /VITE_CHAT_IMAGE_MAX_MB/.test(limits),
      "the client cap does not read VITE_CHAT_IMAGE_MAX_MB"
    );
  });

  it("never edits the original chat-images migration", () => {
    const original = readFileSync(
      join(migrationsDir, "20261113170000_chat_images.sql"),
      "utf8"
    );
    assert.ok(
      !/can_read_channel|chat_image_access|allowed_mime_types/.test(original),
      "20261113170000_chat_images.sql was edited instead of superseded"
    );
  });

  it("leaves the *_chat_images.sql static contract alone", () => {
    const files = readdirSync(migrationsDir).filter((f) =>
      f.endsWith("_chat_images.sql")
    );
    assert.equal(files.length, 1, "expected exactly one *_chat_images.sql migration");
    assert.ok(
      existsSync(join(testsDir, "chat-images.test.mjs")),
      "the original chat-images static test is gone"
    );
  });
});
