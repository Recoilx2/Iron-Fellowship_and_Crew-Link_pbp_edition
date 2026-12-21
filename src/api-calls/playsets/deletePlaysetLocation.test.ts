import { beforeEach, describe, expect, it, vi } from "vitest";

import { deletePlaysetLocation } from "api-calls/playsets/deletePlaysetLocation";
import {
  createDeletePlaysetItemHarnessState,
  installDeletePlaysetItemHarness,
  resetDeletePlaysetItemHarness,
} from "api-calls/testing/deletePlaysetItemHarness";

vi.mock("config/supabase.config");

// Seam under test: the deletePlaysetLocation API function's public
// outcome (#485). The supabase client is the boundary: the location's
// image folder in `playset-images` must be emptied before the row goes.
const state = createDeletePlaysetItemHarnessState();

beforeEach(() => {
  resetDeletePlaysetItemHarness(state);
  installDeletePlaysetItemHarness(state, "harbour.png");
});

describe("deletePlaysetLocation", () => {
  it("removes the location's images before deleting its row", async () => {
    await expect(
      deletePlaysetLocation({ locationId: "location-1" })
    ).resolves.toBeUndefined();

    expect(state.calls).toEqual([
      "list:playset-images:playset-1/location-1",
      "remove:playset-1/location-1/harbour.png",
      "deleteRow:location-1",
    ]);
    expect(state.deletedRows).toEqual(["location-1"]);
  });

  it("leaves the row standing when removing its images fails", async () => {
    state.removeError = { message: "storage unavailable" };

    await expect(
      deletePlaysetLocation({ locationId: "location-1" })
    ).rejects.toBe(state.removeError);

    expect(state.deletedRows).toEqual([]);
  });
});
