import { beforeEach, describe, expect, it, vi } from "vitest";

import { deletePlaysetNPC } from "api-calls/playsets/deletePlaysetNPC";
import {
  createDeletePlaysetItemHarnessState,
  installDeletePlaysetItemHarness,
  resetDeletePlaysetItemHarness,
} from "api-calls/testing/deletePlaysetItemHarness";

vi.mock("config/supabase.config");

// Seam under test: the deletePlaysetNPC API function's public outcome
// (#364). The supabase client is the boundary: the NPC's image folder
// in `playset-images` must be emptied before the row goes.
const state = createDeletePlaysetItemHarnessState();

beforeEach(() => {
  resetDeletePlaysetItemHarness(state);
  installDeletePlaysetItemHarness(state, "miri.png");
});

describe("deletePlaysetNPC", () => {
  it("removes the NPC's images before deleting its row", async () => {
    await expect(deletePlaysetNPC({ npcId: "npc-1" })).resolves.toBeUndefined();

    expect(state.calls).toEqual([
      "list:playset-images:playset-1/npc-1",
      "remove:playset-1/npc-1/miri.png",
      "deleteRow:npc-1",
    ]);
    expect(state.deletedRows).toEqual(["npc-1"]);
  });

  it("leaves the row standing when removing its images fails", async () => {
    state.removeError = { message: "storage unavailable" };

    await expect(deletePlaysetNPC({ npcId: "npc-1" })).rejects.toBe(
      state.removeError
    );

    expect(state.deletedRows).toEqual([]);
  });
});
