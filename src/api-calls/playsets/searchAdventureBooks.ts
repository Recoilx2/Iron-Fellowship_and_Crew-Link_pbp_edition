import { getSupabaseClient } from "config/supabase.config";
import { createApiFunction } from "api-calls/createApiFunction";
import { isRecord } from "functions/isRecord";

/**
 * The browser call for book search (#834, spec #708): names the
 * adventure, the query and the limit to `search_adventure_books`
 * and returns the hits in the server's rank order — book key,
 * section key, heading, level, rank and a plain-text snippet whose
 * matches are marked `[[like this]]` for the client to render
 * without raw HTML. The search runs with the signed-in GM's own
 * access (SECURITY INVOKER), so only the adventure's creator and
 * GMs of worlds linked to it ever get hits; the reader, the
 * builder (Spec 3) and the GM assistant (Spec 4) all call this
 * with the GM's token.
 */

/** One search hit: a section of one of the adventure's books. */
export interface AdventureBookSearchHit {
  bookKey: string;
  sectionKey: string;
  heading: string;
  level: number;
  rank: number;
  snippet: string;
}

function readHit(value: unknown): AdventureBookSearchHit | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  const { book_key, section_key, heading, level, rank, snippet } = value;
  if (
    typeof book_key !== "string" ||
    typeof section_key !== "string" ||
    typeof heading !== "string" ||
    typeof level !== "number" ||
    typeof rank !== "number" ||
    typeof snippet !== "string"
  ) {
    return undefined;
  }
  return {
    bookKey: book_key,
    sectionKey: section_key,
    heading,
    level,
    rank,
    snippet,
  };
}

const searchBooksRequest = createApiFunction<
  { playsetId: string; query: string; limit?: number },
  AdventureBookSearchHit[]
>(async (params) => {
  if (!params.playsetId) {
    throw new Error("An adventure is required to search its books.");
  }
  const query = params.query.trim();
  if (query.length === 0) {
    throw new Error("Enter some words to search the book for.");
  }
  // The server clamps too; clamping here keeps the caller's limit
  // in the same 1..50 fence the chat search uses.
  const limit =
    params.limit === undefined
      ? null
      : Math.max(1, Math.min(params.limit, 50));
  const { data, error } = await getSupabaseClient().rpc(
    "search_adventure_books",
    {
      p_playset_id: params.playsetId,
      p_query: query,
      p_limit: limit,
    }
  );
  if (error) {
    throw error;
  }
  if (!Array.isArray(data)) {
    throw new Error("The book search returned an unexpected result.");
  }
  const hits = data.map(readHit);
  if (hits.some((hit) => hit === undefined)) {
    throw new Error("The book search returned an unexpected result.");
  }
  return hits as AdventureBookSearchHit[];
}, "Failed to search the adventure's books.");

/**
 * Searches one adventure's book sections for the query, best match
 * first: a section whose heading matches outranks one that only
 * mentions the words in its text, and each snippet marks its
 * matches with `[[` and `]]`. A caller the row rules exclude —
 * a campaign's player, a stranger — gets no hits.
 */
export function searchAdventureBooks(params: {
  playsetId: string;
  query: string;
  limit?: number;
}): Promise<AdventureBookSearchHit[]> {
  return searchBooksRequest(params);
}
