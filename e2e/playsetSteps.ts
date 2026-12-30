import { expect } from "./test";
import type { Page } from "@playwright/test";

/**
 * Creates an adventure through the UI as the signed-in creator and
 * returns its id (#1297): the one copy every setup spec shares, so
 * the New adventure steps live in one place. `onScreen`, when
 * given, runs while the dialog is open, before the name is filled
 * (the setup passes use it for their layout check).
 */
export async function createPlaysetThroughUi(
  page: Page,
  playsetName: string,
  onScreen?: () => Promise<void>
): Promise<string> {
  await page
    .getByRole("button", { name: "New adventure", exact: true })
    .first()
    .click();
  const dialog = page.getByRole("dialog");
  if (onScreen) await expect(dialog).toBeVisible();
  await onScreen?.();
  await dialog.getByLabel("Adventure name").fill(playsetName);
  await dialog.getByRole("button", { name: "Create", exact: true }).click();
  await expect(page).toHaveURL(/\/adventures\/[^/]+$/);
  const playsetId = page.url().split("/").pop() ?? "";
  expect(playsetId.length).toBeGreaterThan(0);
  return playsetId;
}
