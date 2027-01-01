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

/**
 * The adventure's Pictures section (#843, spec #708): the creator's
 * picture library with its search and kind chips, the picture form it
 * opens, and the delete that takes a picture's record and its stored
 * file. Previews load through a storage download with the viewer's
 * own token -- never a signed URL -- so the specs watch the page's
 * requests for one and fail if a signature is asked for.
 *
 * The adventure is seeded with three pictures (their records inserted
 * as the creator, their files uploaded to the `picture-library`
 * bucket) and one handout that holds nothing but the harbour map, so
 * deleting that picture is refused and the refusal names the
 * handout.
 */

const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1440, height: 900 };
const stamp = Date.now();
const adventureName = `E2E Pictures Coast ${stamp}`;
const harbourCaption = `Saltmere harbour at low tide ${stamp}`;
const editedHarbourCaption = `Saltmere harbour at dawn ${stamp}`;
const anselmCaption = `Brother Anselm, keeper of the ledger ${stamp}`;
const eelCaption = `The eel market at dusk ${stamp}`;
const handoutTitle = `Wanted: the bell thief ${stamp}`;
/**
 * The harbour map's caption changes in the first test and the later
 * two run against the same seeded adventure, so they find its card by
 * the words it keeps.
 */
const harbourCardName = /^Saltmere harbour at/;

interface SeededPicture {
  id: string;
  digest: string;
  storageName: string;
  previewName: string;
}

async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

