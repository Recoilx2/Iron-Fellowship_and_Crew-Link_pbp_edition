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
import { layoutCheck } from "./layoutCheck";
import { createPlaysetThroughUi } from "./playsetSteps";

/**
 * An adventure's creator adds and edits handouts with the handout
 * form (#841, spec #708 user story 6): Add handout at the top right of
 * the Handouts panel opens the one handout form in the shared form
 * frame, showing its title, its Markdown text and the "Revealed when a
 * campaign starts" switch (off for a new handout). Saving writes the
 * handout under the id the form picked and the card lists it hidden,
 * with the start of its text and the count in the section list; a
 * reload keeps it. Edit opens the same form on that handout, and its
 * save rewrites the one row. Saving a handout with empty text and no
 * picture shows "A handout needs text, a picture or both." and writes
 * nothing. Delete asks first. At 390x844 the form opens full screen
 * with Save in view and the shared layout check passes.
 *
 * Nothing here may skip: setup throws without a running stack copy.
 */

const PHONE = { width: 390, height: 844 };

const LETTER_TEXT =
  "Do not ring the bell.\n\nThe tide is not what it was, and the abbot knows it.";

test.describe("playset handouts by hand", () => {
  let config: StackConfig;
  let creator: E2EPerson;
  const stamp = Date.now();
  const createdPlaysetNames: string[] = [];

  test.beforeAll(async () => {
    config = stackConfig();
    creator = await createPerson(config, "e2e-playset-handout-creator");
  });

  test.afterAll(async () => {
    if (config) {
      for (const name of createdPlaysetNames) {
        await adminClient(config)
          .from("playsets")
          .delete()
          .eq("name", name);
      }
    }
    if (creator) {
      await deletePerson(config, creator.userId).catch(() => {});
    }
  });

  /** The handout rows of one adventure, as the database holds them. */
  async function handoutRows(playsetId: string) {
    const { data, error } = await adminClient(config)
      .from("playset_handouts")
      .select("id,title,text,shared_with_players,picture_id")
      .eq("playset_id", playsetId);
    expect(error).toBeNull();
    return data ?? [];
  }

  test("the creator adds a handout with text, reloads and finds it hidden, then edits it", async ({
    page,
  }) => {
    const playsetName = `E2E Handout Letter ${stamp}`;
    createdPlaysetNames.push(playsetName);
    await signInAs(page, config, creator, "/adventures");
    const playsetId = await createPlaysetThroughUi(page, playsetName);

    const handoutsPanel = page.locator("#playset-section-handouts");

    await signInAs(
      page,
      config,
      creator,
      `/adventures/${playsetId}?section=handouts`
    );
    await expect(handoutsPanel.getByText("No handouts yet.")).toBeVisible();

    await page.getByRole("button", { name: "Add handout" }).click();

    const form = page.getByRole("dialog");
    await expect(form).toBeVisible();
    const revealedSwitch = form.getByRole("checkbox", {
      name: "Revealed when a campaign starts",
    });
    await expect(revealedSwitch).not.toBeChecked();
    await expect(
      form.getByText("Leave it off to reveal it during play.")
    ).toBeVisible();

    await form.getByLabel("Title", { exact: true }).fill(
      "A letter from the abbot"
    );
    await form.getByLabel("Text", { exact: true }).fill(LETTER_TEXT);
    await form.getByRole("button", { name: "Save", exact: true }).click();

    const expectLetterListed = async () => {
      await expect(
        handoutsPanel.getByRole("heading", {
          name: "A letter from the abbot",
          exact: true,
        })
      ).toBeVisible();
      await expect(
        handoutsPanel.getByText("Do not ring the bell.").first()
      ).toBeVisible();
      await expect(handoutsPanel.getByText("Text", { exact: true })).toBeVisible();
      await expect(
        handoutsPanel.getByText("Hidden until revealed", { exact: true })
      ).toBeVisible();
    };
    await expectLetterListed();
    // The section list counts it.
    await expect(
      page
        .getByRole("navigation", { name: "Adventure sections" })
        .getByRole("button", { name: "Handouts 1" })
    ).toBeVisible();

    // The written handout is one row, hidden, holding the text.
    let rows = await handoutRows(playsetId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      title: "A letter from the abbot",
      text: LETTER_TEXT,
      shared_with_players: false,
      picture_id: null,
    });
    const handoutId = rows[0].id as string;

    await page.reload();
    await expectLetterListed();
    await expect(
      handoutsPanel.getByRole("heading", {
        name: "A letter from the abbot",
        exact: true,
      })
    ).toHaveCount(1);

    // Edit opens the same form on that handout and rewrites its row.
    await handoutsPanel
      .getByRole("button", { name: "Edit A letter from the abbot" })
      .click();
    const editForm = page.getByRole("dialog");
    await expect(editForm).toBeVisible();
    await expect(editForm.getByLabel("Title", { exact: true })).toHaveValue(
      "A letter from the abbot"
    );
    await expect(editForm.getByLabel("Text", { exact: true })).toHaveValue(
      LETTER_TEXT
    );
    await editForm
      .getByLabel("Text", { exact: true })
      .fill("Ring the bell at the spring tide, and not before.");
    await editForm
      .getByRole("checkbox", { name: "Revealed when a campaign starts" })
      .check();
    await editForm.getByRole("button", { name: "Save", exact: true }).click();

    await expect(
      handoutsPanel.getByText("Ring the bell at the spring tide", {
        exact: false,
      })
    ).toBeVisible();
    await expect(
      handoutsPanel.getByText("Revealed when a campaign starts", { exact: true })
    ).toBeVisible();

    rows = await handoutRows(playsetId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: handoutId,
      title: "A letter from the abbot",
      text: "Ring the bell at the spring tide, and not before.",
      shared_with_players: true,
    });

    await page.reload();
    await expect(
      handoutsPanel.getByText("Revealed when a campaign starts", { exact: true })
    ).toBeVisible();
    await expect(
      handoutsPanel.getByText("Ring the bell at the spring tide", {
        exact: false,
      })
    ).toBeVisible();
  });

  test("saving a handout with neither text nor a picture shows the message and writes nothing", async ({
    page,
  }) => {
    const playsetName = `E2E Handout Empty ${stamp}`;
    createdPlaysetNames.push(playsetName);
    await signInAs(page, config, creator, "/adventures");
    const playsetId = await createPlaysetThroughUi(page, playsetName);

    await signInAs(
      page,
      config,
      creator,
      `/adventures/${playsetId}?section=handouts`
    );
    await page.getByRole("button", { name: "Add handout" }).click();

    const form = page.getByRole("dialog");
    await expect(form).toBeVisible();
    await form.getByLabel("Title", { exact: true }).fill("An empty page");
    await form.getByRole("button", { name: "Save", exact: true }).click();

    await expect(
      form.getByText("A handout needs text, a picture or both.", {
        exact: true,
      })
    ).toBeVisible();
    await expect(form.getByLabel("Title", { exact: true })).toHaveValue(
      "An empty page"
    );

    await form.getByRole("button", { name: "Cancel" }).click();
    await expect(form).toBeHidden();

    expect(await handoutRows(playsetId)).toEqual([]);
  });

  test("delete asks first, and only the confirmed delete removes the handout", async ({
    page,
  }) => {
    const playsetName = `E2E Handout Delete ${stamp}`;
    createdPlaysetNames.push(playsetName);
    await signInAs(page, config, creator, "/adventures");
    const playsetId = await createPlaysetThroughUi(page, playsetName);

    const inserted = await creator.client
      .from("playset_handouts")
      .insert({
        playset_id: playsetId,
        title: "The tide-wives' terms",
        text: "Three clauses, written in a hand that hurts to read.",
      })
      .select("id")
      .single();
    expect(inserted.error).toBeNull();

    await signInAs(
      page,
      config,
      creator,
      `/adventures/${playsetId}?section=handouts`
    );
    const handoutsPanel = page.locator("#playset-section-handouts");
    await expect(
      handoutsPanel.getByRole("heading", {
        name: "The tide-wives' terms",
        exact: true,
      })
    ).toBeVisible();

    const deleteButton = handoutsPanel.getByRole("button", {
      name: "Delete handout The tide-wives' terms",
    });
    await deleteButton.click();
    const prompt = page.getByRole("dialog");
    await expect(prompt).toBeVisible();
    await expect(
      prompt.getByText("Are you sure you want to delete this handout?", {
        exact: false,
      })
    ).toBeVisible();
    await prompt.getByRole("button", { name: "Cancel" }).click();
    await expect(
      handoutsPanel.getByRole("heading", {
        name: "The tide-wives' terms",
        exact: true,
      })
    ).toBeVisible();
    expect(await handoutRows(playsetId)).toHaveLength(1);

    await deleteButton.click();
    const confirmPrompt = page.getByRole("dialog");
    await expect(confirmPrompt).toBeVisible();
    await confirmPrompt.getByRole("button", { name: "Delete" }).click();

    await expect(
      handoutsPanel.getByRole("heading", {
        name: "The tide-wives' terms",
        exact: true,
      })
    ).toHaveCount(0);
    await expect(page.getByText("No handouts yet.")).toBeVisible();
    expect(await handoutRows(playsetId)).toEqual([]);
  });

  test("at 390x844 the handout form opens full screen with Save in view and the layout check passing", async ({
    page,
  }) => {
    await page.setViewportSize(PHONE);
    const playsetName = `E2E Handout Phone ${stamp}`;
    createdPlaysetNames.push(playsetName);
    await signInAs(page, config, creator, "/adventures");
    const playsetId = await createPlaysetThroughUi(page, playsetName);
    expect(playsetId.length).toBeGreaterThan(0);

    await page
      .getByRole("navigation", { name: "Adventure section hub" })
      .getByRole("button", { name: /^Handouts/ })
      .click();

    // Add handout spans the panel width under the section title.
    const addHandout = page.getByRole("button", { name: "Add handout" });
    await expect(addHandout).toBeVisible();
    await expect
      .poll(async () => {
        const width = await addHandout.evaluate((el) =>
          el.getBoundingClientRect().width
        );
        return width > 300;
      })
      .toBe(true);

    await addHandout.click();
    const form = page.getByRole("dialog");
    await expect(form).toBeVisible();
    // Full screen: the dialog covers the whole phone viewport.
    const box = await form.evaluate((el) => {
      const rect = el.getBoundingClientRect();
      return { width: rect.width, height: rect.height };
    });
    expect(box.width).toBe(390);
    expect(box.height).toBe(844);
    await layoutCheck(
      page,
      form.getByRole("button", { name: "Save", exact: true })
    );

    // Every control measures at least 44 px with text typed in.
    await form
      .getByLabel("Title", { exact: true })
      .fill("A wet page from the Salt Ledger");
    await form
      .getByLabel("Text", { exact: true })
      .fill("A page from the Salt Ledger. One line is legible: 'Owed to the sea'.");
    await layoutCheck(
      page,
      form.getByRole("button", { name: "Save", exact: true })
    );

    await form.getByRole("button", { name: "Save", exact: true }).click();

    // One card to a row on a phone, no wider than the screen.
    const handoutsPanel = page.locator("#playset-section-handouts");
    const card = handoutsPanel.getByRole("region", {
      name: "Handout A wet page from the Salt Ledger",
    });
    await expect(card).toBeVisible();
    const cardBox = await card.evaluate((el) => {
      const rect = el.getBoundingClientRect();
      return { width: rect.width, left: rect.left, right: rect.right };
    });
    expect(cardBox.width).toBeGreaterThan(300);
    expect(cardBox.left).toBeGreaterThanOrEqual(0);
    expect(cardBox.right).toBeLessThanOrEqual(390);
  });
});
