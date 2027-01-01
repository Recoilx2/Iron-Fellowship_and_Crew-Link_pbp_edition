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
 * An adventure's creator adds and edits threats by hand (#840, spec
 * #708, user stories 3 and 20): Add threat in the Threats section's
 * panel opens the one threat form in the shared form frame. Saving
 * writes the threat and its GM details through the creator-only save
 * function, the section reloads, and the threat lists hidden with its
 * starting menace on the app's ten-box track: "Hidden until revealed"
 * and one box filled for a threat starting at one box. A reload keeps
 * every field, the starting menace included. Delete asks first and only
 * then removes the threat. At 390x844 the form opens full screen with
 * Save in view and the shared layout check passes.
 *
 * Nothing here may skip: setup throws without a running stack copy.
 */

const PHONE = { width: 390, height: 844 };

test.describe("adventure threats by hand", () => {
  let config: StackConfig;
  let creator: E2EPerson;
  const stamp = Date.now();
  const createdPlaysetNames: string[] = [];

  test.beforeAll(async () => {
    config = stackConfig();
    creator = await createPerson(config, "e2e-playset-threat-hand-creator");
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

  test("the creator adds The Drowned Choir with every field, and a reload finds it hidden with one box of menace filled", async ({
    page,
  }) => {
    const playsetName = `E2E Hand Threat Coast ${stamp}`;
    createdPlaysetNames.push(playsetName);
    await signInAs(page, config, creator, "/adventures");
    const playsetId = await createPlaysetThroughUi(page, playsetName);

    await signInAs(
      page,
      config,
      creator,
      `/adventures/${playsetId}?section=threats`
    );
    await page.getByRole("button", { name: "Add threat" }).click();

    const form = page.getByRole("dialog");
    await expect(form).toBeVisible();
    await form
      .getByLabel("Name", { exact: true })
      .fill("The Drowned Choir");
    await form.getByLabel("Rank", { exact: true }).selectOption("formidable");
    await form
      .getByLabel("What players see", { exact: true })
      .fill("A choir under the tide, singing the bell awake.");
    await form
      .getByLabel("Goal", { exact: true })
      .fill("Ring the bell at the spring tide");
    await form
      .getByLabel("When the track fills", { exact: true })
      .fill("The sea takes the high town too.");
    await form
      .getByLabel("Notes", { exact: true })
      .fill("It answers to the drowned abbot.");
    await form.getByLabel("Starting menace", { exact: true }).selectOption("1");
    const revealSwitch = form.getByRole("checkbox", {
      name: "Revealed when a campaign starts",
    });
    await expect(revealSwitch).not.toBeChecked();
    await expect(
      form.getByText("Leave it off to reveal it during play.")
    ).toBeVisible();

    await form.getByRole("button", { name: "Save", exact: true }).click();

    // The section's count follows its list, and the threat lists
    // hidden, formidable and one box into its track.
    await expect
      .poll(async () =>
        (
          await page
            .getByRole("navigation", { name: "Adventure sections" })
            .getByRole("button", { name: /^Threats/ })
            .textContent()
        )
          ?.trim()
          .replace(/\s+/g, " ")
      )
      .toBe("Threats 1");

    const expectChoirListed = async () => {
      await expect(
        page.getByRole("heading", { name: "The Drowned Choir" })
      ).toBeVisible();
      await expect(page.getByText("Formidable", { exact: true })).toBeVisible();
      await expect(page.getByText("Hidden until revealed")).toBeVisible();
      await expect(
        page.getByText("Ring the bell at the spring tide")
      ).toBeVisible();
      await expect(
        page.getByText("The sea takes the high town too.")
      ).toBeVisible();
      // The starting menace shows on the app's ten-box track: one box
      // of the four ticks it takes to fill one.
      const track = page.getByRole("progressbar", {
        name: "The Drowned Choir menace",
      });
      await expect(track).toBeVisible();
      await expect(track).toHaveAttribute("aria-valuenow", "4");
      await expect(track).toHaveAttribute(
        "aria-valuetext",
        "1 of 10 boxes filled"
      );
    };
    await expectChoirListed();

    // Every field reached the database, not just the ones the row
    // shows: the threat row and its one GM details row.
    const threats = await adminClient(config)
      .from("playset_threats")
      .select(
        "id,name,rank,menace_ticks,description,shared_with_players,sort_order"
      )
      .eq("playset_id", playsetId);
    expect(threats.error).toBeNull();
    expect(threats.data).toHaveLength(1);
    expect(threats.data![0]).toMatchObject({
      name: "The Drowned Choir",
      rank: "formidable",
      menace_ticks: 4,
      description: "A choir under the tide, singing the bell awake.",
      shared_with_players: false,
    });
    const details = await adminClient(config)
      .from("playset_threat_gm_details")
      .select("goal,when_full,notes")
      .eq("threat_id", threats.data![0].id);
    expect(details.error).toBeNull();
    expect(details.data).toEqual([
      {
        goal: "Ring the bell at the spring tide",
        when_full: "The sea takes the high town too.",
        notes: "It answers to the drowned abbot.",
      },
    ]);

    // A reload keeps every field, and one threat, not a second.
    await page.reload();
    await expectChoirListed();
    await expect(
      page.getByRole("heading", { name: "The Drowned Choir" })
    ).toHaveCount(1);
  });

  test("editing a threat keeps its fields and turning the reveal switch on shows that status", async ({
    page,
  }) => {
    const playsetName = `E2E Hand Threat Edit ${stamp}`;
    createdPlaysetNames.push(playsetName);

    const failOn = (what: string, message: string | undefined) => {
      if (message) {
        throw new Error(`e2e: could not insert ${what}: ${message}`);
      }
    };
    const playset = await creator.client
      .from("playsets")
      .insert({ name: playsetName, creator: creator.userId })
      .select("id")
      .single();
    failOn("playset", playset.error?.message);
    const playsetId = playset.data!.id;
    const threat = await creator.client
      .from("playset_threats")
      .insert({
        playset_id: playsetId,
        name: "Orrin's debt",
        rank: "dangerous",
        menace_ticks: 8,
        description: "The ledger is burned and the debt is not.",
        shared_with_players: false,
      })
      .select("id")
      .single();
    failOn("threat", threat.error?.message);
    const threatId = threat.data!.id;
    const gmDetails = await creator.client
      .from("playset_threat_gm_details")
      .insert({
        threat_id: threatId,
        goal: "Burn the ledger before anyone reads it",
        when_full: "Orrin destroys the ledger and the debts go unpaid.",
        notes: "He answers to the harbour guild.",
      });
    failOn("threat GM details", gmDetails.error?.message);

    await signInAs(
      page,
      config,
      creator,
      `/adventures/${playsetId}?section=threats`
    );
    await page
      .getByRole("button", { name: "Edit Orrin's debt" })
      .click();

    const form = page.getByRole("dialog");
    await expect(form).toBeVisible();
    // The form opens with everything the threat holds.
    await expect(form.getByLabel("Name", { exact: true })).toHaveValue(
      "Orrin's debt"
    );
    await expect(
      form.getByLabel("What players see", { exact: true })
    ).toHaveValue("The ledger is burned and the debt is not.");
    await expect(form.getByLabel("Goal", { exact: true })).toHaveValue(
      "Burn the ledger before anyone reads it"
    );
    await expect(
      form.getByLabel("When the track fills", { exact: true })
    ).toHaveValue("Orrin destroys the ledger and the debts go unpaid.");
    await expect(form.getByLabel("Notes", { exact: true })).toHaveValue(
      "He answers to the harbour guild."
    );
    await expect(
      form.getByLabel("Starting menace", { exact: true })
    ).toHaveValue("2");

    await form
      .getByLabel("Name", { exact: true })
      .fill("Orrin's debt to the guild");
    await form
      .getByRole("checkbox", { name: "Revealed when a campaign starts" })
      .click();
    await form.getByRole("button", { name: "Save", exact: true }).click();

    await expect(
      page.getByRole("heading", { name: "Orrin's debt to the guild" })
    ).toBeVisible();
    await expect(
      page.getByText("Revealed when a campaign starts")
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Orrin's debt", exact: true })
    ).toHaveCount(0);

    await page.reload();
    await expect(
      page.getByRole("heading", { name: "Orrin's debt to the guild" })
    ).toBeVisible();
    expect(
      await page
        .getByRole("progressbar", { name: "Orrin's debt to the guild menace" })
        .getAttribute("aria-valuetext")
    ).toBe("2 of 10 boxes filled");
    await expect(
      page.getByText("Burn the ledger before anyone reads it")
    ).toBeVisible();
    await expect(
      page.getByText("Orrin destroys the ledger and the debts go unpaid.")
    ).toBeVisible();

    // One threat, with the fields the edit carried and the ones it
    // never showed left as they were.
    const stored = await adminClient(config)
      .from("playset_threats")
      .select("name,rank,menace_ticks,description,shared_with_players")
      .eq("id", threatId)
      .maybeSingle();
    expect(stored.error).toBeNull();
    expect(stored.data).toEqual({
      name: "Orrin's debt to the guild",
      rank: "dangerous",
      menace_ticks: 8,
      description: "The ledger is burned and the debt is not.",
      shared_with_players: true,
    });
  });

  test("deleting a threat asks first, and only then removes it", async ({
    page,
  }) => {
    const playsetName = `E2E Hand Threat Delete ${stamp}`;
    createdPlaysetNames.push(playsetName);
    await signInAs(page, config, creator, "/adventures");
    const playsetId = await createPlaysetThroughUi(page, playsetName);
    const threat = await creator.client
      .from("playset_threats")
      .insert({
        playset_id: playsetId,
        name: "The Salt Widow",
        rank: "extreme",
        menace_ticks: 0,
      })
      .select("id")
      .single();
    if (threat.error) {
      throw new Error(`e2e: could not insert threat: ${threat.error.message}`);
    }

    await signInAs(
      page,
      config,
      creator,
      `/adventures/${playsetId}?section=threats`
    );
    await page
      .getByRole("button", { name: "Delete threat The Salt Widow" })
      .click();

    const confirm = page.getByRole("dialog");
    await expect(confirm).toBeVisible();
    await expect(confirm).toContainText("Delete The Salt Widow");
    await confirm.getByRole("button", { name: "Cancel", exact: true }).click();

    // Asking first means cancelling keeps the threat.
    await expect(
      page.getByRole("heading", { name: "The Salt Widow" })
    ).toBeVisible();
    const stillThere = await adminClient(config)
      .from("playset_threats")
      .select("id")
      .eq("id", threat.data!.id);
    expect(stillThere.data).toEqual([{ id: threat.data!.id }]);

    await page
      .getByRole("button", { name: "Delete threat The Salt Widow" })
      .click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Delete", exact: true })
      .click();

    await expect(
      page.getByRole("heading", { name: "The Salt Widow" })
    ).toHaveCount(0);
    await expect(page.getByText("No threats yet.")).toBeVisible();
    const remaining = await adminClient(config)
      .from("playset_threats")
      .select("id")
      .eq("playset_id", playsetId);
    expect(remaining.data).toEqual([]);
  });

  test("at 390x844 the threat form opens full screen with Save in view and the layout check passes", async ({
    page,
  }) => {
    await page.setViewportSize(PHONE);
    const playsetName = `E2E Hand Threat Phone ${stamp}`;
    createdPlaysetNames.push(playsetName);
    await signInAs(page, config, creator, "/adventures");
    const playsetId = await createPlaysetThroughUi(page, playsetName);
    expect(playsetId.length).toBeGreaterThan(0);

    await page
      .getByRole("navigation", { name: "Adventure section hub" })
      .getByRole("button", { name: /^Threats/ })
      .click();

    // Add threat spans the panel width under the section title.
    const addThreat = page.getByRole("button", { name: "Add threat" });
    await expect(addThreat).toBeVisible();
    await expect
      .poll(async () =>
        addThreat.evaluate((el) => el.getBoundingClientRect().width)
      )
      .toBeGreaterThan(300);

    await addThreat.click();
    const form = page.getByRole("dialog");
    await expect(form).toBeVisible();

    // The empty adventure's panel sits above the section, so tapping
    // Add threat scrolled the page; the shared layout check reads the
    // form as it opens, with the page at its top.
    await page.evaluate(() => window.scrollTo(0, 0));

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
  });
});
