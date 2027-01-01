import { getSupabaseClient } from "config/supabase.config";

/**
 * One source book of an adventure as the adventure page lists it
 * (#848, spec #708): its key, its title, how many sections it was split
 * into and how many bytes of Markdown it holds.
 */
export interface PlaysetBookView {
  id: string;
  key: string;
  title: string;
  sectionCount: number;
  sizeBytes: number;
}

interface BookRow {
  id: string;
  key: string;
  title: string;
  size_bytes: number;
}

function readBookRow(value: unknown): BookRow | undefined {
  if (typeof value !== "object" || value === null) {
    return undefined;
  }
  const row = value as Record<string, unknown>;
  if (
    typeof row.id !== "string" ||
    typeof row.key !== "string" ||
    typeof row.title !== "string" ||
    typeof row.size_bytes !== "number"
  ) {
    return undefined;
  }
  return {
    id: row.id,
    key: row.key,
    title: row.title,
    size_bytes: row.size_bytes,
  };
}

/**
 * Every source book of one adventure in its order, each with its
 * section count (#848). Section counts come from the adventure's own
 * section rows in one read, so the list needs no per-book request. The
 * row rules let the adventure's creator read its books, and a GM of a
 * world whose adventure link names the adventure; anyone else reads an
 * empty list. A failed read rejects: callers must not mistake a failure
 * for an adventure with no books.
 */
export async function listPlaysetBooks(params: {
  playsetId: string;
}): Promise<PlaysetBookView[]> {
  const client = getSupabaseClient();
  const { data: bookData, error: bookError } = await client
    .from("playset_books")
    .select("id, key, title, size_bytes")
    .eq("playset_id", params.playsetId)
    .order("sort_order", { ascending: true })
    .order("created_at", { ascending: true });
  if (bookError) {
    throw new Error(`playset_books request failed: ${bookError.message}`);
  }
  const books = (bookData ?? [])
    .map(readBookRow)
    .filter((row): row is BookRow => row !== undefined);
  if (books.length === 0) {
    return [];
  }

  const { data: sectionData, error: sectionError } = await client
    .from("playset_book_sections")
    .select("book_id")
    .in(
      "book_id",
      books.map((book) => book.id)
    );
  if (sectionError) {
    throw new Error(
      `playset_book_sections request failed: ${sectionError.message}`
    );
  }
  const sectionCounts = new Map<string, number>();
  for (const row of (sectionData ?? []) as Array<{ book_id?: unknown }>) {
    if (typeof row.book_id !== "string") {
      continue;
    }
    sectionCounts.set(row.book_id, (sectionCounts.get(row.book_id) ?? 0) + 1);
  }

  return books.map((book) => ({
    id: book.id,
    key: book.key,
    title: book.title,
    sectionCount: sectionCounts.get(book.id) ?? 0,
    sizeBytes: book.size_bytes,
  }));
}
