import { expect, type Page } from "@playwright/test";
import {
  campaignUrl,
  signInAs,
  type E2EPerson,
  type StackConfig,
} from "./fixtures";

/**
 * The steps the GM assistant auto-apply and proposal specs share
 * (#989, spec #251): opening the assistant panel on a campaign,
 * putting the GM's approval mode on auto-apply, asking the assistant a
 * question in a new conversation, reading the proposals saved on a
 * campaign's conversations, and proving a created item on the campaign
 * screen that shows it. One copy here, so the specs cannot drift into
 * two versions of the same steps. Each caller passes its own GM and
 * campaign, so one spec's world never stands in for another's.
 */

/** One saved proposal row, as the GM reads it. */
export interface SavedAssistantProposal {
  kind: string;
  state: string;
  problem: string | null;
  proposal: unknown;
  applied_automatically: boolean;
}

/** Opens the assistant panel on a campaign. */
export async function openAssistantPanel(
  page: Page,
  config: StackConfig,
  gm: E2EPerson,
  campaignId: string
) {
  await signInAs(page, config, gm, campaignUrl(campaignId));
  await expect(
    page.getByRole("button", { name: "Assistant", exact: true })
  ).toBeVisible();
  await page.getByRole("button", { name: "Assistant", exact: true }).click();
  await expect(page.getByText("GM assistant")).toBeVisible();
}

/** Sets the GM's approval mode to auto-apply on the options screen. */
export async function enableAutoApply(
  page: Page,
  config: StackConfig,
  gm: E2EPerson,
  campaignId: string
) {
  await openAssistantPanel(page, config, gm, campaignId);
  await page.getByRole("tab", { name: "Options" }).click();
  await page.getByRole("radio", { name: "Auto-apply" }).click();
  // Wait until the mode lands on the GM's own settings row, so the
  // reply that follows is marked by a server that can read it.
  await expect
    .poll(
      async () => {
        const { data, error } = await gm.client
          .from("assistant_settings")
          .select("approval_mode")
          .eq("campaign_id", campaignId);
        if (error) throw error;
        return ((data ?? [])[0] as { approval_mode?: string } | undefined)
          ?.approval_mode;
      },
      { timeout: 15_000 }
    )
    .toBe("auto-apply");
  // Back to the panel's own Chat tab (not the campaign screen's).
  await page
    .getByTestId("assistant-dock")
    .getByRole("tab", { name: "Chat" })
    .click();
}

/**
 * Opens one of the campaign screen's section tabs as the GM and asserts
 * `text` is visible on it. The page must be on the campaign screen with
 * the assistant panel closed (after a reload). A created item is proved
 * by the screen that shows it, not by reading its row back through the
 * API (CODING_STANDARDS.md project rule; incidents #700/#678).
 */
export async function expectOnCampaignScreen(
  page: Page,
  tab: string,
  text: string
) {
  const sections = page.getByRole("tablist", { name: "Campaign sections" });
  await expect(
    sections.getByRole("tab", { name: tab, exact: true })
  ).toBeVisible();
  await sections.getByRole("tab", { name: tab, exact: true }).click();
  await expect(page.getByText(text).first()).toBeVisible();
}

/** Starts a new conversation and sends one message to the assistant. */
export async function askAssistant(page: Page, message: string) {
  await page.getByRole("button", { name: "New conversation" }).click();
  await page.getByPlaceholder(/Ask the assistant/).fill(message);
  await page.getByRole("button", { name: "Send to assistant" }).click();
}

/** The saved proposals on one campaign's conversations, as the GM reads them. */
export async function savedProposals(
  gm: E2EPerson,
  campaignId: string
): Promise<SavedAssistantProposal[]> {
  const { data: conversations, error: conversationsError } = await gm.client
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
    .select("kind,state,problem,proposal,applied_automatically")
    .in("message_id", messageIds);
  if (error) {
    throw new Error(`e2e: could not read proposals: ${error.message}`);
  }
  return (data ?? []) as SavedAssistantProposal[];
}
