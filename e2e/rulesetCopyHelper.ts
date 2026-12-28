import { expect } from "./test";
import type { Page } from "@playwright/test";

/**
 * Copies a ruleset from its row on the Rulesets page, keeping the name
 * the copy dialog fills in ("Copy of <name>") and confirming it, then
 * returns to the Rulesets page, where the copy is listed. Copy asks for
 * a name and opens the new ruleset's page (spec #707, ticket #735), so
 * the specs that copy Starforged to work on the copy go through here.
 */
export async function copyRulesetKeepingName(
  page: Page,
  rulesetName: string
): Promise<void> {
  await page
    .getByRole("button", { name: `Copy ${rulesetName}`, exact: true })
    .click();
  const dialog = page.getByRole("dialog");
  await expect(
    dialog.getByRole("textbox", { name: "New ruleset name" })
  ).toHaveValue(`Copy of ${rulesetName}`);
  await dialog.getByRole("button", { name: "Copy", exact: true }).click();
  await expect(page).toHaveURL(/\/rulesets\/[0-9a-f-]{36}$/);
  await page.getByRole("link", { name: "Rulesets", exact: true }).click();
  await expect(page).toHaveURL(/\/rulesets$/);
}
