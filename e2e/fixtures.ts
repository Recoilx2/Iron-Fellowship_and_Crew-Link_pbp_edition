import { basename, dirname, isAbsolute, resolve } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { TiptapTransformer } from "@hocuspocus/transformer";
import * as Y from "yjs";
import {
  createClient,
  type Session,
  type SupabaseClient,
} from "@supabase/supabase-js";
import { decodeNoteText } from "../src/api-calls/notes/noteText";
import { specFileCreatesRulesets } from "./specGroups";

/**
 * Browser-test setup for the campaign screen (spec #9).
 *
 * People are created with the service key through the Auth Admin API with
 * confirmed emails -- the same pattern as
 * src/api-calls/testing/liveHarness.ts -- so no mail server is involved.
 * Each person gets their own anon-key client, and the browser is signed in
 * by storing that person's session in localStorage under the app's Supabase
 * storage key before navigating, exactly as the site's own client persists
 * it. Tests never skip: missing stack variables throw, so a misconfigured
 * run fails instead of passing silently.
 */

export interface StackConfig {
  url: string;
  anonKey: string;
  serviceRoleKey: string;
}

export function stackConfig(): StackConfig {
  const url = process.env.SUPABASE_URL;
  const anonKey = process.env.SUPABASE_ANON_KEY;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !anonKey || !serviceRoleKey) {
    throw new Error(
      "e2e: SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY " +
        "must be set (supabase/tests/e2e.sh exports them from the env file)."
    );
  }
  return { url, anonKey, serviceRoleKey };
}

/**
 * The localStorage key the site's Supabase client persists its session
 * under. supabase-js derives it from the connection URL's hostname
 * (`sb-<first hostname label>-auth-token`); for the local stack that is
 * `sb-localhost-auth-token`.
 */
export function storageKeyFor(supabaseUrl: string): string {
  return `sb-${new URL(supabaseUrl).hostname.split(".")[0]}-auth-token`;
}

/**
 * Where the stack copy's env file is. Playwright runs from the repo
 * root while `ENV_FILE` is written for `supabase/` (which `e2e.sh`
 * enforces and absolutizes before exporting): anchor a relative value
 * at the `supabase/` dir beside the `e2e/` dir instead of the test
 * runner's working directory, so the lookup works from anywhere.
 */
export function resolveEnvFile(value: string): string {
  if (isAbsolute(value)) {
    return value;
  }
  return resolve(dirname(__dirname), "supabase", basename(value));
}

export function adminClient(config: StackConfig): SupabaseClient {
  return createClient(config.url, config.serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

function personClient(config: StackConfig): SupabaseClient {
  return createClient(config.url, config.anonKey, {
    auth: { persistSession: false, autoRefreshToken: true },
  });
}

export interface E2EPerson {
  tag: string;
  email: string;
  userId: string;
  session: Session;
  client: SupabaseClient;
}

function randomToken(): string {
  return crypto.randomUUID().replace(/-/g, "");
}

export async function createPerson(
  config: StackConfig,
  tag: string
): Promise<E2EPerson> {
  const email = `${tag}-${Date.now()}-${randomToken().slice(0, 8)}@example.com`;
  const password = `pw-${randomToken()}`;
  const { data, error } = await adminClient(config).auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { display_name: tag },
  });
  if (error || !data.user) {
    throw new Error(`e2e: could not create ${tag}: ${error?.message}`);
  }
  const client = personClient(config);
  const { error: signInError } = await client.auth.signInWithPassword({
    email,
    password,
  });
  if (signInError) {
    throw new Error(`e2e: could not sign in ${tag}: ${signInError.message}`);
  }
  const { data: sessionData, error: sessionError } =
    await client.auth.getSession();
  if (sessionError || !sessionData.session) {
    throw new Error(`e2e: no session for ${tag}: ${sessionError?.message}`);
  }
  return {
    tag,
    email,
    userId: data.user.id,
    session: sessionData.session,
    client,
  };
}

