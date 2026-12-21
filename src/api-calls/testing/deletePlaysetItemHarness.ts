import { vi } from "vitest";
import { getSupabaseClient } from "config/supabase.config";

/**
 * The fake Supabase client behind the playset item delete tests
 * (#363 locations, #364 NPCs): storage answers one image file, and
 * the table builder answers the parent lookup and the row delete.
 * The test file owns the `vi.mock("config/supabase.config")`; this
 * harness only installs the fake and resets its recorded state.
 */
export interface DeletePlaysetItemHarnessState {
  calls: string[];
  deletedRows: string[];
  removeError: { message: string } | null;
}

export function createDeletePlaysetItemHarnessState(): DeletePlaysetItemHarnessState {
  return { calls: [], deletedRows: [], removeError: null };
}

export function resetDeletePlaysetItemHarness(
  state: DeletePlaysetItemHarnessState
): void {
  state.calls = [];
  state.deletedRows = [];
  state.removeError = null;
}

export function installDeletePlaysetItemHarness(
  state: DeletePlaysetItemHarnessState,
  imageFilename: string
): void {
  vi.mocked(getSupabaseClient).mockReturnValue({
    storage: {
      from: (bucket: string) => ({
        list: async (prefix: string) => {
          state.calls.push(`list:${bucket}:${prefix}`);
          return { data: [{ name: imageFilename, id: "file-1" }], error: null };
        },
        remove: async (paths: string[]) => {
          state.calls.push(`remove:${paths.join(",")}`);
          return { data: [], error: state.removeError };
        },
      }),
    },
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({
            data: { playset_id: "playset-1" },
            error: null,
          }),
        }),
      }),
      delete: () => ({
        eq: (_column: string, id: string) => ({
          select: async () => {
            state.calls.push(`deleteRow:${id}`);
            state.deletedRows.push(id);
            return { data: [{ id }], error: null };
          },
        }),
      }),
    }),
  } as unknown as ReturnType<typeof getSupabaseClient>);
}
