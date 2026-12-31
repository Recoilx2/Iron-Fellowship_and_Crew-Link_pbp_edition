import type { Locator } from "@playwright/test";

/**
 * The shared drag-and-drop file delivery for the browser specs
 * (ticket #1296): a DataTransfer holding the file, then the named
 * drag events on the target element, the way the browser does it.
 * Specs used to carry their own copies (`dropFile` in adventures and
 * rulesets-export-import, `dispatchDragEvents` in the builder
 * documents, world drop target and character portrait specs); every
 * spec now imports from here so the copies cannot drift.
 */

export interface DropFile {
  name: string;
  mimeType: string;
  buffer: Buffer;
}

export async function dispatchDragEvents(
  target: Locator,
  file: DropFile,
  types: string[]
): Promise<void> {
  await target.evaluate(
    (
      element,
      data: { name: string; mimeType: string; base64: string; types: string[] }
    ) => {
      const binary = atob(data.base64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
      }
      const transfer = new DataTransfer();
      transfer.items.add(
        new File([bytes], data.name, { type: data.mimeType })
      );
      for (const type of data.types) {
        element.dispatchEvent(
          new DragEvent(type, {
            bubbles: true,
            cancelable: true,
            dataTransfer: transfer,
          })
        );
      }
    },
    {
      name: file.name,
      mimeType: file.mimeType,
      base64: file.buffer.toString("base64"),
      types,
    }
  );
}

/** Delivers a file drag to a drop zone: dragover, then drop. */
export async function dropFile(
  target: Locator,
  file: DropFile
): Promise<void> {
  await dispatchDragEvents(target, file, ["dragover", "drop"]);
}
