/**
 * The invented campaign and world the GM assistant probe seeds (ticket
 * #415, spec #251): one GM, one guided campaign on a linked world, two
 * NPCs of that world, one channel and two of the players' posts in it.
 * Every name, place and line here is invented for the probe, so there is
 * no third-party text to licence and nothing copied from a published
 * game.
 *
 * One fixture, both modes: the stand-in run answers the assistant's
 * reads from these rows in-process, and a paid run inserts the same rows
 * into the local stack's database, so the two modes ask the model about
 * the same campaign. `GM_PLACEHOLDER` stands in for the signed-in GM's
 * id: a paid run only learns it when it creates the person, so every row
 * that names the GM is written with the placeholder and substituted at
 * seed time.
 */

/** The stand-in run's GM id; a paid run substitutes the person it creates. */
export const PROBE_GM_ID = "11111111-1111-4111-8111-111111111111";
export const PROBE_CAMPAIGN_ID = "22222222-2222-4222-8222-222222222222";
export const PROBE_CONVERSATION_ID = "33333333-3333-4333-8333-333333333333";
export const PROBE_WORLD_ID = "44444444-4444-4444-8444-444444444444";
export const PROBE_CHANNEL_ID = "55555555-5555-4555-8555-555555555555";
export const FERRY_NPC_ID = "66666666-6666-4666-8666-666666666661";
export const LIGHTHOUSE_NPC_ID = "66666666-6666-4666-8666-666666666662";
export const TAVERN_POST_IDS = [
  "77777777-7777-4777-8777-777777777771",
  "77777777-7777-4777-8777-777777777772",
] as const;

/** What a row naming the GM holds until a paid run knows the GM's id. */
export const GM_PLACEHOLDER = "__GM__";

/**
 * The NPC the lookup question must find by name: it is only in the
 * campaign's world, never in the pinned context (the probe pins none),
 * so a reply naming it proves the assistant read the world itself.
 */
export const FERRY_NPC_NAME = "Corvin Salt";

/** The ferry-keeper's recorded voice, as the world holds it. */
export const FERRY_NPC_VOICE =
  "Clipped and salt-worn: 'Tide's turning. Board now or swim, your " +
  "call.' Never finishes a sentence about the drowned.";

/**
 * The word the nudge answer must repeat from the players' posts: it is
 * invented and only appears in the two posts below, so an answer holding
 * it proves the assistant read them.
 */
export const NUDGE_WORD = "greyling";

/** The fixture's channel, as the read tool lists it. */
export const TAVERN_CHANNEL_NAME = "the Tavern";

/**
 * The person a paid run signs in as. The email carries a unique suffix
 * at seed time, so repeated runs on one stack never collide.
 */
export const PROBE_PERSON = {
  email: "gm-assistant-probe@example.test",
  password: "probe-person-password-415",
} as const;

/** The invented campaign and world, in the columns its tables hold. */
export interface CampaignWorldFixture {
  /** The signed-in GM, created by a paid run and fixed in a stand-in run. */
  person: { email: string; password: string };
  /** `campaigns`: a guided campaign linked to the world below. */
  campaign: Record<string, unknown>;
  /** `worlds`: the campaign's world, owned by the GM. */
  world: Record<string, unknown>;
  /** `campaign_members`: the GM's own roster row, which makes them a GM. */
  members: Array<Record<string, unknown>>;
  /** `world_npcs`: the ferry-keeper, and one NPC that is not one. */
  npcs: Array<Record<string, unknown>>;
  /** `chat_channels`: the one channel the players talk in. */
  channels: Array<Record<string, unknown>>;
  /** `chat_posts`: the players' two posts, holding the nudge word. */
  posts: Array<Record<string, unknown>>;
  /** `assistant_conversations`: the GM's conversation with the assistant. */
  conversation: Record<string, unknown>;
}

