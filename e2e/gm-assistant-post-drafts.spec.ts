import { test, expect } from "./test";
import type { Page } from "@playwright/test";
import {
  campaignUrl,
  createCampaignAs,
  createPerson,
  deleteCampaignAsAdmin,
  deletePerson,
  resolveEnvFile,
  signInAs,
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
 * GM assistant post draft cards (#409, spec #251): the GM opens the
 * assistant from the campaign screen, the stand-in model drafts a post
 * for one of the campaign's channels with a draft_channel_post call,
 * and the draft shows as a card naming the channel. Send to composer
 * puts the text in that channel's composer, unsent — the channel opens
 * and its composer holds the draft — and no post appears in any
 * channel's feed; the assistant never posts. Dismiss adds nothing.
 * After a reload each card still shows its saved state, Sent or
 * Dismissed.
 *
 * The fake OpenAI-compatible server stands in for the model (the same
 * pattern as the other gm-assistant specs): the spec points the stack's
 * functions container at it over host.docker.internal, then restores
 * the pristine config, so the run never touches a real provider.
 * Nothing here may skip: setup throws without a running stack copy.
 */

const FAKE_PORT = Number(process.env.E2E_FAKE_LLM_PORT ?? 4035);
const TEST_API_KEY = "sk-e2e-gm-assistant-post-drafts-key-001";
const stamp = Date.now();
const campaignName = `E2E Assistant Post Drafts ${stamp}`;
const draftText = `E2E draft ${stamp} what do you make of the keeper's offer`;
const dismissedDraftText = `E2E dismissed draft ${stamp} a post nobody sends`;

test.describe("gm assistant post draft cards", () => {
  let config: StackConfig;
  let functionsBase: string;
  let target: ComposeTarget | null = null;
  let configured = false;
  let fake: FakeAssistantUpstream | null = null;
  let gm: E2EPerson;
  let people: E2EPerson[] = [];
  let campaignId: string;
  /** The campaign's OOC channel: not the starting IC channel that opens first. */
  let oocChannel: { id: string; name: string };

  test.beforeAll(async () => {
    config = stackConfig();
    functionsBase = `${config.url.replace(/\/+$/, "")}/functions/v1`;
    const envFile = resolveEnvFile(process.env.ENV_FILE ?? ".env.live");
    const vars = readEnvFile(envFile);
    if ((vars.GM_ASSISTANT_ENDPOINT ?? "").trim() !== "") {
      throw new Error(
        "e2e: GM_ASSISTANT_ENDPOINT must be blank in the copy env file so the panel starts from the pristine stack"
      );
    }
    gm = await createPerson(config, "e2e-assistant-post-drafts-gm");
    people = [gm];
    campaignId = await createCampaignAs(gm, campaignName, "co-op");

    // The campaign's starting channels: "In character" opens first, so
    // the draft targets "Out of character" to prove Send to composer
    // fills the channel the draft names, not whichever channel happens
    // to be open.
    const { data: channels, error: channelsError } = await gm.client
      .from("chat_channels")
      .select("id,name,kind")
      .eq("campaign_id", campaignId);
    if (channelsError) {
      throw new Error(`e2e: could not read channels: ${channelsError.message}`);
    }
    const ooc = (channels ?? []).find(
      (row) => (row as { kind: string }).kind === "OOC"
    ) as { id: string; name: string } | undefined;
    if (!ooc) {
      throw new Error("e2e: the campaign has no OOC channel to draft for");
    }
    oocChannel = ooc;

    target = detectComposeProject(envFile);
    fake = await startFakeAssistantUpstream(FAKE_PORT);
    recreateFunctionsContainer(target, {
      GM_ASSISTANT_ENDPOINT: fake.containerUrl,
      GM_ASSISTANT_API_KEY: TEST_API_KEY,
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
      await fake?.close().catch(() => undefined);
      fake = null;
      if (campaignId) {
        await deleteCampaignAsAdmin(config, campaignId).catch(() => undefined);
      }
      await Promise.all(
        people.map((person) =>
          deletePerson(config, person.userId).catch(() => undefined)
        )
      );
      people = [];
    }
  });

  /** Opens the assistant panel on the campaign and starts a conversation. */
  async function openAssistant(page: Page) {
    await signInAs(page, config, gm, campaignUrl(campaignId));
    await expect(
      page.getByRole("button", { name: "Assistant", exact: true })
    ).toBeVisible();
    await page.getByRole("button", { name: "Assistant", exact: true }).click();
    await expect(page.getByText("GM assistant")).toBeVisible();
    await page.getByRole("button", { name: "New conversation" }).click();
  }

  /** Sends one message to the assistant and waits for the reply. */
  async function sendToAssistant(page: Page, message: string) {
    await page.getByPlaceholder(/Ask the assistant/).fill(message);
    await page.getByRole("button", { name: "Send to assistant" }).click();
  }

  /** The saved proposals on the campaign's conversations, as the GM reads them. */
  async function savedProposals() {
    const { data: conversations, error: conversationsError } =
      await gm.client
        .from("assistant_conversations")
        .select("id")
        .eq("campaign_id", campaignId);
    if (conversationsError) {
      throw new Error(
        `e2e: could not read conversations: ${conversationsError.message}`
      );
    }
    const conversationIds = (conversations ?? []).map(
      (row) => (row as { id: string }).id
    );
    if (conversationIds.length === 0) {
      return [];
    }
    const { data: messages, error: messagesError } = await gm.client
      .from("assistant_messages")
      .select("id")
      .in("conversation_id", conversationIds);
    if (messagesError) {
      throw new Error(`e2e: could not read messages: ${messagesError.message}`);
    }
    const messageIds = (messages ?? []).map((row) => (row as { id: string }).id);
    if (messageIds.length === 0) {
      return [];
    }
    const { data, error } = await gm.client
      .from("assistant_proposals")
      .select("kind,state,problem,proposal")
      .in("message_id", messageIds);
    if (error) {
      throw new Error(`e2e: could not read proposals: ${error.message}`);
    }
    return (data ?? []) as Array<{
      kind: string;
      state: string;
      problem: string | null;
      proposal: unknown;
    }>;
  }

  /** True when any of the campaign's channels holds a post carrying `text`. */
  async function anyChannelPostCarries(text: string): Promise<boolean> {
    const { data: channels, error: channelsError } = await gm.client
      .from("chat_channels")
      .select("id")
      .eq("campaign_id", campaignId);
    expect(channelsError).toBeNull();
    const ids = ((channels ?? []) as Array<{ id: string }>).map(
      (channel) => channel.id
    );
    expect(ids.length).toBeGreaterThan(0);
    const { data: posts, error: postsError } = await gm.client
      .from("chat_posts")
      .select("text")
      .in("channel_id", ids);
    expect(postsError).toBeNull();
    return ((posts ?? []) as Array<{ text: string | null }>).some((post) =>
      (post.text ?? "").includes(text)
    );
  }

  test("Send to composer fills the drafted channel's composer and no post appears in the feed", async ({
    page,
  }) => {
    if (!fake) {
      throw new Error("e2e: stand-in model server is not running");
    }
    // The stand-in drafts one post for the OOC channel.
    fake.chunks = ["Here is a draft."];
    fake.toolCalls = [
      {
        index: 0,
        name: "draft_channel_post",
        arguments: { channel: oocChannel.name, text: draftText },
      },
    ];

    await openAssistant(page);
    await sendToAssistant(page, "draft a post for the out of character channel");

    // The draft shows as a card naming the channel, with the text.
    const card = page
      .getByRole("region", { name: "Assistant proposal" })
      .filter({ hasText: draftText });
    await expect(card).toBeVisible();
    await expect(card).toContainText(oocChannel.name);
    await expect(card).toContainText(draftText);

    // Send to composer fills that channel's composer, unsent: the OOC
    // channel opens (it is not the starting IC channel) and its
    // composer holds the drafted text.
    await card.getByRole("button", { name: "Send draft to composer" }).click();
    const composer = page.getByRole("textbox", {
      name: `Post in # ${oocChannel.name}`,
    });
    await expect(composer).toHaveValue(draftText);
    await expect(card).toContainText("Sent");

    // The draft is saved sent on its reply.
    await expect
      .poll(
        async () =>
          (await savedProposals()).filter(
            (row) =>
              row.kind === "post-draft" &&
              row.state === "sent" &&
              JSON.stringify(row.proposal).includes(draftText)
          ).length,
        { timeout: 30_000 }
      )
      .toBe(1);

    // Filling the composer posts nothing: no post in any of the
    // campaign's channels carries the draft.
    expect(await anyChannelPostCarries(draftText)).toBe(false);

    // After a reload the card still shows Sent, with no buttons.
    await page.reload();
    await expect(
      page.getByRole("button", { name: "Assistant", exact: true })
    ).toBeVisible();
    await page.getByRole("button", { name: "Assistant", exact: true }).click();
    await expect(page.getByText("GM assistant")).toBeVisible();
    const reloadedCard = page
      .getByRole("region", { name: "Assistant proposal" })
      .filter({ hasText: draftText });
    await expect(reloadedCard).toContainText("Sent");
    await expect(
      reloadedCard.getByRole("button", { name: "Send draft to composer" })
    ).toHaveCount(0);
    await expect(
      reloadedCard.getByRole("button", { name: "Dismiss proposal" })
    ).toHaveCount(0);
    expect(await anyChannelPostCarries(draftText)).toBe(false);
  });

  test("a dismissed draft stays dismissed after a reload and fills no composer", async ({
    page,
  }) => {
    if (!fake) {
      throw new Error("e2e: stand-in model server is not running");
    }
    fake.chunks = [];
    fake.toolCalls = [
      {
        index: 0,
        name: "draft_channel_post",
        arguments: { channel: oocChannel.name, text: dismissedDraftText },
      },
    ];

    await openAssistant(page);
    await sendToAssistant(page, "draft another post");

    const card = page
      .getByRole("region", { name: "Assistant proposal" })
      .filter({ hasText: dismissedDraftText });
    await expect(card).toBeVisible();
    await card.getByRole("button", { name: "Dismiss proposal" }).click();
    await expect(card).toContainText("Dismissed");

    // The dismissal is saved; no composer was filled and no post exists.
    await expect
      .poll(
        async () =>
          (await savedProposals()).filter(
            (row) =>
              row.state === "dismissed" &&
              JSON.stringify(row.proposal).includes(dismissedDraftText)
          ).length,
        { timeout: 30_000 }
      )
      .toBe(1);
    expect(await anyChannelPostCarries(dismissedDraftText)).toBe(false);

    // After a reload the card still shows Dismissed, with no buttons.
    await page.reload();
    await expect(
      page.getByRole("button", { name: "Assistant", exact: true })
    ).toBeVisible();
    await page.getByRole("button", { name: "Assistant", exact: true }).click();
    await expect(page.getByText("GM assistant")).toBeVisible();
    const reloadedCard = page
      .getByRole("region", { name: "Assistant proposal" })
      .filter({ hasText: dismissedDraftText });
    await expect(reloadedCard).toContainText("Dismissed");
    await expect(
      reloadedCard.getByRole("button", { name: "Send draft to composer" })
    ).toHaveCount(0);
    await expect(
      reloadedCard.getByRole("button", { name: "Dismiss proposal" })
    ).toHaveCount(0);
    expect(await anyChannelPostCarries(dismissedDraftText)).toBe(false);
  });
});
