import { test } from "./test";
import {
  adminClient,
  createPerson,
  deletePerson,
  resolveEnvFile,
  stackConfig,
  type E2EPerson,
  type StackConfig,
} from "./fixtures";
import {
  startFakeAssistantUpstream,
  type FakeAssistantUpstream,
} from "../src/api-calls/testing/fakeAssistantUpstream";
import {
  detectComposeProject,
  readEnvFile,
  recreateFunctionsContainer,
  waitForFunctionsReady,
  type ComposeTarget,
} from "../src/api-calls/testing/liveFunctions";

/**
 * The shared fake-assistant setup for the builder specs (ticket
 * #1296): the specs that point the stack's functions container at
 * the stand-in model server used to repeat the same
 * beforeAll/afterAll/afterEach block, differing only in the person
 * tag, the stand-in's port and key, and the adventure they seed.
 * This helper registers those hooks once -- call it inside the
 * spec's `test.describe`, then read the seeded people and ids from
 * the returned state. `seedExtra` runs after the shared playset and
 * its two NPCs are inserted and before the stand-in is wired in, so
 * a spec can add its own rows without reordering the setup.
 *
 * Nothing here may skip: setup throws without a running stack copy.
 * The copy's name is fixed by the copy flow, so stale copies are
 * cleared first, and each test's copy (recorded in `state.copyId`)
 * is deleted after it.
 */

export interface FakeAssistantSpecState {
  config: StackConfig;
  creator: E2EPerson;
  playsetId: string;
  copyId: string;
  fake: FakeAssistantUpstream | null;
}

export interface FakeAssistantSpecOptions {
  /** The creator person's tag, unique to the calling spec. */
  personTag: string;
  /** The stand-in model server's port. */
  port: number;
  /** The API key the functions container is recreated with. */
  apiKey: string;
  /** The seeded adventure's name. */
  adventureName: string;
  /** Extra rows to seed after the shared playset and NPCs. */
  seedExtra?: (state: FakeAssistantSpecState) => Promise<void>;
}

export function fakeAssistantSpec(
  options: FakeAssistantSpecOptions
): FakeAssistantSpecState {
  const state: FakeAssistantSpecState = {
    config: undefined as unknown as StackConfig,
    creator: undefined as unknown as E2EPerson,
    playsetId: "",
    copyId: "",
    fake: null,
  };
  let functionsBase = "";
  let target: ComposeTarget | null = null;
  let configured = false;

  test.beforeAll(async () => {
    state.config = stackConfig();
    functionsBase = `${state.config.url.replace(/\/+$/, "")}/functions/v1`;
    const envFile = resolveEnvFile(process.env.ENV_FILE ?? ".env.live");
    const vars = readEnvFile(envFile);
    if ((vars.GM_ASSISTANT_ENDPOINT ?? "").trim() !== "") {
      throw new Error(
        "e2e: GM_ASSISTANT_ENDPOINT must be blank in the copy env file so the builder starts from the pristine stack"
      );
    }
    await adminClient(state.config)
      .from("rulesets")
      .delete()
      .eq("name", "Copy of Starforged");
    state.creator = await createPerson(state.config, options.personTag);

    const playset = await state.creator.client
      .from("playsets")
      .insert({ name: options.adventureName, creator: state.creator.userId })
      .select("id")
      .single();
    if (playset.error || !playset.data) {
      throw new Error(
        `e2e: could not insert the playset: ${playset.error?.message}`
      );
    }
    state.playsetId = playset.data.id;

    for (const name of ["Harbour master Ilse", "Old Tam"]) {
      const npc = await state.creator.client.from("playset_npcs").insert({
        playset_id: state.playsetId,
        name,
        shared_with_players: false,
        image_filenames: [],
      });
      if (npc.error) {
        throw new Error(`e2e: could not insert the NPC: ${npc.error.message}`);
      }
    }

    if (options.seedExtra) {
      await options.seedExtra(state);
    }

    target = detectComposeProject(envFile);
    state.fake = await startFakeAssistantUpstream(options.port);
    recreateFunctionsContainer(target, {
      GM_ASSISTANT_ENDPOINT: state.fake.containerUrl,
      GM_ASSISTANT_API_KEY: options.apiKey,
      GM_ASSISTANT_ALLOWED_MODELS: "",
    });
    await waitForFunctionsReady(functionsBase);
    configured = true;
  });

  test.afterAll(async () => {
    try {
      if (target && configured) {
        recreateFunctionsContainer(target, {});
        await waitForFunctionsReady(functionsBase).catch(() => undefined);
      }
    } finally {
      await state.fake?.close().catch(() => undefined);
      state.fake = null;
      if (state.playsetId) {
        await adminClient(state.config)
          .from("playsets")
          .delete()
          .eq("id", state.playsetId)
          .then(() => undefined, () => undefined);
      }
      await adminClient(state.config)
        .from("rulesets")
        .delete()
        .eq("name", "Copy of Starforged")
        .then(() => undefined, () => undefined);
      if (state.creator) {
        await deletePerson(state.config, state.creator.userId).catch(
          () => undefined
        );
      }
    }
  });

  // Each ruleset test's copy goes afterwards (cascading to its
  // conversations), so the fixed copy name holds one copy at a time.
  test.afterEach(async () => {
    if (!state.copyId) {
      return;
    }
    const id = state.copyId;
    state.copyId = "";
    await adminClient(state.config)
      .from("rulesets")
      .delete()
      .eq("id", id)
      .then(
        () => undefined,
        () => undefined
      );
  });

  return state;
}
