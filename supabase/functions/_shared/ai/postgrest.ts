/**
 * Every database read and write of the AI functions goes through
 * PostgREST with the caller's JWT (spec #10), so the row-level security
 * rules stay the only gate; the service role is never used. Split out of
 * the GM assistant's `handler.ts` (ticket #151) and moved here (ticket
 * #312) so the builder reads and writes the same way. Only the PostgREST
 * base URL and anon key are needed, so any function's env object
 * carrying them passes straight in.
 */
import type { UpstreamFetch } from "./upstream.ts";

export interface PostgrestOptions {
  method?: string;
  body?: unknown;
  prefer?: string;
}

/** The PostgREST settings every AI function's env carries. */
export interface PostgrestConfig {
  supabaseUrl: string;
  anonKey: string;
}

export async function postgrest(
  env: PostgrestConfig,
  callerToken: string,
  path: string,
  fetchImpl: UpstreamFetch,
  options?: PostgrestOptions,
): Promise<{ status: number; rows: Array<Record<string, unknown>> }> {
  const headers = new Headers();
  headers.set("apikey", env.anonKey);
  headers.set("Authorization", `Bearer ${callerToken}`);
  if (options?.body !== undefined) {
    headers.set("Content-Type", "application/json");
  }
  if (options?.prefer) headers.set("Prefer", options.prefer);
  const response = await fetchImpl(
    `${env.supabaseUrl.replace(/\/+$/, "")}/rest/v1/${path}`,
    {
      method: options?.method ?? "GET",
      headers,
      body: options?.body === undefined ? undefined : JSON.stringify(options.body),
    },
  );
  const text = await response.text();
  let rows: Array<Record<string, unknown>> = [];
  if (text) {
    try {
      const parsed: unknown = JSON.parse(text);
      rows = Array.isArray(parsed)
        ? (parsed as Array<Record<string, unknown>>)
        : [];
    } catch {
      rows = [];
    }
  }
  return { status: response.status, rows };
}