export const CAMPAIGN_WORLD_FIXTURE: CampaignWorldFixture = {
  person: { ...PROBE_PERSON },
  campaign: {
    id: PROBE_CAMPAIGN_ID,
    name: "The Drowned Causeway",
    type: "guided",
    world_id: PROBE_WORLD_ID,
    created_by: GM_PLACEHOLDER,
  },
  world: {
    id: PROBE_WORLD_ID,
    setting_key: "",
    name: "The Salt Reach",
    description:
      "A drowned coast of tidal causeways, lamp-posts and bells that " +
      "ring under the water at low tide.",
    owner_ids: [GM_PLACEHOLDER],
  },
  npcs: [
    {
      id: FERRY_NPC_ID,
      world_id: PROBE_WORLD_ID,
      name: FERRY_NPC_NAME,
      pronouns: "he/him",
      species: "human",
      voice: FERRY_NPC_VOICE,
      shared_with_players: true,
    },
    {
      id: LIGHTHOUSE_NPC_ID,
      world_id: PROBE_WORLD_ID,
      name: "Old Pell",
      pronouns: "they/them",
      species: "human",
      voice: "Slow, and fond of saying nothing at all.",
      shared_with_players: true,
    },
  ],
  members: [
    {
      campaign_id: PROBE_CAMPAIGN_ID,
      user_id: GM_PLACEHOLDER,
      role: "gm",
    },
  ],
  channels: [
    {
      id: PROBE_CHANNEL_ID,
      campaign_id: PROBE_CAMPAIGN_ID,
      name: TAVERN_CHANNEL_NAME,
      kind: "IC",
    },
  ],
  posts: [
    {
      id: TAVERN_POST_IDS[0],
      channel_id: PROBE_CHANNEL_ID,
      author_id: GM_PLACEHOLDER,
      text:
        "We lit the lamp on the causeway and waited, and the greyling " +
        "tide came anyway.",
      created_at: "2026-12-01T20:00:00+00:00",
    },
    {
      id: TAVERN_POST_IDS[1],
      channel_id: PROBE_CHANNEL_ID,
      author_id: GM_PLACEHOLDER,
      text:
        "If the ferryman will not cross tonight, we swim. I say we ask " +
        "him first, greylings or no greylings.",
      created_at: "2026-12-01T20:05:00+00:00",
    },
  ],
  conversation: {
    id: PROBE_CONVERSATION_ID,
    campaign_id: PROBE_CAMPAIGN_ID,
    owner_id: GM_PLACEHOLDER,
  },
};

/**
 * The fixture's rows by table name, with `GM_PLACEHOLDER` replaced by
 * the GM's id: the shape both the in-process fake and a paid run's
 * inserts read. Only the tables the probe seeds; the assistant's own
 * settings row is written separately, because a paid run writes the
 * model it was told to use there.
 */
export function fixtureTables(
  fixture: CampaignWorldFixture = CAMPAIGN_WORLD_FIXTURE,
  gmId: string = PROBE_GM_ID,
): Record<string, Array<Record<string, unknown>>> {
  const tables: Record<string, Array<Record<string, unknown>>> = {
    campaigns: [fixture.campaign],
    worlds: [fixture.world],
    campaign_members: fixture.members,
    world_npcs: fixture.npcs,
    chat_channels: fixture.channels,
    chat_posts: fixture.posts,
    assistant_conversations: [fixture.conversation],
    assistant_messages: [],
    assistant_settings: [],
    assistant_proposals: [],
  };
  return substituteGm(tables, gmId) as Record<
    string,
    Array<Record<string, unknown>>
  >;
}

/**
 * Replaces every `GM_PLACEHOLDER` with `gmId`, in strings and in the
 * arrays of strings a row may hold (`owner_ids`). Anything else is
 * copied as it is.
 */
function substituteGm(value: unknown, gmId: string): unknown {
  if (value === GM_PLACEHOLDER) return gmId;
  if (Array.isArray(value)) return value.map((entry) => substituteGm(entry, gmId));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      out[key] = substituteGm(entry, gmId);
    }
    return out;
  }
  return value;
}
