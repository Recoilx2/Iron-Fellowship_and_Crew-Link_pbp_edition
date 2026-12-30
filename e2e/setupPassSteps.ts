import type { Locator, Page } from "@playwright/test";
import { expect } from "./test";
import {
  adminClient,
  createPerson,
  deleteCampaignAsAdmin,
  deletePerson,
  resolveEnvFile,
  signInAs,
  type E2EPerson,
  type StackConfig,
} from "./fixtures";
import { layoutCheck } from "./layoutCheck";
import { copyRulesetKeepingNameAndGetId } from "./rulesetCopyHelper";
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
 * The shared drive steps for the phone and desktop setup passes
 * (#754, spec #707): each function drives one family of setup
 * screens at whichever viewport the page already has, running the
 * shared layout check on every surface before interacting with it
 * (touch sizes only at phone width, via `touchSize`). The fill and
 * click steps are the proven ones from the by-hand, builder, home
 * and steps specs, copied verbatim; new helpers live here, never in
 * fixtures.ts. While an adventure is empty, Add clicks are
 * global/panel locators; scoped locators are only for assertions
 * after a save. The introduction editor is not driven as an item
 * form: the ticket's path list (NPC, place, lore entry, random
 * table) governs. The drivers the GM journey (#755) reuses take an
 * optional `onScreen` callback, run on each screen they settle on
 * (list page, dialog, panel), so the journey can guard the wording
 * of screens visited inside a driver, not only between drivers.
 */

export interface SetupPassOptions {
  touchSize: boolean;
  viewport: { width: number; height: number };
}

export interface SetupPassWorld {
  config: StackConfig;
  gm: E2EPerson;
  player: E2EPerson;
  rulesetIds: string[];
  playsetNames: string[];
  campaignIds: string[];
  adventureId: string;
  adventureName: string;
  rulesetId: string;
  rulesetName: string;
  campaignId: string;
  campaignName: string;
  usedRulesetCopyFallback: boolean;
}

/**
 * Creates the pass's two people and its world record. If creating
 * the second person fails, the first is deleted again, so a failed
 * setup leaks nobody.
 */
export async function createSetupWorld(
  config: StackConfig,
  gmTag: string,
  playerTag: string,
  stamp: number,
): Promise<SetupPassWorld> {
  const gm = await createPerson(config, gmTag);
  let player: E2EPerson;
  try {
    player = await createPerson(config, playerTag);
  } catch (error) {
    await deletePerson(config, gm.userId).catch(() => undefined);
    throw error;
  }
  return {
    config,
    gm,
    player,
    rulesetIds: [],
    playsetNames: [],
    campaignIds: [],
    adventureId: "",
    adventureName: `The Drowned Coast ${stamp}`,
    rulesetId: "",
    rulesetName: `Saltmere rules ${stamp}`,
    campaignId: "",
    campaignName: `Saltmere sessions ${stamp}`,
    usedRulesetCopyFallback: false,
  };
}

const DESKTOP_VIEWPORT = { width: 1440, height: 900 };
const PANEL_TEXT =
  "This adventure is empty. Add a person, a place, a lore entry or a table, or write the introduction.";
/** The hand-saved move's name, shared with the GM journey (#755) so the two specs cannot drift. */
export const MOVE_NAME = "Read the Tides";
/** The adventure NPC's name, shared with the GM journey (#755). */
export const NPC_NAME = "Harbour master Ilse";
/** The adventure place's name, shared with the GM journey (#755). */
export const PLACE_NAME = "Saltmere harbour";
/** The adventure lore entry's name, shared with the GM journey (#755). */
export const LORE_NAME = "The drowned bell";
/** The adventure random table's name, shared with the GM journey (#755). */
export const RANDOM_TABLE_NAME = "Harbour rumours";
const MOVE_TEXT = "When you read the tides, roll +wits.";
const RULESET_ORACLE_TABLE_NAME = "Harbour Rumours";
const ROW_TEXTS = [
  "A ship is overdue",
  "The lighthouse is dark",
  "Smugglers use the cove",
  "A storm is coming",
];
const ASSET_NAME = "Gull";
const ABILITY_TEXTS = [
  "When you undertake a journey with your gull aloft, add +1.",
  "When you face danger using your gull to harass your foes, add +1.",
  "When your gull aids you, take +1 momentum on a hit.",
];
const RUMOUR_ROWS = [
  "A ferryman wants a favour before he rows",
  "A gull follows the boat the whole way over",
  "The harbormaster asks for the harbour toll",
  "Someone is selling oilskin maps of the bay",
  "A bell tolls from under the water",
  "The tide gate closes at dusk, no exceptions",
];
const ITEM_NAMES = [
  "Campaigns",
  "Characters",
  "Adventures",
  "Rulesets",
  "Rules",
  "Worlds",
];

async function checkLayout(
  page: Page,
  mainAction: Locator,
  opts: SetupPassOptions,
): Promise<void> {
  await layoutCheck(
    page,
    mainAction,
    opts.touchSize ? {} : { touchSize: false },
  );
}

/** Creates an adventure through the UI as the signed-in creator and returns its id. */
async function createPlaysetThroughUi(
  page: Page,
  playsetName: string,
  onScreen?: () => Promise<void>,
): Promise<string> {
  await page
    .getByRole("button", { name: "New adventure", exact: true })
    .first()
    .click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await onScreen?.();
  await dialog.getByLabel("Adventure name").fill(playsetName);
  await dialog.getByRole("button", { name: "Create", exact: true }).click();
  await expect(page).toHaveURL(/\/adventures\/[^/]+$/);
  const playsetId = page.url().split("/").pop() ?? "";
  expect(playsetId.length).toBeGreaterThan(0);
  return playsetId;
}

/**
 * The pass adventure's id, or a named failure: a failed earlier
 * test restarts the worker (and its beforeAll), so a chained test
 * that runs after one fails here by name, not on a mystifying
 * adventures-list page (PR #1291 cascade).
 */
function requireAdventureId(world: SetupPassWorld): string {
  if (!world.adventureId) {
    throw new Error(
      "e2e setup pass: no adventure id recorded (an earlier test in this file failed, restarting the worker and its state)",
    );
  }
  return world.adventureId;
}

const linkLabels = async (scope: Locator) =>
  (await scope.getByRole("link").allTextContents()).map((text) =>
    text.trim().replace(/\s+/g, " "),
  );

/** Campaigns home (fresh creator: New campaign) and the main menu. */
export async function driveHomeAndMenu(
  page: Page,
  world: SetupPassWorld,
  opts: SetupPassOptions,
): Promise<void> {
  await signInAs(page, world.config, world.gm, "/");
  await expect(page.getByText("No campaigns yet")).toBeVisible();
  if (opts.touchSize) {
    // The empty state's New campaign is the last of that name in
    // the DOM (the header's is hidden on a phone).
    await checkLayout(
      page,
      page.getByRole("link", { name: "New campaign" }).last(),
      opts,
    );
    await page
      .getByRole("button", { name: "Main menu", exact: true })
      .click();
    const drawer = page.getByRole("navigation", {
      name: "Main menu",
      exact: true,
    });
    await expect(drawer).toBeVisible();
    await expect.poll(() => linkLabels(drawer)).toEqual(ITEM_NAMES);
    // The drawer slides in: its links are in the DOM and labelled
    // long before their boxes settle inside the viewport (CI
    // screenshot, PR #1291), so wait for the settled box first.
    const campaignsLink = drawer.getByRole("link", {
      name: "Campaigns",
      exact: true,
    });
    await expect
      .poll(() =>
        campaignsLink.evaluate((el) => {
          const rect = el.getBoundingClientRect();
          return (
            rect.left >= 0 &&
            rect.right <= window.innerWidth &&
            rect.top >= 0 &&
            rect.bottom <= window.innerHeight
          );
        }),
      )
      .toBe(true);
    await checkLayout(page, campaignsLink, opts);
    await drawer
      .getByRole("link", { name: "Adventures", exact: true })
      .click();
    await expect(page).toHaveURL(/\/adventures$/);
  } else {
    await checkLayout(
      page,
      page.getByRole("link", { name: "New campaign" }).first(),
      opts,
    );
    const rail = page.locator("nav").first();
    await expect(rail).toBeVisible();
    // Sign-in restores asynchronously; poll until the signed-in
    // items settle, as in the main-menu spec.
    await expect.poll(() => linkLabels(rail)).toEqual(ITEM_NAMES);
    await checkLayout(
      page,
      rail.getByRole("link", { name: "Campaigns", exact: true }),
      opts,
    );
  }
}

/** The Rulesets page and its New ruleset dialog, landing on the new ruleset's page. */
export async function driveRulesetsPageAndNewRuleset(
  page: Page,
  world: SetupPassWorld,
  opts: SetupPassOptions,
  onScreen?: () => Promise<void>,
): Promise<void> {
  await signInAs(page, world.config, world.gm, "/rulesets");
  await expect(
    page.getByRole("heading", { name: "Rulesets", exact: true }),
  ).toBeVisible();
  await onScreen?.();
  const newRuleset = page.getByRole("button", {
    name: "New ruleset",
    exact: true,
  });
  await expect(newRuleset).toBeVisible();
  await checkLayout(page, newRuleset, opts);

  await newRuleset.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await onScreen?.();
  await expect(dialog.getByText("Start from", { exact: true })).toBeVisible();
  const create = dialog.getByRole("button", { name: "Create", exact: true });
  await expect(create).toBeDisabled();
  await checkLayout(page, create, opts);
  await dialog.getByRole("radio", { name: "Starforged" }).check();
  const nameField = dialog.getByRole("textbox", { name: "Ruleset name" });
  await nameField.fill("   ");
  await expect(create).toBeDisabled();
  await nameField.fill(world.rulesetName);
  await expect(create).toBeEnabled();
  await create.click();

  await expect(page).toHaveURL(/\/rulesets\/[0-9a-f-]{36}$/);
  world.rulesetId = new URL(page.url()).pathname.split("/").pop() ?? "";
  expect(world.rulesetId).not.toBe("");
  world.rulesetIds.push(world.rulesetId);
  await expect(
    page.getByRole("heading", { name: world.rulesetName, level: 1, exact: true }),
  ).toBeVisible();
}

/** Opens the pass ruleset's page fresh and checks it with Copy as the main action. */
async function openPassRulesetPage(
  page: Page,
  world: SetupPassWorld,
  opts: SetupPassOptions,
): Promise<void> {
  await signInAs(
    page,
    world.config,
    world.gm,
    `/rulesets/${world.rulesetId}`,
  );
  const copy = page.getByRole("button", { name: "Copy", exact: true });
  await expect(copy).toBeVisible();
  await checkLayout(page, copy, opts);
}

async function addMoveThroughForm(
  page: Page,
  world: SetupPassWorld,
  opts: SetupPassOptions,
  allowCopyFallback: boolean,
  onScreen?: () => Promise<void>,
): Promise<void> {
  await page.getByRole("button", { name: "Add move" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await onScreen?.();
  await checkLayout(
    page,
    dialog.getByRole("button", { name: "Save", exact: true }),
    opts,
  );
  await dialog.getByLabel("Name", { exact: true }).fill(MOVE_NAME);

  // The category picker offers the ruleset's own categories. If a
  // New-ruleset ruleset offers none, fall back to the proven
  // copy-at-desktop flow and save the move on the copy instead.
  await dialog.getByLabel("Move category").click();
  const adventureOptions = page.getByRole("option", { name: /adventure/i });
  let offered = 0;
  try {
    await expect
      .poll(
        async () => {
          offered = await adventureOptions.count();
          return offered;
        },
        { timeout: 10000 },
      )
      .toBeGreaterThan(0);
  } catch {
    offered = 0;
  }
  if (offered === 0) {
    if (!allowCopyFallback) {
      throw new Error(
        "e2e setup pass: the move category picker offers no adventure category",
      );
    }
    world.usedRulesetCopyFallback = true;
    await page.keyboard.press("Escape");
    await page.setViewportSize(DESKTOP_VIEWPORT);
    await signInAs(page, world.config, world.gm, "/rulesets");
    await expect(
      page.getByRole("heading", { name: "Starforged", exact: true }),
    ).toBeVisible();
    await onScreen?.();
    const copyId = await copyRulesetKeepingNameAndGetId(
      page,
      world.gm,
      "Starforged",
      onScreen,
    );
    world.rulesetIds.push(copyId);
    world.rulesetId = copyId;
    world.rulesetName = "Copy of Starforged";
    await page.setViewportSize(opts.viewport);
    await signInAs(page, world.config, world.gm, `/rulesets/${copyId}`);
    await expect(page.getByRole("button", { name: "Add move" })).toBeVisible();
    await addMoveThroughForm(page, world, opts, false, onScreen);
    return;
  }
  await adventureOptions.first().click();

  const editor = dialog.getByRole("textbox", { name: "Move text" });
  await editor.click();
  await editor.pressSequentially(MOVE_TEXT);

  await dialog.getByRole("button", { name: /Action roll/ }).click();
  const stats = dialog.getByLabel("Stats");
  await stats.click();
  await page.getByRole("option", { name: "Wits" }).click();

  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog).toBeHidden();
  const filter = page.getByRole("textbox", { name: "Filter Moves" });
  await filter.fill(MOVE_NAME);
  await expect(
    page.getByRole("button", { name: MOVE_NAME, exact: true }),
  ).toBeVisible();
}

/** Saves a move by hand on the pass ruleset's page. */
export async function driveRulesetMove(
  page: Page,
  world: SetupPassWorld,
  opts: SetupPassOptions,
  onScreen?: () => Promise<void>,
): Promise<void> {
  await openPassRulesetPage(page, world, opts);
  await addMoveThroughForm(page, world, opts, true, onScreen);
}

/** Saves an oracle table by hand on the pass ruleset's page. */
export async function driveRulesetOracleTable(
  page: Page,
  world: SetupPassWorld,
  opts: SetupPassOptions,
): Promise<void> {
  await signInAs(
    page,
    world.config,
    world.gm,
    `/rulesets/${world.rulesetId}`,
  );
  await page.getByRole("tab", { name: /Oracle tables/ }).click();
  const addTable = page.getByRole("button", { name: "Add oracle table" });
  await expect(addTable).toBeVisible();
  await checkLayout(page, addTable, opts);

  await addTable.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  // The textbox role: the collection picker's label also ends in "Name".
  await dialog
    .getByRole("textbox", { name: "Name", exact: true })
    .fill(RULESET_ORACLE_TABLE_NAME);
  await dialog.getByLabel("Dice").fill("1d100");

  for (let i = 0; i < ROW_TEXTS.length; i++) {
    await dialog.getByRole("button", { name: "Add Row" }).click();
  }
  const chances = dialog.getByPlaceholder("Roll");
  const results = dialog.getByPlaceholder("Result");
  for (let i = 0; i < ROW_TEXTS.length; i++) {
    await chances.nth(i).fill("25");
    await results.nth(i).fill(ROW_TEXTS[i]);
  }

  // Move focus to the name field, as in the proven phone test, so
  // Save is checked with no editor skip link overlaying it.
  await dialog.getByRole("textbox", { name: "Name", exact: true }).click();
  await checkLayout(
    page,
    dialog.getByRole("button", { name: "Save", exact: true }),
    opts,
  );
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog).toBeHidden();
  const filter = page.getByRole("textbox", { name: "Filter Oracles" });
  await filter.fill(RULESET_ORACLE_TABLE_NAME);
  await expect(
    page.getByRole("button", { name: RULESET_ORACLE_TABLE_NAME, exact: true }),
  ).toBeVisible();
}

/** Saves an asset by hand on the pass ruleset's page. */
export async function driveRulesetAsset(
  page: Page,
  world: SetupPassWorld,
  opts: SetupPassOptions,
): Promise<void> {
  await signInAs(
    page,
    world.config,
    world.gm,
    `/rulesets/${world.rulesetId}`,
  );
  await page.getByRole("tab", { name: /Assets/ }).click();
  const addAsset = page.getByRole("button", { name: "Add asset" });
  await expect(addAsset).toBeVisible();
  await checkLayout(page, addAsset, opts);

  await addAsset.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await dialog
    .getByRole("textbox", { name: "Name", exact: true })
    .fill(ASSET_NAME);

  // The collection picker offers the ruleset's own collections.
  const picker = dialog.getByLabel("Asset collection");
  await expect(picker).toBeVisible();
  await picker.click();
  await page.getByRole("option", { name: /companion/i }).first().click();

  for (let i = 0; i < ABILITY_TEXTS.length; i++) {
    await dialog.getByRole("button", { name: "Add Ability" }).click();
  }
  for (let i = 0; i < ABILITY_TEXTS.length; i++) {
    await dialog
      .getByRole("button", { name: `Ability ${i + 1}`, exact: true })
      .click();
    await dialog
      .getByLabel(`Ability ${i + 1} Label`)
      .fill(`Ability ${i + 1}`);
    const editor = dialog.getByRole("textbox", {
      name: `Ability ${i + 1} Text`,
    });
    await editor.click();
    await editor.pressSequentially(ABILITY_TEXTS[i]);
  }

  // Move focus to the name field: the description editor's skip
  // link overlays only while it holds focus (proven phone pattern).
  await dialog.getByRole("textbox", { name: "Name", exact: true }).click();
  await checkLayout(
    page,
    dialog.getByRole("button", { name: "Save", exact: true }),
    opts,
  );
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(
    page.getByRole("button", { name: `Edit ${ASSET_NAME}` }),
  ).toBeVisible();
}

/**
 * The Adventures page, a new adventure's empty state, and its first
 * NPC saved through the panel's Add person.
 */
export async function driveAdventuresPageToFirstNpc(
  page: Page,
  world: SetupPassWorld,
  opts: SetupPassOptions,
  onScreen?: () => Promise<void>,
): Promise<void> {
  await signInAs(page, world.config, world.gm, "/adventures");
  const newAdventure = page
    .getByRole("button", { name: "New adventure", exact: true })
    .first();
  await expect(newAdventure).toBeVisible();
  await checkLayout(page, newAdventure, opts);

  world.playsetNames.push(world.adventureName);
  await onScreen?.();
  world.adventureId = await createPlaysetThroughUi(
    page,
    world.adventureName,
    onScreen,
  );

  await expect(page.getByText(PANEL_TEXT, { exact: true })).toBeVisible();
  await onScreen?.();
  const addPerson = page.getByRole("button", {
    name: "Add person",
    exact: true,
  });
  await expect(addPerson).toBeVisible();
  await checkLayout(page, addPerson, opts);

  // While the adventure is empty, Add clicks are global/panel
  // locators: this click is the panel's button.
  await addPerson.click();
  const form = page.getByRole("dialog");
  await expect(form).toBeVisible();
  await onScreen?.();
  // First (panel-opened) form: check Save with no pre-scrolling.
  await checkLayout(
    page,
    form.getByRole("button", { name: "Save", exact: true }),
    opts,
  );
  await form.getByLabel("Name", { exact: true }).fill(NPC_NAME);
  await form.getByLabel("Rank", { exact: true }).selectOption("formidable");
  await form
    .getByLabel("Voice", { exact: true })
    .fill("Clipped, never wastes a word");
  await form
    .getByLabel("Descriptor", { exact: true })
    .fill("Salt-stained coat and a lantern");
  await form
    .getByLabel("Goal", { exact: true })
    .fill("Keep the harbour lights lit");
  await form
    .getByLabel("Public note", { exact: true })
    .fill("Ask for Ilse at the tide gate.");
  await form
    .getByLabel("GM-only note", { exact: true })
    .fill("She owes the harbormaster.");
  const playersSwitch = form.getByRole("checkbox", {
    name: "Players can see this",
  });
  await expect(playersSwitch).not.toBeChecked();
  await expect(
    form.getByText("New items start hidden from players."),
  ).toBeVisible();
  await form.getByRole("button", { name: "Save", exact: true }).click();

  // Saving from the panel-opened form lands back on the phone hub
  // (the section panel is not mounted there), so open the NPCs
  // section from the hub before asserting inside it. On desktop
  // the panel is already on the page.
  if (opts.touchSize) {
    await page
      .getByRole("navigation", { name: "Adventure section hub" })
      .getByRole("button", { name: /^NPCs/ })
      .click();
  }
  const npcsPanel = page.locator("#playset-section-npcs");
  await expect(
    npcsPanel.getByRole("heading", { name: NPC_NAME }),
  ).toBeVisible();
  await expect(npcsPanel.getByText("Hidden from players")).toBeVisible();
  await expect(page.getByText(PANEL_TEXT, { exact: true })).toHaveCount(0);
}

/** Saves a place by hand in the pass adventure. */
export async function driveAdventurePlace(
  page: Page,
  world: SetupPassWorld,
  opts: SetupPassOptions,
  onScreen?: () => Promise<void>,
): Promise<void> {
  await signInAs(
    page,
    world.config,
    world.gm,
    `/adventures/${requireAdventureId(world)}?section=locations`,
  );
  const addPlace = page.getByRole("button", { name: "Add place" });
  await expect(addPlace).toBeVisible();
  await checkLayout(page, addPlace, opts);

  await addPlace.click();
  const form = page.getByRole("dialog");
  await expect(form).toBeVisible();
  await onScreen?.();
  await checkLayout(
    page,
    form.getByRole("button", { name: "Save", exact: true }),
    opts,
  );
  await form.getByLabel("Name", { exact: true }).fill(PLACE_NAME);
  await form
    .getByLabel("Descriptor", { exact: true })
    .fill("Lantern-lit quay where the tide bells ring");
  await form
    .getByLabel("Trouble", { exact: true })
    .fill("Smugglers use the fog cellars");
  await form
    .getByLabel("Location features", { exact: true })
    .fill("Tide gate, fish market, fog cellars");
  await form
    .getByLabel("Public note", { exact: true })
    .fill("Ask for a boat at the tide gate.");
  await form
    .getByLabel("GM-only note", { exact: true })
    .fill("The harbormaster takes a cut of every run.");
  await form.getByRole("button", { name: "Save", exact: true }).click();

  const locationsPanel = page.locator("#playset-section-locations");
  await expect(
    locationsPanel.getByRole("heading", { name: PLACE_NAME }),
  ).toBeVisible();
  await expect(locationsPanel.getByText("Hidden from players")).toBeVisible();
  await expect(
    locationsPanel.getByText(
      "Descriptor: Lantern-lit quay where the tide bells ring",
    ),
  ).toBeVisible();
}

/** Saves a lore entry by hand in the pass adventure. */
export async function driveAdventureLore(
  page: Page,
  world: SetupPassWorld,
  opts: SetupPassOptions,
  onScreen?: () => Promise<void>,
): Promise<void> {
  await signInAs(
    page,
    world.config,
    world.gm,
    `/adventures/${requireAdventureId(world)}?section=lore`,
  );
  const addLore = page.getByRole("button", { name: "Add lore entry" });
  await expect(addLore).toBeVisible();
  await checkLayout(page, addLore, opts);

  await addLore.click();
  const form = page.getByRole("dialog");
  await expect(form).toBeVisible();
  await onScreen?.();
  await checkLayout(
    page,
    form.getByRole("button", { name: "Save", exact: true }),
    opts,
  );
  await form.getByLabel("Name", { exact: true }).fill(LORE_NAME);
  await form
    .getByLabel("Public note", { exact: true })
    .fill("It rings under the harbour at low tide.");
  await form
    .getByLabel("GM-only note", { exact: true })
    .fill("Whoever hears it owes the sea a name.");
  await form.getByRole("button", { name: "Save", exact: true }).click();

  const lorePanel = page.locator("#playset-section-lore");
  await expect(
    lorePanel.getByRole("heading", { name: LORE_NAME }),
  ).toBeVisible();
  await expect(lorePanel.getByText("Hidden from players")).toBeVisible();
  await expect(
    lorePanel.getByText("It rings under the harbour at low tide."),
  ).toBeVisible();
}

/** Saves a random table by hand in the pass adventure (the #745 form, verbatim). */
export async function driveAdventureRandomTable(
  page: Page,
  world: SetupPassWorld,
  opts: SetupPassOptions,
  onScreen?: () => Promise<void>,
): Promise<void> {
  await signInAs(
    page,
    world.config,
    world.gm,
    `/adventures/${requireAdventureId(world)}?section=tables`,
  );
  const addTable = page.getByRole("button", { name: "Add table" });
  await expect(addTable).toBeVisible();
  await checkLayout(page, addTable, opts);

  await addTable.click();
  const form = page.getByRole("dialog");
  await expect(form).toBeVisible();
  await onScreen?.();
  await checkLayout(
    page,
    form.getByRole("button", { name: "Save", exact: true }),
    opts,
  );
  await form.getByLabel("Name", { exact: true }).fill(RANDOM_TABLE_NAME);
  await form.getByLabel("Die size", { exact: true }).fill("6");
  const switchControl = form.getByRole("checkbox", {
    name: "Players can see this",
  });
  await expect(switchControl).not.toBeChecked();
  await expect(
    form.getByText("New items start hidden from players."),
  ).toBeVisible();

  for (let index = 0; index < RUMOUR_ROWS.length; index += 1) {
    await form
      .getByRole("button", { name: "Add random table row" })
      .click();
    await form
      .getByLabel(`Row ${index + 1} low`, { exact: true })
      .fill(String(index + 1));
    await form
      .getByLabel(`Row ${index + 1} high`, { exact: true })
      .fill(String(index + 1));
    await form
      .getByLabel(`Row ${index + 1} result`, { exact: true })
      .fill(RUMOUR_ROWS[index]);
  }

  await form.getByRole("button", { name: "Save", exact: true }).click();

  const tablesPanel = page.locator("#playset-section-tables");
  await expect(
    tablesPanel.getByRole("heading", { name: RANDOM_TABLE_NAME, exact: true }),
  ).toBeVisible();
  await expect(tablesPanel.getByText("Hidden from players")).toBeVisible();
  await expect(tablesPanel.getByText("Die: d6")).toBeVisible();
  for (let index = 0; index < RUMOUR_ROWS.length; index += 1) {
    await expect(
      tablesPanel.getByText(`${index + 1}: ${RUMOUR_ROWS[index]}`, {
        exact: true,
      }),
    ).toBeVisible();
  }
}

/** Sends a message to the stand-in model in a builder already open. */
async function sendHelloToBuilder(page: Page): Promise<void> {
  await expect(page.getByRole("combobox", { name: "Model" })).toHaveValue(
    "live-chat-model",
  );
  const messageBox = page.getByPlaceholder(/Ask the builder/);
  await expect(messageBox).toBeVisible();
  await messageBox.fill("hello");
  await expect(
    page.getByRole("button", { name: "Send to builder" }),
  ).toBeEnabled();
  await page.getByRole("button", { name: "Send to builder" }).click();
  await expect(page.getByText("Hello traveller")).toBeVisible();
  await expect(page.getByText("hello", { exact: true })).toBeVisible();
}

/** The adventure builder: layout check on the message box, then a stand-in send. */
export async function driveAdventureBuilder(
  page: Page,
  world: SetupPassWorld,
  opts: SetupPassOptions,
): Promise<void> {
  await signInAs(
    page,
    world.config,
    world.gm,
    `/adventures/${requireAdventureId(world)}/builder`,
  );
  await expect(
    page.getByRole("heading", { name: "Conversation", exact: true }),
  ).toBeVisible();
  await checkLayout(page, page.getByPlaceholder(/Ask the builder/), opts);
  await sendHelloToBuilder(page);
}

/** The ruleset builder: copy at desktop width, then a stand-in send. */
export async function driveRulesetBuilder(
  page: Page,
  world: SetupPassWorld,
  opts: SetupPassOptions,
): Promise<void> {
  // The copy takes the desktop width: at phone width the Copy
  // button collapses into the row's menu on the Rulesets page.
  await page.setViewportSize(DESKTOP_VIEWPORT);
  await signInAs(page, world.config, world.gm, "/rulesets");
  await expect(
    page.getByRole("heading", { name: "Starforged", exact: true }),
  ).toBeVisible();
  const copyId = await copyRulesetKeepingNameAndGetId(
    page,
    world.gm,
    "Starforged",
  );
  world.rulesetIds.push(copyId);

  await page.setViewportSize(opts.viewport);
  await signInAs(page, world.config, world.gm, `/rulesets/${copyId}/builder`);
  await expect(page).toHaveURL(new RegExp(`/rulesets/${copyId}/builder$`));
  await expect(
    page.getByRole("heading", { name: "Conversation", exact: true }),
  ).toBeVisible();
  await checkLayout(page, page.getByPlaceholder(/Ask the builder/), opts);
  await sendHelloToBuilder(page);
}

/**
 * From the adventure's page (whose Start campaign link the hub
 * check uses now that items are saved), the four New campaign
 * steps to Create campaign; stops there, opening the campaign is
 * the campaign screen, out of scope for this ticket.
 */
export async function driveNewCampaignSteps(
  page: Page,
  world: SetupPassWorld,
  opts: SetupPassOptions,
  onScreen?: () => Promise<void>,
  onRulesStep?: () => Promise<void>,
): Promise<void> {
  await signInAs(
    page,
    world.config,
    world.gm,
    `/adventures/${requireAdventureId(world)}`,
  );
  const startCampaign = page.getByRole("link", {
    name: "Start campaign",
    exact: true,
  });
  await expect(startCampaign).toBeVisible();
  await checkLayout(page, startCampaign, opts);
  await startCampaign.click();
  await expect(
    page.getByRole("heading", {
      name: `New campaign from ${world.adventureName}`,
      level: 1,
    }),
  ).toBeVisible();
  await expect(page).toHaveURL(/\/campaigns\/new\?adventure=[^&]+/);
  await onScreen?.();

  const nextRules = page.getByRole("button", { name: "Next: Rules" });
  await expect(nextRules).toBeVisible();
  await checkLayout(page, nextRules, opts);
  await page.getByLabel("Campaign name").fill(world.campaignName);
  await nextRules.click();

  await expect(page.getByText("Step 2 of 4")).toBeVisible();
  await onScreen?.();
  await onRulesStep?.();
  const nextAdventure = page.getByRole("button", {
    name: "Next: Adventure",
  });
  await expect(nextAdventure).toBeVisible();
  await checkLayout(page, nextAdventure, opts);
  await nextAdventure.click();

  await expect(page.getByText("Step 3 of 4")).toBeVisible();
  await onScreen?.();
  const adventureRadio = page.getByRole("radio", {
    name: new RegExp(world.adventureName),
  });
  if (!(await adventureRadio.isChecked())) {
    await adventureRadio.check();
  }
  await expect(adventureRadio).toBeChecked();
  const nextInvite = page.getByRole("button", { name: "Next: Invite" });
  await expect(nextInvite).toBeVisible();
  await checkLayout(page, nextInvite, opts);
  await nextInvite.click();

  await expect(page.getByText("Step 4 of 4")).toBeVisible();
  await onScreen?.();
  const createCampaign = page.getByRole("button", {
    name: "Create campaign",
  });
  await expect(createCampaign).toBeVisible();
  await checkLayout(page, createCampaign, opts);
  await createCampaign.click();

  const joinField = page.getByLabel("Join link");
  await expect(joinField).toHaveValue(/\/campaigns\/[^/]+\/join$/, {
    timeout: 30000,
  });
  const joinValue = await joinField.inputValue();
  world.campaignId = new URL(joinValue).pathname.split("/")[2] ?? "";
  expect(world.campaignId).not.toBe("");
  world.campaignIds.push(world.campaignId);
  await expect(page.getByRole("button", { name: "Copy" })).toBeVisible();
  // At phone width the long from-adventure header leaves the join
  // field under the sticky steps footer at the initial scroll
  // position (CI screenshot, PR #1291 run 2); scrolling to the
  // link, as a user sharing it would, puts it above the footer.
  await joinField.scrollIntoViewIfNeeded();

  const openCampaign = page.getByRole("button", {
    name: "Open the campaign",
  });
  await expect(openCampaign).toBeVisible();
  await checkLayout(page, openCampaign, opts);
}

/** Opens the join link as the second user and joins from the join page. */
export async function driveJoinPage(
  page: Page,
  world: SetupPassWorld,
  opts: SetupPassOptions,
): Promise<void> {
  if (!world.campaignId) {
    throw new Error(
      "e2e setup pass: no campaign id recorded (the steps test must create the campaign first; it may have failed, restarting the worker and its state)",
    );
  }
  await signInAs(
    page,
    world.config,
    world.player,
    `/campaigns/${world.campaignId}/join`,
  );
  await expect(
    page.getByRole("heading", { name: `Join ${world.campaignName}` }),
  ).toBeVisible();
  const join = page.getByRole("button", {
    name: `Join ${world.campaignName}`,
    exact: true,
  });
  await expect(join).toBeVisible();
  await checkLayout(page, join, opts);
  await join.click();
  await expect(page).toHaveURL(/\/campaigns\/[^/]+$/);
  await expect(
    page.getByRole("heading", { name: world.campaignName }),
  ).toBeVisible();
}

export interface StandInModel {
  target: ComposeTarget;
  fake: FakeAssistantUpstream;
  functionsBase: string;
  configured: boolean;
}

const FAKE_PORT = Number(process.env.E2E_FAKE_LLM_PORT ?? 4043);
const TEST_API_KEY = "sk-e2e-setup-pass-key-001";

/** Points the functions container at the stand-in model, as in the builder specs. */
export async function startStandInModel(
  config: StackConfig,
): Promise<StandInModel> {
  const functionsBase = `${config.url.replace(/\/+$/, "")}/functions/v1`;
  const envFile = resolveEnvFile(process.env.ENV_FILE ?? ".env.live");
  const vars = readEnvFile(envFile);
  if ((vars.GM_ASSISTANT_ENDPOINT ?? "").trim() !== "") {
    throw new Error(
      "e2e: GM_ASSISTANT_ENDPOINT must be blank in the copy env file so the builder starts from the pristine stack",
    );
  }
  const target = detectComposeProject(envFile);
  const fake = await startFakeAssistantUpstream(FAKE_PORT);
  try {
    recreateFunctionsContainer(target, {
      GM_ASSISTANT_ENDPOINT: fake.containerUrl,
      GM_ASSISTANT_API_KEY: TEST_API_KEY,
      GM_ASSISTANT_ALLOWED_MODELS: "",
    });
    await waitForFunctionsReady(functionsBase);
  } catch (error) {
    // Restore the container and free the port, or the leak fails
    // the very next spec file in this workers: 1 run.
    recreateFunctionsContainer(target, {});
    await waitForFunctionsReady(functionsBase).catch(() => undefined);
    await fake.close().catch(() => undefined);
    throw error;
  }
  return { target, fake, functionsBase, configured: true };
}

/** Restores the functions container and closes the stand-in model. */
export async function stopStandInModel(model: StandInModel): Promise<void> {
  try {
    if (model.configured) {
      recreateFunctionsContainer(model.target, {});
      await waitForFunctionsReady(model.functionsBase).catch(
        () => undefined,
      );
    }
  } finally {
    await model.fake.close().catch(() => undefined);
  }
}

/** Deletes everything the pass created: campaign (and its world), adventure, rulesets, people. */
export async function cleanupWorld(world: SetupPassWorld): Promise<void> {
  for (const campaignId of world.campaignIds) {
    const { data } = await adminClient(world.config)
      .from("campaigns")
      .select("world_id")
      .eq("id", campaignId)
      .maybeSingle();
    await deleteCampaignAsAdmin(world.config, campaignId).catch(() => {});
    const worldId = data?.world_id as string | undefined;
    if (worldId) {
      await adminClient(world.config)
        .from("worlds")
        .delete()
        .eq("id", worldId)
        .then(() => undefined, () => undefined);
    }
  }
  for (const name of world.playsetNames) {
    await adminClient(world.config)
      .from("playsets")
      .delete()
      .eq("name", name)
      .then(() => undefined, () => undefined);
  }
  for (const id of world.rulesetIds) {
    await adminClient(world.config)
      .from("rulesets")
      .delete()
      .eq("id", id)
      .then(() => undefined, () => undefined);
  }
  // Name sweeps for rows created but never recorded by id (their
  // landing assert failed first): the names are stamped unique to
  // this run, and the copy name is scoped to this creator.
  const { data: namedCampaigns } = await adminClient(world.config)
    .from("campaigns")
    .select("id,world_id")
    .eq("name", world.campaignName);
  for (const row of namedCampaigns ?? []) {
    const named = row as { id: string; world_id: string | null };
    await deleteCampaignAsAdmin(world.config, named.id).catch(() => {});
    if (named.world_id) {
      await adminClient(world.config)
        .from("worlds")
        .delete()
        .eq("id", named.world_id)
        .then(() => undefined, () => undefined);
    }
  }
  for (const name of [world.rulesetName, "Copy of Starforged"]) {
    await adminClient(world.config)
      .from("rulesets")
      .delete()
      .eq("name", name)
      .eq("creator", world.gm.userId)
      .then(() => undefined, () => undefined);
  }
  await deletePerson(world.config, world.player.userId).catch(() => {});
  await deletePerson(world.config, world.gm.userId).catch(() => {});
}
