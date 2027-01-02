import { savePlaysetHandout } from "api-calls/playsets/adventureHandoutCalls";
import type {
  HandoutFormAdapter,
  HandoutFormDraft,
} from "./HandoutForm";

/**
 * The handout form's adventure adapter (#841): where the form's save
 * goes on the adventure page. A handout's title, text and sharing
 * flag are written by the adventure handout calls, built on the
 * handout kind definition, under the id the form opened with, so a
 * retry updates that handout instead of adding a copy. The picture
 * field arrives with the library picker ticket; until then a save
 * leaves the stored picture as it stands.
 *
 * A campaign's copy passes its own adapter to the same form; this
 * module is the adventure side's alone.
 */
export function createAdventureHandoutAdapter(
  playsetId: string
): HandoutFormAdapter {
  return {
    save: (draft: HandoutFormDraft) =>
      savePlaysetHandout({
        playsetId,
        handoutId: draft.id,
        input: {
          title: draft.title,
          text: draft.text,
          sharedWithPlayers: !draft.hidden,
        },
      }).then(() => undefined),
  };
}
