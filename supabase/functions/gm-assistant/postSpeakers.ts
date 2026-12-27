/**
 * Who spoke each post (tickets #132 and #406, spec #251): the NPC or
 * character voice a post was written as, otherwise a neutral label for the
 * member ("GM", or "Player N" numbered by the campaign's stable member
 * order). Account display names may be real names, so they are never sent
 * to the model endpoint. A GM speaking as an NPC or character carries a
 * "(GM)" suffix, judged by the current GM roster. A member who cannot be
 * found reads as "Someone".
 *
 * Extracted from `context.ts` (ticket #132 wrote it for the pinned channel
 * context) so the recent-posts read tool (#406) names speakers the same way
 * instead of copying it. Both neutral labels are approximations and say so
 * on purpose: "Player N" is the member's position in the roster at request
 * time, so it can shift when members join or leave; every GM reads as "GM"
 * with no distinction between them. The roster is re-read by each turn, so
 * a changed roster only renumbers future context.
 */
import type { GmAssistantEnv, UpstreamFetch } from "./env.ts";
import { UUID_PATTERN } from "../_shared/ai/caller.ts";
import { postgrest } from "../_shared/ai/postgrest.ts";

/** What naming a post's speaker needs: who is asking and where. */
export interface PostSpeakerContext {
  env: GmAssistantEnv;
  /** The GM's own access token; every read carries it. */
  callerToken: string;
  /** The campaign the conversation belongs to. */
  campaignId: string;
  /**
   * The campaign's linked world id, or null. An NPC voice is only used
   * while it belongs to this world, so a speaker_npc_id left from a former
   * world is never named.
   */
  worldId: string | null;
  fetchImpl: UpstreamFetch;
}

/** The campaign's members, read once per turn. */
export interface SpeakerRoster {
  gmIds: Set<string>;
  playerNumber: Map<string, number>;
}

export interface SpeakerNames {
  /** The label for one post: a voice name, "GM" or "Player N". */
  speakerOf: (post: Record<string, unknown>) => string;
}

async function readRows(
  context: PostSpeakerContext,
  path: string,
): Promise<Array<Record<string, unknown>>> {
  const { status, rows } = await postgrest(
    context.env,
    context.callerToken,
    path,
    context.fetchImpl,
  );
  return status === 200 ? rows : [];
}

function idsOf(rows: Array<Record<string, unknown>>, column: string): string[] {
  return [
    ...new Set(
      rows
        .map((row) => row[column])
        .filter((id): id is string => typeof id === "string" && UUID_PATTERN.test(id)),
    ),
  ];
}

async function namesById(
  context: PostSpeakerContext,
  table: string,
  nameColumn: string,
  ids: string[],
  worldId?: string | null,
): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  if (ids.length === 0) return map;
  const worldFilter = worldId ? `&world_id=eq.${encodeURIComponent(worldId)}` : "";
  const rows = await readRows(
    context,
    `${table}?id=in.(${ids.map(encodeURIComponent).join(",")})&select=id,${nameColumn}${worldFilter}`,
  );
  for (const row of rows) {
    const name = row[nameColumn];
    if (typeof row.id === "string" && typeof name === "string" && name.trim()) {
      map.set(row.id, name.trim());
    }
  }
  return map;
}

/** Reads the campaign's roster once, for every post named in the turn. */
export async function readSpeakerRoster(
  context: PostSpeakerContext,
): Promise<SpeakerRoster> {
  const members = await readRows(
    context,
    `campaign_members?campaign_id=eq.${encodeURIComponent(context.campaignId)}&select=user_id,role&order=created_at.asc,user_id.asc`,
  );
  const gmIds = new Set<string>();
  const playerNumber = new Map<string, number>();
  for (const member of members) {
    if (typeof member.user_id !== "string") continue;
    if (member.role === "gm") gmIds.add(member.user_id);
    else if (!playerNumber.has(member.user_id)) {
      playerNumber.set(member.user_id, playerNumber.size + 1);
    }
  }
  return { gmIds, playerNumber };
}

/** Names the speaker of each of these posts, reading the voices they used. */
export async function postSpeakerNames(
  context: PostSpeakerContext,
  posts: Array<Record<string, unknown>>,
  roster: SpeakerRoster,
): Promise<SpeakerNames> {
  const [characters, npcs] = await Promise.all([
    namesById(context, "characters", "name", idsOf(posts, "speaker_character_id")),
    // An NPC voice is only used while it belongs to the campaign's current
    // world: after the world changes, older posts keep a speaker_npc_id
    // from the former world, and that name must not reach the model. When
    // there is no world, or the NPC is from another one, the name reads as
    // nothing and the speaker falls back to the neutral labels below.
    context.worldId
      ? namesById(context, "world_npcs", "name", idsOf(posts, "speaker_npc_id"), context.worldId)
      : Promise.resolve(new Map<string, string>()),
  ]);
  const { gmIds, playerNumber } = roster;
  return {
    speakerOf: (post: Record<string, unknown>): string => {
      const author = typeof post.author_id === "string" ? post.author_id : "";
      const isGm = gmIds.has(author);
      const voice =
        (typeof post.speaker_npc_id === "string" ? npcs.get(post.speaker_npc_id) : undefined) ??
        (typeof post.speaker_character_id === "string"
          ? characters.get(post.speaker_character_id)
          : undefined);
      if (voice) return isGm ? `${voice} (GM)` : voice;
      if (isGm) return "GM";
      const number = playerNumber.get(author);
      return number ? `Player ${number}` : "Someone";
    },
  };
}
