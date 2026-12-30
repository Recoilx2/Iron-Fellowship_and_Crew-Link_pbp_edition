import { useEffect } from "react";

/**
 * Opens a section's add form when the empty-state panel bumps its
 * add signal (#748): the panel owns the signal, the section owns
 * the form, and `openAdd` is the section's own stable opener (the
 * same one its header Add button uses).
 */
export function usePlaysetAddSignal(
  signal: number | undefined,
  openAdd: () => void
) {
  useEffect(() => {
    if (signal) {
      openAdd();
    }
  }, [signal, openAdd]);
}