/**
 * Clears the rulesets named `name` that no running spec can still be
 * using: rows whose creator is gone (deleting a person leaves
 * `creator` null) and rows the given people made. The copy flow fixes
 * a copy's name ("Copy of Starforged"), and specs run in parallel on
 * one stack copy (#1380), so clearing by name alone would delete
 * another spec's live copy mid-test. Errors are not thrown: this is
 * cleanup, and a stale copy only ever shows up as a duplicate heading;
 * a failed delete is logged.
 */
export async function clearRulesetCopies(
  config: StackConfig,
  name: string,
  creatorIds: string[] = []
): Promise<void> {
  const mine = ["creator.is.null", ...creatorIds.map((id) => `creator.eq.${id}`)];
  const { error } = await adminClient(config)
    .from("rulesets")
    .delete()
    .eq("name", name)
    .or(mine.join(","));
  if (error) {
    console.warn(`e2e: could not clear the stale "${name}" rulesets: ${error.message}`);
  }
}

/**
 * How long a person who made rulesets outlives them (ms). A page that
 * lists rulesets reads each creator's profile a moment after the list,
 * and specs run in parallel (#1380), so a creator deleted in between
 * leaves that page's profile read unanswered (a 406 the console guard
 * of ticket #532 rightly refuses). `deletePerson` clears the person's
 * rulesets' creator link first (what deleting the person does to them
 * anyway) and then waits this long: a list read before that reads its
 * profiles within a second or so, so a few seconds between the two
 * cannot overlap. (Leaving the link to clear with the person would make
 * the row's creator and the profile disappear together.)
 */
const RULESET_CREATOR_SETTLE_MS = 3000;

async function currentSpecCreatesRulesets(): Promise<boolean> {
  try {
    return specFileCreatesRulesets(test.info().file);
  } catch {
    return false;
  }
}

export async function deletePerson(
  config: StackConfig,
  userId: string
): Promise<void> {
  if (await currentSpecCreatesRulesets()) {
    // Orphan the person's rulesets first, as deleting the person would
    // (the row stays, its creator link clears, #305), so a page that
    // lists them stops asking for a creator's profile before the
    // profile goes. Failing here leaves today's behaviour, and says so.
    // supabase-js answers with { error } instead of rejecting, so the
    // answer is read: cleanup still goes on, but the failure is in the log.
    const { error: orphanError } = await adminClient(config)
      .from("rulesets")
      .update({ creator: null })
      .eq("creator", userId);
    if (orphanError) {
      console.warn(
        `e2e: could not clear the creator link of ${userId}'s rulesets before deleting them: ${orphanError.message}`
      );
    }
    await new Promise((done) => setTimeout(done, RULESET_CREATOR_SETTLE_MS));
  }
  const { error } = await adminClient(config).auth.admin.deleteUser(userId);
  if (error) {
    throw new Error(`e2e: could not delete test person: ${error.message}`);
  }
}

/**
 * Creates a campaign as the person, the way the app does (the
 * create_campaign function bootstraps the founder's roster row), and
 * returns its id.
 */
export async function createCampaignAs(
  person: E2EPerson,
  name: string,
  // Guided by default; guided and co-op founders are both GMs, and a solo
  // founder is a player.
  ctype = "guided",
  // The campaign's ruleset catalogue id; omitted keeps the function's
  // default.
  rulesetId?: string
): Promise<string> {
  const { data, error } = await person.client.rpc("create_campaign", {
    cname: name,
    ctype,
    ...(rulesetId ? { cruleset: rulesetId } : {}),
  });
  if (error || !data) {
    throw new Error(`e2e: could not create campaign: ${error?.message}`);
  }
  const id = Array.isArray(data) ? data[0] : data;
  if (typeof id !== "string" || id.length === 0) {
    throw new Error("e2e: could not create campaign: empty id");
  }
  return id;
}

/**
 * Joins a campaign as the person through the invite-link function, so the
 * roster row is created exactly as it is for a real invitee.
 */