test.describe("the adventure's Pictures section", () => {
  // Each test loads the page a couple of times and nothing in it waits on
  // a fixed delay, so a minute is generous; a slower timeout would only
  // stretch a failing run, and the whole suite shares one 30-minute job.
  test.setTimeout(60_000);

  let config: StackConfig;
  let creator: E2EPerson;
  let adventureId: string;
  let harbour: SeededPicture;
  let anselm: SeededPicture;
  let eels: SeededPicture;

  test.beforeAll(async ({ browser }) => {
    config = stackConfig();
    creator = await createPerson(config, "e2e-playset-pictures-creator");

    // A real PNG's bytes, painted in the browser rather than pasted in
    // as a base64 blob, so every preview decodes as an image.
    const context = await browser.newContext();
    const page = await context.newPage();
    const dataUrl = await page.evaluate(() => {
      const canvas = document.createElement("canvas");
      canvas.width = 8;
      canvas.height = 6;
      const drawing = canvas.getContext("2d");
      if (drawing) {
        drawing.fillStyle = "#2c4a63";
        drawing.fillRect(0, 0, 8, 6);
      }
      return canvas.toDataURL("image/png");
    });
    await context.close();
    const pngBytes = Buffer.from(dataUrl.split(",")[1], "base64");

    const failOn = (what: string, message: string | undefined) => {
      if (message) {
        throw new Error(`e2e: could not insert ${what}: ${message}`);
      }
    };

    const adventure = await creator.client
      .from("playsets")
      .insert({
        name: adventureName,
        creator: creator.userId,
        description: `E2E pictures description ${stamp}`,
      })
      .select("id")
      .single();
    failOn("adventure", adventure.error?.message);
    adventureId = adventure.data!.id;

    const seedPicture = async (seed: {
      tag: string;
      caption: string;
      fileName: string;
      kind: string;
      tags: string[];
      revealed: boolean;
    }): Promise<SeededPicture> => {
      const digest = await sha256Hex(`e2e-${stamp}-${seed.tag}`);
      const storageName = `playsets/${adventureId}/${digest}.png`;
      const previewName = `playsets/${adventureId}/${digest}-preview.jpg`;
      for (const path of [storageName, previewName]) {
        const uploaded = await creator.client.storage
          .from("picture-library")
          .upload(path, new Blob([pngBytes], { type: "image/png" }), {
            contentType: "image/png",
          });
        failOn(`the picture file ${path}`, uploaded.error?.message);
      }
      const record = await creator.client
        .from("playset_pictures")
        .insert({
          playset_id: adventureId,
          storage_name: storageName,
          preview_name: previewName,
          digest,
          original_file_name: seed.fileName,
          mime_type: "image/png",
          size_bytes: pngBytes.byteLength,
          width: 8,
          height: 6,
          caption: seed.caption,
          tags: seed.tags,
          kind: seed.kind,
          shared_with_players: seed.revealed,
        })
        .select("id")
        .single();
      failOn("the picture record", record.error?.message);
      return {
        id: record.data!.id,
        digest,
        storageName,
        previewName,
      };
    };

    harbour = await seedPicture({
      tag: "harbour",
      caption: harbourCaption,
      fileName: "saltmere-harbour.png",
      kind: "map",
      tags: ["harbour"],
      revealed: false,
    });
    anselm = await seedPicture({
      tag: "anselm",
      caption: anselmCaption,
      fileName: "brother-anselm.png",
      kind: "portrait",
      tags: ["anselm"],
      revealed: false,
    });
    eels = await seedPicture({
      tag: "eels",
      caption: eelCaption,
      fileName: "eel-market.png",
      kind: "other",
      tags: ["market"],
      revealed: true,
    });

    // A handout whose only content is the harbour map: the library
    // refuses to delete that picture, naming the handout.
    const handout = await creator.client.from("playset_handouts").insert({
      playset_id: adventureId,
      title: handoutTitle,
      text: "",
      picture_id: harbour.id,
    });
    failOn("the handout", handout.error?.message);

    // One person besides the pictures: an adventure whose only content
    // is its picture library still reads as empty (#748) and leads with
    // the empty-state panel, which would push the phone section view's
    // back bar below the fold this spec checks.
    const keeper = await creator.client.from("playset_npcs").insert({
      playset_id: adventureId,
      name: `E2E Harbour keeper ${stamp}`,
      shared_with_players: false,
      image_filenames: [],
    });
    failOn("the adventure's person", keeper.error?.message);
  });

  test.afterAll(async () => {
    if (config && adventureId) {
      const seeded = [harbour, anselm, eels].filter(Boolean);
      const paths = seeded.flatMap((picture) => [
        picture.storageName,
        picture.previewName,
      ]);
      if (paths.length > 0) {
        // The creator may remove files of an adventure they still own;
        // once the adventure row is gone the bucket refuses.
        await creator.client.storage.from("picture-library").remove(paths);
      }
      await adminClient(config).from("playsets").delete().eq("id", adventureId);
    }
    if (config && creator) {
      await deletePerson(config, creator.userId).catch(() => {});
    }
  });

  test("the creator searches by a caption prefix, filters by kind, edits a caption, tags and kind, and a reload keeps them", async ({
    page,
  }) => {
    const requests: string[] = [];
    page.on("request", (request) => requests.push(request.url()));

    await page.setViewportSize(DESKTOP);
    await signInAs(page, config, creator, `/adventures/${adventureId}`);

    // The section list carries the library's size.
    const sectionList = page.getByRole("navigation", {
      name: "Adventure sections",
    });
    const picturesEntry = sectionList.getByRole("button", {
      name: /^Pictures/,
    });
    await expect
      .poll(async () =>
        (await picturesEntry.textContent())?.trim().replace(/\s+/g, " ")
      )
      .toBe("Pictures 3");

    const search = page.getByRole("textbox", {
      name: "Search by name, caption or tag",
    });
    const anselmCard = page.getByRole("button", { name: anselmCaption });
    const harbourCard = page.getByRole("button", { name: harbourCaption });
    const eelsCard = page.getByRole("button", { name: eelCaption });

    // Every picture of the library shows, its preview loaded through a
    // storage download with the viewer's own token.
    await expect(anselmCard).toBeVisible();
    await expect(harbourCard).toBeVisible();
    await expect(eelsCard).toBeVisible();
    await expect
      .poll(async () =>
        harbourCard
          .locator("img")
          .evaluate((img) => (img as HTMLImageElement).naturalWidth)
      )
      .toBeGreaterThan(0);
    // Only the revealed picture carries the chip.
    await expect(page.getByText("Revealed at start")).toHaveCount(1);

    // A word prefix in the caption finds one picture.
    await search.fill("anse");
    await expect(anselmCard).toBeVisible();
    await expect(harbourCard).toHaveCount(0);

    await search.fill("");
    await expect(harbourCard).toBeVisible();

    // The Map chip narrows the grid to the harbour map.
    await page.getByRole("button", { name: "Map", exact: true }).click();
    await expect(harbourCard).toBeVisible();
    await expect(anselmCard).toHaveCount(0);
    await expect(eelsCard).toHaveCount(0);

    // The picture opens the form: the full file, its facts, and the
    // reveal switch off, as a hidden picture is.
    await harbourCard.click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByLabel("Caption")).toHaveValue(harbourCaption);
    await expect(
      dialog.getByLabel("Revealed when a campaign starts")
    ).not.toBeChecked();
    await expect
      .poll(async () =>
        dialog
          .getByRole("img", { name: harbourCaption })
          .evaluate((img) => (img as HTMLImageElement).naturalWidth)
      )
      .toBeGreaterThan(0);

    await dialog.getByLabel("Caption").fill(editedHarbourCaption);
    await dialog.getByLabel("Tags").fill("harbour, tide");
    await dialog.getByLabel("Kind").click();
    await page.getByRole("option", { name: "Lore", exact: true }).click();
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(dialog).toHaveCount(0);

    // Back to the whole library: the picture is a lore picture now.
    await page.getByRole("button", { name: "All", exact: true }).click();
    const renamed = page.getByRole("button", { name: editedHarbourCaption });
    await expect(renamed).toBeVisible();

    // A reload keeps the caption, the tags and the kind.
    await page.reload();
    await expect(renamed).toBeVisible();
    await page.getByRole("button", { name: "Lore", exact: true }).click();
    await expect(renamed).toBeVisible();
    await expect(page.getByRole("button", { name: anselmCaption })).toHaveCount(
      0
    );
    await renamed.click();
    await expect(page.getByRole("dialog").getByLabel("Tags")).toHaveValue(
      "harbour, tide"
    );

    // Previews and the full file both came through a download of the
    // bucket's file with the viewer's own token; no signed URL was
    // asked for.
    expect(requests.filter((url) => url.includes("/object/sign/"))).toEqual([]);
    expect(
      requests.some((url) =>
        url.includes(`/picture-library/playsets/${adventureId}/`)
      )
    ).toBe(true);
  });

  test("deleting a picture asks first and takes it away, while a handout's only picture is refused by name", async ({
    page,
  }) => {
    await page.setViewportSize(DESKTOP);
    await signInAs(page, config, creator, `/adventures/${adventureId}`);

    const eelsCard = page.getByRole("button", { name: eelCaption });
    await expect(eelsCard).toBeVisible();
    await eelsCard.click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "Delete picture" }).click();

    // It asks before deleting.
    const prompt = page
      .getByRole("dialog")
      .filter({ hasText: `Delete ${eelCaption}` });
    await expect(prompt).toBeVisible();
    await prompt.getByRole("button", { name: "Delete", exact: true }).click();

    await expect(dialog).toHaveCount(0);
    await expect(eelsCard).toHaveCount(0);
    await page.reload();
    await expect(page.getByRole("button", { name: eelCaption })).toHaveCount(0);
    const harbourCard = page.getByRole("button", { name: harbourCardName });
    await expect(harbourCard).toBeVisible();

    // The handout holds nothing but the harbour map: the refusal names it.
    await harbourCard.click();
    const harbourDialog = page.getByRole("dialog");
    await harbourDialog.getByRole("button", { name: "Delete picture" }).click();
    await page
      .getByRole("dialog")
      .filter({ hasText: /^Delete Saltmere harbour at/ })
      .getByRole("button", { name: "Delete", exact: true })
      .click();

    await expect(
      harbourDialog.getByText(
        new RegExp(`is all the handout "${handoutTitle}" holds`)
      )
    ).toBeVisible();
    await harbourDialog.getByRole("button", { name: "Cancel" }).click();
    await expect(harbourCard).toBeVisible();
  });

  test("at 390x844 the layout check passes on the section with its chips wrapping, and on the picture form", async ({
    page,
  }) => {
    await page.setViewportSize(PHONE);
    // The hub, then its Pictures tile, as a reader reaches the section on
    // a phone (the shared link into a section scrolls the page to its
    // panel, which the layout check reads as "scrolled on load").
    await signInAs(page, config, creator, `/adventures/${adventureId}`);
    const hub = page.getByRole("navigation", { name: "Adventure section hub" });
    await expect(hub).toBeVisible();
    await hub.getByRole("button", { name: /^Pictures/ }).click();

    const backButton = page.getByRole("button", { name: "Back to sections" });
    await expect(backButton).toBeVisible();
    const search = page.getByRole("textbox", {
      name: "Search by name, caption or tag",
    });
    await expect(search).toBeVisible();
    await expect(layoutCheck(page, backButton)).resolves.toBeUndefined();

    // The kind chips wrap instead of scrolling off the screen.
    const chips = page.getByRole("button", {
      name: /^(All|Map|Portrait|Handout|Lore|Scene|Other)$/,
    });
    await expect(chips).toHaveCount(7);
    const chipBoxes = await chips.evaluateAll((elements) =>
      elements.map((element) => {
        const rect = element.getBoundingClientRect();
        return { top: Math.round(rect.top), right: rect.right };
      })
    );
    expect(new Set(chipBoxes.map((box) => box.top)).size).toBeGreaterThan(1);
    expect(Math.max(...chipBoxes.map((box) => box.right))).toBeLessThanOrEqual(
      PHONE.width
    );

    // The picture opens the form full screen, with Save in view.
    await page.getByRole("button", { name: harbourCardName }).click();
    const dialog = page.getByRole("dialog");
    const save = dialog.getByRole("button", { name: "Save", exact: true });
    await expect(save).toBeVisible();
    await expect(save).toBeInViewport();

    // Tapping a card below the fold scrolls the page to it, and the
    // shared layout check reads the form as it opens, with the page at
    // its top.
    await page.evaluate(() => window.scrollTo(0, 0));

    // The picture viewer opens full screen on a phone.
    await expect
      .poll(async () =>
        dialog.evaluate((element) => {
          const rect = element.getBoundingClientRect();
          return (
            rect.width >= window.innerWidth - 1 &&
            rect.height >= window.innerHeight - 1
          );
        })
      )
      .toBe(true);
    await expect(layoutCheck(page, save)).resolves.toBeUndefined();
  });
});
