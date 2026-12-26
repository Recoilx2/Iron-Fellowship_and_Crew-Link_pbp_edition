import { afterEach, describe, expect, it } from "vitest";

import { getSupabaseClient } from "config/supabase.config";
import {
  BUILDER_DOCUMENTS_BUCKET,
  MAX_BUILDER_DOCUMENT_BYTES,
  listPlaysetBuilderDocuments,
  playsetBuilderDocumentPath,
  removeBuilderDocument,
  uploadPlaysetBuilderDocument,
} from "api-calls/rulesets/builderDocuments";
import {
  createPerson,
  deletePerson,
  liveStackConfig,
  adminClient,
  type LivePerson,
  type LiveStackConfig,
} from "api-calls/testing/liveHarness";

const config = liveStackConfig();

async function signInAs(person: LivePerson): Promise<void> {
  const { error } = await getSupabaseClient().auth.signInWithPassword({
    email: person.email,
    password: person.password,
  });
  if (error) throw error;
}

async function signOut(): Promise<void> {
  await getSupabaseClient().auth.signOut();
}

const ADVENTURE_TEXT = "# Invented adventure\n\nWhen the lantern is lit, roll twice.\n";
const IMAGE_NAME = "harbour-map.png";
const DOCUMENT_NAME = "invented-adventure.md";

// A real 1x1 PNG, invented for the tests (as in the e2e image specs).
const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=",
  "base64"
);

function markdownFile(): File {
  return new File([ADVENTURE_TEXT], DOCUMENT_NAME, {
    type: "text/markdown",
  });
}

function pngFile(): File {
  return new File([TINY_PNG], IMAGE_NAME, { type: "image/png" });
}

async function readStoredBytes(
  person: LivePerson,
  path: string
): Promise<Uint8Array> {
  const { data, error } = await person.client.storage
    .from(BUILDER_DOCUMENTS_BUCKET)
    .download(path);
  if (error || !data) {
    throw new Error(`stored file unreadable: ${error?.message}`);
  }
  return new Uint8Array(await data.arrayBuffer());
}

