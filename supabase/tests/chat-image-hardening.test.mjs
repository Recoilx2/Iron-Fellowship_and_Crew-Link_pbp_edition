import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const testsDir = join(dirname(fileURLToPath(import.meta.url)));
const migrationsDir = join(testsDir, "..", "migrations");
const repoDir = join(testsDir, "..", "..");
const readRepo = (p) => readFileSync(join(repoDir, p), "utf8");

// The #118 hardening lands as its own migration: existing migrations are
// never edited, and it sorts after every migration on the branch (later
// than the 20261116000000 momentum-burn edit trigger it replaces), so
// filename order alone decides the outcome.
const hardeningFile = () => {
  const files = readdirSync(migrationsDir).filter((f) =>
    f.endsWith("_chat_image_hardening.sql")
  );
  assert.ok(files.length > 0, "no *_chat_image_hardening.sql migration");
  assert.equal(files.length, 1, "more than one *_chat_image_hardening.sql migration");
  return files[0];
};

const sql = () => readFileSync(join(migrationsDir, hardeningFile()), "utf8");

describe("chat image hardening migration (#118 points 1-3)", () => {
  it("follows the <UTC timestamp>_<short-name>.sql convention on a later stamp", () => {
    assert.match(hardeningFile(), /^\d{14}_chat_image_hardening\.sql$/);
    const stamp = hardeningFile().slice(0, 14);
    assert.ok(
      stamp > "20261116000000",
      `${hardeningFile()} does not sort after the momentum-burn edit trigger`
    );
    // The #125 burn hardening (20261118000000) and its GM-only pin
    // (20261119000000) land after #118 by design, so they are excluded
    // here. The storage-privileges fix (20261120000000) lands later still, as does
    // the #128 assistant-tables migration (20261121000004), and the #131 campaign outline (20261121000005).
    const landedLater = new Set([
      "20261128000000_chat_email_prefs.sql",
      "20261128000001_chat_post_email_outbox.sql",
      "20261121000008_assistant_messages_applied_version_index.sql",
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
      (f) => /^\d{14}_/.test(f) && f !== hardeningFile() && !landedLater.has(f)
    );
    for (const other of others) {
      assert.ok(
        stamp > other.slice(0, 14),
        `${hardeningFile()} does not sort after ${other}`
      );
    }
  });

  it("locks image_paths on edit, except when a delete clears it", () => {
    const text = sql();
    assert.ok(
      /NEW\.image_paths\s+IS DISTINCT FROM\s+OLD\.image_paths/i.test(text),
      "edits do not pin image_paths"
    );
    assert.ok(
      /NEW\.image_paths\s*:?=\s*'\{\}'/i.test(text),
      "a soft delete does not clear the image paths"
    );
  });

  it("refuses storage overwrites of files that belong to a sent post", () => {
    const text = sql();
    assert.ok(
      /FOR UPDATE[\s\S]*?storage\.objects/i.test(text),
      "no storage UPDATE rule"
    );
    assert.ok(
      /image_paths/i.test(text),
      "the UPDATE rule is not bound to attached image paths"
    );
    assert.ok(
      /owner\s*=\s*\(select auth\.uid\(\)\)/i.test(text),
      "overwrites are not restricted to the uploader"
    );
  });

  it("limits uploads to a new post's folder or the uploader's own post", () => {
    const text = sql();
    assert.ok(
      /FOR INSERT[\s\S]*?storage\.objects/i.test(text),
      "no storage INSERT rule"
    );
    assert.ok(
      /author_id\s*=\s*\(select auth\.uid\(\)\)/i.test(text),
      "uploads into an existing post's folder are not limited to its author"
    );
    assert.ok(
      /NOT\s+private\.chat_post_exists\s*\(/i.test(text),
      "uploads into a not-yet-posted folder are not allowed"
    );
    assert.ok(
      /CREATE OR REPLACE FUNCTION private\.chat_post_exists[\s\S]{0,300}?SECURITY DEFINER/i.test(
        text
      ),
      "the no-post check does not see every row (row visibility would reopen hidden folders)"
    );
  });

  it("drives the bucket cap from the one deployment setting on every start", () => {
    const apply = readRepo("supabase/migrate/apply.sh");
    assert.ok(
      /CHAT_IMAGE_MAX_MB/.test(apply),
      "apply.sh does not read CHAT_IMAGE_MAX_MB"
    );
    assert.ok(
      /storage\.buckets[\s\S]*?file_size_limit/.test(apply),
      "apply.sh does not set the bucket file_size_limit outside migrations"
    );
    assert.ok(
      /RAISE EXCEPTION|exit 1/.test(apply),
      "apply.sh does not fail when the stored cap disagrees with the setting"
    );
  });

  it("drives Storage's FILE_SIZE_LIMIT from the same setting", () => {
    const compose = readRepo("supabase/docker-compose.yml");
    assert.ok(
      !/^      FILE_SIZE_LIMIT: 52428800$/m.test(compose),
      "Storage FILE_SIZE_LIMIT is still the hard-coded 50 MB"
    );
    assert.ok(
      /FILE_SIZE_LIMIT: \$\{FILE_SIZE_LIMIT/.test(compose),
      "Storage FILE_SIZE_LIMIT does not follow the deployment setting"
    );
    const genEnv = readRepo("supabase/bin/gen-env.py");
    assert.ok(
      /FILE_SIZE_LIMIT/.test(genEnv) && /CHAT_IMAGE_MAX_MB/.test(genEnv),
      "gen-env.py does not derive FILE_SIZE_LIMIT from CHAT_IMAGE_MAX_MB"
    );
    assert.ok(
      /1048576|1024\s*\*\s*1024/.test(genEnv),
      "gen-env.py does not convert megabytes to bytes"
    );
  });

  it("fails the site start when the built client and the bucket disagree", () => {
    const dockerfile = readRepo("supabase/site/Dockerfile");
    assert.ok(
      /chat-image-max-mb\.txt/.test(dockerfile),
      "the site build does not record the baked VITE_CHAT_IMAGE_MAX_MB"
    );
    assert.ok(
      /check-image-cap\.sh/.test(dockerfile),
      "the site image does not install the cap agreement check"
    );
    assert.ok(
      /ENTRYPOINT.*check-image-cap\.sh/.test(dockerfile),
      "the site image does not fail its start on a cap disagreement"
    );
    const check = readRepo("supabase/site/check-image-cap.sh");
    assert.ok(
      /CHAT_IMAGE_MAX_MB/.test(check) &&
        /VITE_CHAT_IMAGE_MAX_MB|chat-image-max-mb\.txt/.test(check),
      "the start check does not compare the baked client cap with CHAT_IMAGE_MAX_MB"
    );
    assert.ok(
      /exit 1/.test(check),
      "the start check does not fail when the caps disagree"
    );
    const compose = readRepo("supabase/docker-compose.yml");
    // The site runtime carries the deployment setting the bucket follows,
    // so the check compares the baked client against it. VITE_ must stay a
    // build arg only: passing it at runtime would mask the baked value.
    const siteSection = compose.slice(compose.indexOf("\n  site:"));
    const siteEnd = siteSection.search(/\n  [a-z-]+:/);
    const siteBlock =
      siteEnd > 0 ? siteSection.slice(0, siteEnd) : siteSection;
    assert.ok(
      /CHAT_IMAGE_MAX_MB/.test(siteBlock),
      "the site service does not carry CHAT_IMAGE_MAX_MB at runtime"
    );
    assert.ok(
      !/VITE_CHAT_IMAGE_MAX_MB:\s*\$\{/.test(
        siteBlock.split("environment:")[1] ?? ""
      ),
      "VITE_CHAT_IMAGE_MAX_MB is passed at runtime and would mask the baked cap"
    );
  });
});
