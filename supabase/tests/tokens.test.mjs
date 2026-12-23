import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

// Character, NPC and party tokens on a location's hex map (ticket #335,
// spec #249): one tokens table keyed by campaign and location. Campaign
// GMs place and remove tokens; campaign players read tokens on locations
// shared with players; nobody else reads or writes anything. The checks
// name the token's own campaign, never the world: a world can be linked
// to several campaigns, so is_world_gm would let another campaign's GM
// through.
const tokensFile = () => {
  const files = readdirSync(dir).filter((f) => f.endsWith("_tokens.sql"));
  assert.ok(files.length > 0, "no *_tokens.sql migration");
  assert.equal(files.length, 1, "more than one *_tokens.sql migration");
  return files[0];
};

const text = () => readFileSync(join(dir, tokensFile()), "utf8");

describe("tokens migration (#335)", () => {
  it("follows the <UTC timestamp>_<short-name>.sql convention on a later stamp", () => {
    assert.match(tokensFile(), /^\d{14}_tokens\.sql$/);
    const stamp = tokensFile().slice(0, 14);
    // Migrations landing after this one join this set as they arrive.
    const landedLater = new Set([
      "20261128000002_realtime_shared_broadcasts.sql",
      "20261216000000_npc_token_visibility.sql",
      "20261217000000_token_broadcasts.sql",
      "20261218000000_token_player_policies.sql",
      "20261219000000_party_token.sql",
      "20261220000000_token_party_holder.sql",
      "20261221000000_token_movement_switch.sql",
      "20261222000000_journey_counter.sql",
      "20261223000000_journey_prompt_post.sql",
      "20261224000000_journey_counter_holder_switch.sql",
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
        /^\d{14}_/.test(f) && f !== tokensFile() && !landedLater.has(f)
    );
    assert.ok(others.length > 0, "no earlier migrations to sort after");
    for (const other of others) {
      assert.ok(
        stamp > other.slice(0, 14),
        `${tokensFile()} does not sort after ${other}`
      );
    }
  });

  it("keys tokens by campaign and location, standing for a character, an NPC or the party", () => {
    const sql = text();
    assert.ok(
      /CREATE TABLE IF NOT EXISTS public\.tokens/i.test(sql),
      "no tokens table is created"
    );
    assert.ok(
      /campaign_id[\s\S]*?REFERENCES public\.campaigns[\s\S]*?ON DELETE CASCADE/i.test(
        sql
      ),
      "tokens do not belong to a campaign with cascade delete"
    );
    assert.ok(
      /location_id[\s\S]*?REFERENCES public\.world_locations[\s\S]*?ON DELETE CASCADE/i.test(
        sql
      ),
      "tokens do not belong to a location with cascade delete"
    );
    assert.ok(
      /character_id[\s\S]*?REFERENCES public\.characters[\s\S]*?ON DELETE CASCADE/i.test(
        sql
      ),
      "deleting a character does not delete its tokens"
    );
    assert.ok(
      /kind IN \('character',\s*'npc',\s*'party'\)/i.test(sql),
      "token kind is not limited to character, npc and party"
    );
    assert.ok(
      /holder_id/i.test(sql),
      "party tokens have no holder column"
    );
  });

  it("keeps at most one token per character per campaign", () => {
    const sql = text();
    assert.ok(
      /CREATE UNIQUE INDEX[\s\S]*?ON public\.tokens\s*\(\s*campaign_id,\s*character_id\s*\)[\s\S]*?WHERE character_id IS NOT NULL/i.test(
        sql
      ),
      "a character can take a second token in the same campaign"
    );
  });

  it("refuses a token whose location is outside its campaign's world", () => {
    const sql = text();
    assert.ok(
      /BEFORE INSERT OR UPDATE ON public\.tokens/i.test(sql),
      "no trigger guards token placement"
    );
    assert.ok(
      /world_locations[\s\S]*?world_id\s*=\s*c\.world_id/i.test(sql) ||
        /l\.world_id\s*=\s*c\.world_id/i.test(sql),
      "the guard does not tie the location to the campaign's world"
    );
  });

  it("lets campaign GMs write, and players read only tokens on shared locations", () => {
    const sql = text();
    for (const op of ["INSERT", "UPDATE", "DELETE"]) {
      assert.ok(
        new RegExp(
          `FOR ${op}\\b[\\s\\S]*?private\\.is_campaign_gm`,
          "i"
        ).test(sql),
        `${op} on tokens does not require a GM of the campaign`
      );
    }
    assert.ok(
      /FOR SELECT\b[\s\S]*?private\.is_campaign_gm\(campaign_id\)[\s\S]*?private\.is_campaign_member\(campaign_id\)[\s\S]*?shared_with_players/i.test(
        sql
      ),
      "players do not read tokens through the location's sharing"
    );
    assert.ok(
      !/is_world_gm/i.test(sql),
      "token rules must never pass for a GM of another campaign on the same world"
    );
  });

  it("exposes tokens over the API to authenticated callers", () => {
    const sql = text();
    assert.ok(
      /GRANT SELECT, INSERT, UPDATE, DELETE ON public\.tokens TO authenticated/i.test(
        sql
      ),
      "tokens are not granted to authenticated callers"
    );
  });
});
