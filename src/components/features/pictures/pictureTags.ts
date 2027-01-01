/**
 * The picture form's tags as it reads them (#843): free text, comma by
 * comma, each tag at most 50 characters (the adventure package's
 * limit for a picture's tags).
 */

/** The most one tag may hold. */
export const MAX_PICTURE_TAG_LENGTH = 50;

/** What was typed as tags, comma by comma, in words: empty ones dropped. */
export function pictureTagsFromText(text: string): string[] {
  return text
    .split(",")
    .map((tag) => tag.trim())
    .filter((tag) => tag.length > 0);
}

/** The first tag longer than the limit, or undefined when every tag fits. */
export function tooLongPictureTag(tags: string[]): string | undefined {
  return tags.find((tag) => tag.length > MAX_PICTURE_TAG_LENGTH);
}
