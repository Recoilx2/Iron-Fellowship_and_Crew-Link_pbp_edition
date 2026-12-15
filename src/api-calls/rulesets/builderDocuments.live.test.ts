import { afterEach, describe, expect, it } from "vitest";

import { getSupabaseClient } from "config/supabase.config";
import {
  BUILDER_DOCUMENTS_BUCKET,
  MAX_BUILDER_DOCUMENT_BYTES,
  builderDocumentPath,
  listBuilderDocuments,
  removeBuilderDocument,
  uploadBuilderDocument,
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

const RULES_TEXT = "# Invented rules\n\nWhen the lantern is lit, roll twice.\n";

function markdownFile(): File {
  return new File([RULES_TEXT], "invented-rules.md", {
    type: "text/markdown",
  });
}

async function readStoredText(person: LivePerson, path: string): Promise<string> {
  const { data, error } = await person.client.storage
    .from(BUILDER_DOCUMENTS_BUCKET)
    .download(path);
  if (error || !data) {
    throw new Error(`stored document unreadable: ${error?.message}`);
  }
  return data.text();
}

// Seam under test: the private builder-documents bucket and the client
// calls over it (#324, decision #308). The uploader lists, reads and
// deletes their document; another user cannot read it even with its
// path, and cannot write into the uploader's folder.
describe.skipIf(!config)("builder documents end to end", () => {
  const cfg = config as LiveStackConfig;
  let people: LivePerson[] = [];
  const storedPaths: string[] = [];

  afterEach(async () => {
    // A failed run may leave a document behind; clear any this suite
    // stored with the service key before the people go.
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

  it("lets the uploader read their document and nobody else", { timeout: 120000 }, async () => {
    const owner = await createPerson(cfg, "owner");
    const other = await createPerson(cfg, "other");
    people.push(owner, other);
    const rulesetId = crypto.randomUUID();

    await signInAs(owner);
    const document = await uploadBuilderDocument(
      owner.userId,
      rulesetId,
      markdownFile()
    );
    storedPaths.push(document.path);
    expect(document.path).toBe(
      builderDocumentPath(owner.userId, rulesetId, "invented-rules.md")
    );
    expect(document.name).toBe("invented-rules.md");
    expect(document.size).toBe(new TextEncoder().encode(RULES_TEXT).length);

    // The uploader lists the document and reads its stored text back.
    await expect(
      listBuilderDocuments(owner.userId, rulesetId)
    ).resolves.toEqual([document]);
    await expect(readStoredText(owner, document.path)).resolves.toBe(
      RULES_TEXT
    );

    // Another user cannot read the file even with its exact path, and
    // cannot list the owner's folder.
    const outsiderDownload = await other.client.storage
      .from(BUILDER_DOCUMENTS_BUCKET)
      .download(document.path);
    expect(outsiderDownload.error).not.toBeNull();
    const outsiderList = await other.client.storage
      .from(BUILDER_DOCUMENTS_BUCKET)
      .list(`${owner.userId}/${rulesetId}`);
    expect(outsiderList.data ?? []).toEqual([]);

    // Nor can they delete it: the file still reads for its uploader.
    const outsiderRemove = await other.client.storage
      .from(BUILDER_DOCUMENTS_BUCKET)
      .remove([document.path]);
    expect(outsiderRemove.error).toBeNull();
    expect(outsiderRemove.data ?? []).toEqual([]);
    await signInAs(owner);
    await expect(readStoredText(owner, document.path)).resolves.toBe(
      RULES_TEXT
    );

    // The uploader deletes it, and it is gone from the listing and by path.
    await removeBuilderDocument(document.path);
    storedPaths.splice(storedPaths.indexOf(document.path), 1);
    await expect(
      listBuilderDocuments(owner.userId, rulesetId)
    ).resolves.toEqual([]);
    const reread = await owner.client.storage
      .from(BUILDER_DOCUMENTS_BUCKET)
      .download(document.path);
    expect(reread.error).not.toBeNull();
  });

  it("refuses another user uploading into the owner's folder", { timeout: 90000 }, async () => {
    const owner = await createPerson(cfg, "owner");
    const other = await createPerson(cfg, "other");
    people.push(owner, other);
    const rulesetId = crypto.randomUUID();

    await signInAs(other);
    await expect(
      uploadBuilderDocument(owner.userId, rulesetId, markdownFile())
    ).rejects.toBeTruthy();

    // Nothing landed for the owner, and the bucket carries the 10 MB cap
    // the client enforces.
    await signInAs(owner);
    await expect(
      listBuilderDocuments(owner.userId, rulesetId)
    ).resolves.toEqual([]);
    const { data: bucket, error } = await adminClient(cfg).storage.getBucket(
      BUILDER_DOCUMENTS_BUCKET
    );
    expect(error).toBeNull();
    expect(bucket?.public).toBe(false);
    expect(bucket?.file_size_limit).toBe(MAX_BUILDER_DOCUMENT_BYTES);
    expect(bucket?.allowed_mime_types ?? []).toContain("text/plain");
  });
});