// Seam under test: the private builder-documents bucket and the client
// calls over it for the builder for a playset (#377, decision #359).
// A PNG and a Markdown document upload under the playset's folder; the
// uploader reads them back, another user cannot read either even with
// its path, and the bucket refuses a type outside its pinned list.
describe.skipIf(!config)("documents for the builder for a playset end to end", () => {
  const cfg = config as LiveStackConfig;
  let people: LivePerson[] = [];
  const storedPaths: string[] = [];

  afterEach(async () => {
    // A failed run may leave a file behind; clear any this suite stored
    // with the service key before the people go.
    if (storedPaths.length > 0) {
      await adminClient(cfg)
        .storage.from(BUILDER_DOCUMENTS_BUCKET)
        .remove(storedPaths.splice(0))
        .catch(() => {});
    }
    await signOut().catch(() => {});
    await Promise.all(
      people.map((person) => deletePerson(cfg, person.userId).catch(() => {}))
    );
    people = [];
  });

  it("lets the uploader read a playset PNG and document and nobody else, and refuses an unlisted type", { timeout: 120000 }, async () => {
    const owner = await createPerson(cfg, "owner");
    const other = await createPerson(cfg, "other");
    people.push(owner, other);
    const playsetId = crypto.randomUUID();

    await signInAs(owner);
    const image = await uploadPlaysetBuilderDocument(
      owner.userId,
      playsetId,
      pngFile()
    );
    storedPaths.push(image.path);
    expect(image.path).toBe(
      playsetBuilderDocumentPath(owner.userId, playsetId, IMAGE_NAME)
    );
    expect(image.path).toBe(
      `${owner.userId}/playset-${playsetId}/${IMAGE_NAME}`
    );
    expect(image.name).toBe(IMAGE_NAME);
    expect(image.size).toBe(TINY_PNG.length);

    const document = await uploadPlaysetBuilderDocument(
      owner.userId,
      playsetId,
      markdownFile()
    );
    storedPaths.push(document.path);
    expect(document.path).toBe(
      `${owner.userId}/playset-${playsetId}/${DOCUMENT_NAME}`
    );

    // The uploader lists both files and reads their bytes back.
    await expect(
      listPlaysetBuilderDocuments(owner.userId, playsetId)
    ).resolves.toEqual([image, document]);
    await expect(readStoredBytes(owner, image.path)).resolves.toEqual(
      new Uint8Array(TINY_PNG)
    );
    const storedText = await owner.client.storage
      .from(BUILDER_DOCUMENTS_BUCKET)
      .download(document.path);
    if (storedText.error || !storedText.data) {
      throw new Error(
        `stored document unreadable: ${storedText.error?.message}`
      );
    }
    await expect(storedText.data.text()).resolves.toBe(ADVENTURE_TEXT);

    // Another user cannot read either file even with its exact path,
    // and cannot list the owner's playset folder.
    for (const path of [image.path, document.path]) {
      const outsiderDownload = await other.client.storage
        .from(BUILDER_DOCUMENTS_BUCKET)
        .download(path);
      expect(outsiderDownload.error).not.toBeNull();
    }
    const outsiderList = await other.client.storage
      .from(BUILDER_DOCUMENTS_BUCKET)
      .list(`${owner.userId}/playset-${playsetId}`);
    expect(outsiderList.data ?? []).toEqual([]);

    // Nor can they delete the image: it still reads for its uploader.
    const outsiderRemove = await other.client.storage
      .from(BUILDER_DOCUMENTS_BUCKET)
      .remove([image.path]);
    expect(outsiderRemove.error).toBeNull();
    expect(outsiderRemove.data ?? []).toEqual([]);
    await signInAs(owner);
    await expect(readStoredBytes(owner, image.path)).resolves.toEqual(
      new Uint8Array(TINY_PNG)
    );

    // The bucket pins its types to stored text plus the three image
    // types, keeps the 10 MB cap, and refuses a type outside the list
    // even in the uploader's own playset folder.
    const { data: bucket, error } = await adminClient(cfg).storage.getBucket(
      BUILDER_DOCUMENTS_BUCKET
    );
    expect(error).toBeNull();
    expect(bucket?.public).toBe(false);
    expect(bucket?.file_size_limit).toBe(MAX_BUILDER_DOCUMENT_BYTES);
    expect([...(bucket?.allowed_mime_types ?? [])].sort()).toEqual(
      ["image/jpeg", "image/png", "image/webp", "text/plain"].sort()
    );
    const refused = await owner.client.storage
      .from(BUILDER_DOCUMENTS_BUCKET)
      .upload(
        `${owner.userId}/playset-${playsetId}/harbour-map.gif`,
        new Blob(["GIF89a invented"], { type: "image/gif" }),
        { contentType: "image/gif" }
      );
    expect(refused.error).not.toBeNull();

    // The uploader deletes the image, and it is gone from the listing
    // and by path; the document remains.
    await removeBuilderDocument(image.path);
    storedPaths.splice(storedPaths.indexOf(image.path), 1);
    await expect(
      listPlaysetBuilderDocuments(owner.userId, playsetId)
    ).resolves.toEqual([document]);
    const reread = await owner.client.storage
      .from(BUILDER_DOCUMENTS_BUCKET)
      .download(image.path);
    expect(reread.error).not.toBeNull();
  });

  it("refuses another user uploading into the owner's playset folder", { timeout: 90000 }, async () => {
    const owner = await createPerson(cfg, "owner");
    const other = await createPerson(cfg, "other");
    people.push(owner, other);
    const playsetId = crypto.randomUUID();

    await signInAs(other);
    await expect(
      uploadPlaysetBuilderDocument(owner.userId, playsetId, pngFile())
    ).rejects.toBeTruthy();

    await signInAs(owner);
    await expect(
      listPlaysetBuilderDocuments(owner.userId, playsetId)
    ).resolves.toEqual([]);
  });
});
