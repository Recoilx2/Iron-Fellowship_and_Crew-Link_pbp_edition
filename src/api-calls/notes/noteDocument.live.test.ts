import { afterEach, describe, expect, it } from "vitest";
import * as Y from "yjs";
import { HocuspocusProvider } from "@hocuspocus/provider";

import { getSupabaseClient } from "config/supabase.config";
import { createCampaign } from "api-calls/campaign/createCampaign";
import { joinCampaign } from "api-calls/campaign/joinCampaign";
import { CampaignType } from "api-calls/campaign/_campaign.type";
import { getOrCreateCampaignOutline } from "api-calls/notes/campaignOutline";
import {
  campaignNoteRef,
  noteDocumentStore,
} from "api-calls/notes/noteDocument";
import { readNoteTextFromDoc } from "api-calls/notes/noteText";
import { getCampaignNoteDocumentName } from "config/hocuspocus.config";
import {
  createPerson,
  deletePerson,
  hocuspocusUrl,
  liveStackConfig,
  personToken,
  waitFor,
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

function yjsB64(text: string): string {
  const doc = new Y.Doc();
  doc.getText("body").insert(0, text);
  return Buffer.from(Y.encodeStateAsUpdate(doc)).toString("base64");
}

/**
 * The live seam of spec #424 (ticket #431): replacing a note's text
 * through the Note document module while a second client is connected
 * reaches both — the open client receives it live, and a fresh module
 * read returns it. This is the proof outline Apply and Undo now rely on
 * by writing through the module instead of their own session.
 */
describe.skipIf(!config)("note document end to end (#431)", () => {
  const cfg = config as LiveStackConfig;
  let people: LivePerson[] = [];

  afterEach(async () => {
    await signOut().catch(() => {});
    await Promise.all(
      people.map((person) => deletePerson(cfg, person.userId).catch(() => {}))
    );
    people = [];
  });

  it(
    "a replace through the module reaches a connected second client",
    { timeout: 180000 },
    async () => {
      const gm = await createPerson(cfg, "gm");
      const coGm = await createPerson(cfg, "cogm");
      people.push(gm, coGm);

      await signInAs(gm);
      const campaignId = await createCampaign({
        uid: gm.userId,
        campaignName: "Module quest",
        campaignType: CampaignType.Coop,
      });
      const outlineId = await getOrCreateCampaignOutline({ campaignId });
      await gm.client
        .from("campaign_note_contents")
        .upsert({ note_id: outlineId, content: yjsB64("Original plan.") });
      await signOut();

      await signInAs(coGm);
      await joinCampaign({ campaignId });
      await signOut();

      const promoted = await gm.client
        .from("campaign_members")
        .update({ role: "gm" })
        .eq("campaign_id", campaignId)
        .eq("user_id", coGm.userId)
        .select();
      expect(promoted.error).toBeNull();

      // The co-GM holds the outline open as a second client.
      const open = new Y.Doc();
      let openSynced = false;
      const openProvider = new HocuspocusProvider({
        url: hocuspocusUrl(cfg),
        name: getCampaignNoteDocumentName(outlineId),
        document: open,
        token: await personToken(coGm),
        onSynced: () => {
          openSynced = true;
        },
      });
      try {
        await waitFor(() => (openSynced ? true : null), 30000);
        expect(readNoteTextFromDoc(open)).toBe("Original plan.");

        // The GM replaces the text through the Note document module,
        // signed in on the app's own client, as Apply and Undo do.
        await signInAs(gm);
        const ref = campaignNoteRef(outlineId);
        await noteDocumentStore.replaceText(ref, "Replaced through the module.");

        // The connected second client receives the change live.
        await waitFor(
          () =>
            readNoteTextFromDoc(open) === "Replaced through the module."
              ? true
              : null,
          30000
        );
        expect(readNoteTextFromDoc(open)).toBe("Replaced through the module.");

        // And a fresh read through the module returns the same text.
        // Poll: a read that falls back to the saved copy may lag the
        // replace by the note server's persist delay (up to 10 seconds).
        await waitFor(
          async () =>
            (await noteDocumentStore.readText(ref)) ===
            "Replaced through the module."
              ? true
              : null,
          30000
        );
      } finally {
        openProvider.destroy();
        await signOut().catch(() => {});
      }
    }
  );
});
