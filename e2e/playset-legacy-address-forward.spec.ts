import { test, expect } from "./test";
import {
  adminClient,
  createPerson,
  deletePerson,
  signInAs,
  stackConfig,
  type E2EPerson,
  type StackConfig,
} from "./fixtures";
import { startStandIn } from "./standIn";

import { shareAdventure } from "./adventureSharing";

/**
 * The old adventure addresses forward to /adventures (#730): opening
 * /playsets, /playsets/<id> or /playsets/<id>/builder lands on the
 * matching /adventures address, with the query string and the hash
 * kept, so links saved before the move keep working.
 *
 * Nothing here may skip: setup throws without a running stack copy.
 */

test.describe("legacy /playsets addresses forward to /adventures", () => {
  let config: StackConfig;
  let standIn: Awaited<ReturnType<typeof startStandIn>> | null = null;
  let creator: E2EPerson;
  let otherPerson: E2EPerson;
  let playsetId = "";
  const stamp = Date.now();
  const playsetName = `E2E Playset Legacy Forward ${stamp}`;

  test.beforeAll(async () => {
    // The builder page asks the model server for its models on load;
    // holding the shared stand-in keeps that answer from another spec's
    // script (#1380).
    standIn = await startStandIn("playset-legacy-address-forward.spec.ts");
    config = stackConfig();
    creator = await createPerson(config, "e2e-playset-forward-creator");
    otherPerson = await createPerson(config, "e2e-playset-forward-other");

    const { data: playset, error } = await creator.client
      .from("playsets")
      .insert({ name: playsetName, creator: creator.userId })
      .select("id")
      .single();
    if (error || !playset) {
      throw new Error(
        `e2e: could not insert the playset: ${error?.message}`
      );
    }
    playsetId = playset.id;
    // A new adventure is private to its creator (#828); shared, the
    // other person's builder page shows its plain refusal.
    await shareAdventure(config, playsetId);
  });

  test.afterAll(async () => {
    await standIn?.close().catch(() => undefined);
    if (config) {
      await adminClient(config)
        .from("playsets")
        .delete()
        .eq("name", playsetName);
    }
    if (creator) {
      await deletePerson(config, creator.userId).catch(() => {});
    }
    if (otherPerson) {
      await deletePerson(config, otherPerson.userId).catch(() => {});
    }
  });

  test("/playsets lands on the Adventures page at /adventures, keeping the query and hash", async ({
    page,
  }) => {
    await signInAs(page, config, creator, "/playsets?from=legacy#top");

    await expect(page).toHaveURL(/\/adventures\?from=legacy#top$/);
    await expect(
      page.getByRole("heading", { name: "Adventures", exact: true })
    ).toBeVisible();
  });

  test("/playsets/<id> lands on the adventure's page at /adventures/<id>, keeping the query and hash", async ({
    page,
  }) => {
    await signInAs(
      page,
      config,
      creator,
      `/playsets/${playsetId}?from=legacy#details`
    );

    await expect(page).toHaveURL(
      new RegExp(`/adventures/${playsetId}\\?from=legacy#details$`)
    );
    // The creator's own page shows the adventure's name as its
    // heading (#734, as in playset.spec.ts).
    await expect(
      page.getByRole("heading", { name: playsetName, exact: true })
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Edit name and description" })
    ).toBeVisible();
  });

  test("/playsets/<id>/builder lands on the builder at /adventures/<id>/builder, keeping the query and hash", async ({
    page,
  }) => {
    // A non-creator sees the builder's plain refusal, which proves the
    // builder address served its page without starting a conversation.
    await signInAs(
      page,
      config,
      otherPerson,
      `/playsets/${playsetId}/builder?conversation=abc#builder`
    );

    await expect(page).toHaveURL(
      new RegExp(`/adventures/${playsetId}/builder\\?conversation=abc#builder$`)
    );
    await expect(
      page.getByText("Only this adventure's creator can open its builder.")
    ).toBeVisible();
  });
});
