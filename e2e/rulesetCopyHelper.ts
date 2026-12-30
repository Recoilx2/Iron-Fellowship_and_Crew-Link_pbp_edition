import { expect } from "./test";
import type { Page } from "@playwright/test";
import type { E2EPerson } from "./fixtures";

/**
 * Copies a ruleset from its row on the Rulesets page, keeping the name
 * the copy dialog fills in ("Copy of <name>") and confirming it, then
 * returns to the Rulesets page, where the copy is listed. Copy asks for
 * a name and opens the new ruleset's page (spec #707, ticket #735), so
 * the specs that copy Starforged to work on the copy go through here.
 */
export async function copyRulesetKeepingName(
  page: Page,
  rulesetName: string,
  onScreen?: () => Promise<void>
): Promise<void> {
  await page
    .getByRole("button", { name: `Copy ${rulesetName}`, exact: true })
    .click();
  const dialog = page.getByRole("dialog");
  await expect(
    dialog.getByRole("textbox", { name: "New ruleset name" })
  ).toHaveValue(`Copy of ${rulesetName}`);
  await onScreen?.();
  await dialog.getByRole("button", { name: "Copy", exact: true }).click();
  await expect(page).toHaveURL(/\/rulesets\/[0-9a-f-]{36}$/);
  // The page's own back link, not the rail's Rulesets item (#750).
  await page
    .locator("#main-content")
    .getByRole("link", { name: "Rulesets", exact: true })
    .click();
  await expect(page).toHaveURL(/\/rulesets$/);
}

/**
 * Copies a ruleset as the given person (already on the Rulesets
 * page) and returns the copy's id, read back as its creator: the
 * latest row under the copy's name. Specs that then open the copy's
 * builder or page by its address share this instead of repeating
 * the copy-and-read block (#751).
 */
export async function copyRulesetKeepingNameAndGetId(
  page: Page,
  person: E2EPerson,
  rulesetName: string,
  onScreen?: () => Promise<void>
): Promise<string> {
  await copyRulesetKeepingName(page, rulesetName, onScreen);
  const { data: copies, error } = await person.client
    .from("rulesets")
    .select("id")
    .eq("name", `Copy of ${rulesetName}`)
    .eq("creator", person.userId)
    .order("created_at", { ascending: false })
    .limit(1);
  if (error || !copies || copies.length === 0) {
    throw new Error(`e2e: could not read the copy: ${error?.message}`);
  }
  return (copies[0] as { id: string }).id;
}
