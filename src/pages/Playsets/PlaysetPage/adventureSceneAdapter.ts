import type {
  SavedScene,
  SceneEdit,
  SceneFormAdapter,
} from "components/features/scenes/SceneForm";
import {
  addAdventureScene,
  deleteAdventureScene,
  saveAdventureScene,
} from "api-calls/playsets/adventureScenes";

/**
 * The adventure side of the one scene form (#839): its adapter writes
 * and deletes through the adventure scene calls, for this adventure,
 * under the id the form fixed when it opened. A new scene is appended
 * at the end of its chapter and an edit writes the content fields (its
 * chapter only when the creator chose another one), all placed by the
 * database, so two creators editing the same adventure at once do not
 * overwrite each other's order or move each other's scenes back. A
 * campaign's copy of the story hands the same form its own adapter, so
 * the form itself names neither side. A refusal rejects, so the form
 * stays open and nothing is written.
 */
export function adventureSceneAdapter(playsetId: string): SceneFormAdapter {
  const write = (scene: SavedScene | SceneEdit) => ({
    playsetId,
    sceneId: scene.id,
    // A chapter the form left out never reaches the call, so an edit
    // cannot put a scene back where someone else moved it from.
    ...(scene.chapterId === undefined ? {} : { chapterId: scene.chapterId }),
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
  return {
    add: async (scene) => {
      await addAdventureScene({ ...write(scene), chapterId: scene.chapterId });
    },
    save: async (scene) => {
      await saveAdventureScene(write(scene));
    },
    delete: async (sceneId) => {
      await deleteAdventureScene({ playsetId, sceneId });
    },
  };
}
