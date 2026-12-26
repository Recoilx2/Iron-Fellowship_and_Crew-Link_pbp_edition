import { beforeEach, describe, expect, it, vi } from "vitest";

import { deletePlaysetLore } from "api-calls/playsets/deletePlaysetLore";
import {
  createDeletePlaysetItemHarnessState,
  installDeletePlaysetItemHarness,
  resetDeletePlaysetItemHarness,
} from "api-calls/testing/deletePlaysetItemHarness";

vi.mock("config/supabase.config");

// Seam under test: the deletePlaysetLore API function's public outcome
// (#365). The supabase client is the boundary: the lore entry's image
// folder in `playset-images` must be emptied before the row goes.
const state = createDeletePlaysetItemHarnessState();

beforeEach(() => {
  resetDeletePlaysetItemHarness(state);
  installDeletePlaysetItemHarness(state, "vault.png");
});

describe("deletePlaysetLore", () => {
  it("removes the lore entry's images before deleting its row", async () => {
    await expect(deletePlaysetLore({ loreId: "lore-1" })).resolves.toBeUndefined();

    expect(state.calls).toEqual([
      "list:playset-images:playset-1/lore-1",
      "remove:playset-1/lore-1/vault.png",
      "deleteRow:lore-1",
    ]);
    expect(state.deletedRows).toEqual(["lore-1"]);
  });

  it("leaves the row standing when removing its images fails", async () => {
    state.removeError = { message: "storage unavailable" };

    await expect(deletePlaysetLore({ loreId: "lore-1" })).rejects.toBe(
      state.removeError
    );

    expect(state.deletedRows).toEqual([]);
  });
});
