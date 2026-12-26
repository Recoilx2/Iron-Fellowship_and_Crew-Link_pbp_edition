import { afterEach, describe, expect, it } from "vitest";

import { getSupabaseClient } from "config/supabase.config";
import {
  PLAYSET_IMAGES_BUCKET,
  deletePlaysetImageFolder,
  getPlaysetImageUrl,
  listPlaysetImageFiles,
  playsetImageFilePath,
  uploadPlaysetImageFile,
} from "api-calls/playsets/playsetImages";
import {
  adminClient,
  createPerson,
  deletePerson,
  liveStackConfig,
  type LivePerson,
  type LiveStackConfig,
} from "api-calls/testing/liveHarness";

const config = liveStackConfig();

// The playset images calls read through the data-layer singleton, so the
// live calls below sign that client in as the acting person, as the
// app's signed-in client would.
async function signSingletonInAs(person: LivePerson): Promise<void> {
  const { error } = await getSupabaseClient().auth.signInWithPassword({
    email: person.email,
    password: person.password,
  });
  if (error) throw error;
}

async function signSingletonOut(): Promise<void> {
  await getSupabaseClient().auth.signOut();
}

function png(name = "harbour.png"): File {
  return new File([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], name, {
    type: "image/png",
  });
}

// Seam under test: the playset-images bucket and its API module (#485). A
// playset's creator uploads, lists, reads and deletes images under their
// playset's folder; another signed-in user can neither read an object
// under it with its path nor upload under that folder.
describe.skipIf(!config)("playset images", () => {
  const cfg = config as LiveStackConfig;
  let people: LivePerson[] = [];
  let playsetIds: string[] = [];

  const track = (person: LivePerson) => {
    people.push(person);
    return person;
  };

  async function listAllAsAdmin(
    prefix: string
  ): Promise<Array<{ name: string; id: string | null }>> {
    const admin = adminClient(cfg);
    const entries: Array<{ name: string; id: string | null }> = [];
    let offset = 0;
    for (;;) {
      const { data } = await admin.storage
        .from(PLAYSET_IMAGES_BUCKET)
        .list(prefix, { limit: 100, offset });
      const page = data ?? [];
      entries.push(...page);
      if (page.length < 100) {
        return entries;
      }
      offset += page.length;
    }
  }

  async function removeFolderAsAdmin(playsetId: string): Promise<void> {
    const admin = adminClient(cfg);
    const paths: string[] = [];
    for (const entry of await listAllAsAdmin(playsetId)) {
      if (entry.id) {
        paths.push(`${playsetId}/${entry.name}`);
        continue;
      }
      for (const file of await listAllAsAdmin(`${playsetId}/${entry.name}`)) {
        paths.push(`${playsetId}/${entry.name}/${file.name}`);
      }
    }
    if (paths.length > 0) {
      await admin.storage.from(PLAYSET_IMAGES_BUCKET).remove(paths);
    }
  }

  afterEach(async () => {
    await signSingletonOut().catch(() => {});
    for (const playsetId of playsetIds) {
      await removeFolderAsAdmin(playsetId).catch(() => {});
    }
    if (playsetIds.length > 0) {
      await adminClient(cfg).from("playsets").delete().in("id", playsetIds);
      playsetIds = [];
    }
    await Promise.all(
      people.map((person) => deletePerson(cfg, person.userId).catch(() => {}))
    );
    people = [];
  });

  async function createPlaysetAs(creator: LivePerson): Promise<string> {
    const { data, error } = await creator.client
      .from("playsets")
      .insert({ name: "Imaged Playset", creator: creator.userId })
      .select("id")
      .single();
    expect(error).toBeNull();
    playsetIds.push(data!.id);
    return data!.id;
  }

  it("lets the creator upload, list, read and delete an image under their playset's folder", { timeout: 60000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));
    const playsetId = await createPlaysetAs(creator);
    const itemId = crypto.randomUUID();

    await signSingletonInAs(creator);
    const filename = await uploadPlaysetImageFile(playsetId, itemId, png());
    expect(filename).toBe("harbour.png");
    expect(playsetImageFilePath(playsetId, itemId, filename)).toBe(
      `${playsetId}/${itemId}/harbour.png`
    );

    await expect(
      listPlaysetImageFiles(playsetId, itemId)
    ).resolves.toEqual(["harbour.png"]);
    await expect(
      getPlaysetImageUrl(playsetId, itemId, filename)
    ).resolves.toMatch(/^blob:/);

    // The creator's own client reads the bytes under the path too.
    const { data: bytes, error: downloadError } = await creator.client.storage
      .from(PLAYSET_IMAGES_BUCKET)
      .download(playsetImageFilePath(playsetId, itemId, filename));
    expect(downloadError).toBeNull();
    expect(bytes).not.toBeNull();

    // Deleting the whole playset folder empties it.
    await deletePlaysetImageFolder(playsetId);
    await expect(
      listPlaysetImageFiles(playsetId, itemId)
    ).resolves.toEqual([]);
  });

  it("keeps another signed-in user from reading or uploading under the creator's folder", { timeout: 60000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));
    const outsider = track(await createPerson(cfg, "outsider"));
    const playsetId = await createPlaysetAs(creator);
    const itemId = crypto.randomUUID();

    await signSingletonInAs(creator);
    const filename = await uploadPlaysetImageFile(playsetId, itemId, png());
    const path = playsetImageFilePath(playsetId, itemId, filename);

    // The outsider cannot read the object with its path, by direct
    // download or through the images API.
    const { data: outsiderBytes, error: outsiderError } =
      await outsider.client.storage
        .from(PLAYSET_IMAGES_BUCKET)
        .download(path);
    expect(outsiderBytes).toBeNull();
    expect(outsiderError).not.toBeNull();

    await signSingletonInAs(outsider);
    await expect(
      getPlaysetImageUrl(playsetId, itemId, filename)
    ).rejects.toBeTruthy();

    // Nor can the outsider upload under the creator's folder, or list it.
    await expect(
      uploadPlaysetImageFile(playsetId, itemId, png("sneaked.png"))
    ).rejects.toBeTruthy();
    const { data: listed } = await outsider.client.storage
      .from(PLAYSET_IMAGES_BUCKET)
      .list(`${playsetId}/${itemId}`);
    expect(listed ?? []).toEqual([]);

    // The creator's image is untouched by all of that.
    await signSingletonInAs(creator);
    await expect(
      listPlaysetImageFiles(playsetId, itemId)
    ).resolves.toEqual(["harbour.png"]);
  });
});
