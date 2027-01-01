import { getSupabaseClient } from "config/supabase.config";
import {
  chapterKindDefinition,
  type PlaysetChapterTableRow,
} from "./adventureKinds/chapterKind";
import {
  sceneKindDefinition,
  type PlaysetSceneTableRow,
} from "./adventureKinds/sceneKind";

/**
 * One chapter of an adventure with its scenes (#838): the chapter row
 * and its scenes in story order, as the adventure page's Story
 * section lists them.
 */
export interface PlaysetChapterView {
  chapter: PlaysetChapterTableRow;
  scenes: PlaysetSceneTableRow[];
}

/**
 * Every chapter of one adventure, in story order, each with its
 * scenes in story order (#838). Reads go through the chapter and
 * scene kind definitions (#822): their tables, columns and row
 * readers, so this module names no column of its own. A scene whose
 * chapter is not among the adventure's chapters is left out, and a
 * row that is not shaped like its kind is dropped rather than handed
 * on. Row-level security is creator-only, so any other signed-in user
 * reads no chapters. A failed read rejects: callers must not mistake
 * a failure for an adventure with no story.
 */
export async function listPlaysetChapters(params: {
  playsetId: string;
}): Promise<PlaysetChapterView[]> {
  const chaptersRead = await getSupabaseClient()
    .from(chapterKindDefinition.table)
    .select(chapterKindDefinition.columns)
    .eq("playset_id", params.playsetId)
    .order("sort_order", { ascending: true })
    .order("created_at", { ascending: true });
  if (chaptersRead.error) {
    throw new Error(
      `${chapterKindDefinition.table} request failed: ${chaptersRead.error.message}`
    );
  }
  const scenesRead = await getSupabaseClient()
    .from(sceneKindDefinition.table)
    .select(sceneKindDefinition.columns)
    .eq("playset_id", params.playsetId)
    .order("sort_order", { ascending: true })
    .order("created_at", { ascending: true });
  if (scenesRead.error) {
    throw new Error(
      `${sceneKindDefinition.table} request failed: ${scenesRead.error.message}`
    );
  }

  const scenesByChapter = new Map<string, PlaysetSceneTableRow[]>();
  for (const value of scenesRead.data ?? []) {
    const scene = sceneKindDefinition.readRow(value);
    if (!scene) {
      continue;
    }
    const scenes = scenesByChapter.get(scene.chapter_id);
    if (scenes) {
      scenes.push(scene);
    } else {
      scenesByChapter.set(scene.chapter_id, [scene]);
    }
  }

  const views: PlaysetChapterView[] = [];
  for (const value of chaptersRead.data ?? []) {
    const chapter = chapterKindDefinition.readRow(value);
    if (!chapter) {
      continue;
    }
    views.push({
      chapter,
      scenes: scenesByChapter.get(chapter.id) ?? [],
    });
  }
  return views;
}