export async function joinCampaignAs(
  person: E2EPerson,
  campaignId: string
): Promise<void> {
  const { error } = await person.client.rpc("join_campaign", {
    cid: campaignId,
  });
  if (error) {
    throw new Error(`e2e: could not join campaign: ${error.message}`);
  }
}

export async function deleteCampaignAsAdmin(
  config: StackConfig,
  campaignId: string
): Promise<void> {
  const { error } = await adminClient(config)
    .from("campaigns")
    .delete()
    .eq("id", campaignId);
  if (error) {
    throw new Error(`e2e: could not delete campaign: ${error.message}`);
  }
}

export function campaignUrl(campaignId: string): string {
  return `/campaigns/${campaignId}`;
}

/**
 * Signs the browser in as the person by storing their session where the
 * site's own Supabase client persists it, then navigating to `target`.
 * The first navigation only establishes the site origin; an unauthenticated
 * visit lands on the login page, which shares the origin, so the stored
 * session is picked up on the second navigation.
 */
export async function signInAs(
  page: Page,
  config: StackConfig,
  person: E2EPerson,
  target: string
): Promise<void> {
  await page.goto("/");
  await page.evaluate(
    ([key, value]: string[]) => window.localStorage.setItem(key, value),
    [storageKeyFor(config.url), JSON.stringify(person.session)]
  );
  await page.goto(target);
}

/**
 * A named saved copy: its note kind and id (the world id for a world
 * description). Mirrors the Note document module's `NoteRef` kinds
 * without importing that module into the browser-test program.
 */
export interface SavedNoteRef {
  kind: "character" | "campaign" | "world" | "worldDescription";
  id: string;
}

/**
 * Waits until a note's saved copy reads as `expectedText`, for any note
 * kind: character, campaign and world notes from their contents rows,
 * a world description from the world row. The note server persists its
 * copy up to 10 seconds after an edit, so a reload or a second page
 * opened right after typing can re-seed the old text; browser specs
 * poll the saved copy here first (incident: PR #467 review).
 */
export async function waitForSavedNoteText(
  client: SupabaseClient,
  ref: SavedNoteRef,
  expectedText: string
): Promise<void> {
  const savedText = async (): Promise<string> => {
    let content: unknown;
    if (ref.kind === "worldDescription") {
      const { data, error } = await client
        .from("worlds")
        .select("description")
        .eq("id", ref.id);
      expect(error).toBeNull();
      content = (data?.[0] as { description?: unknown } | undefined)
        ?.description;
    } else {
      let table: string;
      switch (ref.kind) {
        case "character":
          table = "character_note_contents";
          break;
        case "campaign":
          table = "campaign_note_contents";
          break;
        case "world":
          table = "world_note_contents";
          break;
        default:
          throw new Error(`e2e: unknown note kind ${(ref as SavedNoteRef).kind}`);
      }
      const { data, error } = await client
        .from(table)
        .select("content")
        .eq("note_id", ref.id);
      expect(error).toBeNull();
      content = (data?.[0] as { content?: unknown } | undefined)?.content;
    }
    if (typeof content !== "string") {
      return "";
    }
    return decodeNoteText(content)
      .split("\n")
      .filter((line) => line.trim().length > 0)
      .join("\n");
  };
  await expect.poll(savedText, { timeout: 30000 }).toBe(expectedText);
}

/** Base64 Yjs bytes for one paragraph (one italic word when named), as a note content row stores them. */
export function noteContentBase64(text: string, italicWord?: string): string {
  const content: Array<Record<string, unknown>> = italicWord
    ? [
        { type: "text", text: `${text} with ` },
        {
          type: "text",
          text: italicWord,
          marks: [{ type: "italic" }],
        },
        { type: "text", text: " aboard." },
      ]
    : [{ type: "text", text }];
  const pmJson: Record<string, unknown> = {
    type: "doc",
    content: [{ type: "paragraph", content }],
  };
  const doc = TiptapTransformer.toYdoc(pmJson, "default");
  return Buffer.from(Y.encodeStateAsUpdate(doc)).toString("base64");
}
