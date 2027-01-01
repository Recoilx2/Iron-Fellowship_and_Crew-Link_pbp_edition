import type { SceneFormAdapter } from "components/features/scenes/SceneForm";
import {
  deleteAdventureScene,
  saveAdventureScene,
} from "api-calls/playsets/adventureScenes";

/**
 * The adventure side of the one scene form (#839): its adapter writes
 * and deletes through the adventure scene calls, for this adventure,
 * under the id the form fixed when it opened, in the chapter and at
 * the story position the form saved it with. A campaign's copy of the
 * story hands the same form its own adapter, so the form itself names
 * neither side. A refusal rejects, so the form stays open and nothing
 * is written.
 */
export function adventureSceneAdapter(playsetId: string): SceneFormAdapter {
  return {
    save: async (scene) => {
      await saveAdventureScene({
        playsetId,
        sceneId: scene.id,
        chapterId: scene.chapterId,
        sortOrder: scene.sortOrder,
        values: {
          title: scene.title,
          opening: scene.opening,
          stakes: scene.stakes,
          intent: scene.intent,
          winOutcome: scene.winOutcome,
          loseOutcome: scene.loseOutcome,
          skipOutcome: scene.skipOutcome,
          notes: scene.notes,
        },
      });
    },
    delete: async (sceneId) => {
      await deleteAdventureScene({ playsetId, sceneId });
    },
  };
}
