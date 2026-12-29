import { describe, expect, it } from "vitest";

import {
  ASSISTANT_IMAGES_BUCKET,
  assistantImageFilePath,
  validateAssistantImageFile,
} from "api-calls/assistant/assistantImages";
import { MAX_CHAT_IMAGE_BYTES } from "api-calls/chat/chatImageLimits";

/**
 * Seam under test: the assistant image data layer's own rules (spec #251,
 * #413). Uploads and the bucket's access rules are proved by the live
 * database tests; here the selection rules the composer shows and the path
 * shape the bucket's owner-only policies read are specified.
 */
describe("assistant image selection", () => {
  it("accepts the chat image types the bucket takes", () => {
    for (const type of ["image/png", "image/jpeg", "image/gif", "image/webp"]) {
      const file = new File([new Uint8Array([1, 2, 3])], "map", { type });
      expect(validateAssistantImageFile(file)).toBeNull();
    }
  });

  it("refuses a file that is not an image, with a message", () => {
    const pdf = new File(["not an image"], "handout.pdf", {
      type: "application/pdf",
    });
    expect(validateAssistantImageFile(pdf)).toBe(
      "Images must be PNG, JPEG, GIF or WebP."
    );
  });

  it("refuses an image over the chat image size cap, with a message", () => {
    const huge = new File([new Uint8Array([1, 2, 3])], "map.png", {
      type: "image/png",
    });
    Object.defineProperty(huge, "size", {
      value: MAX_CHAT_IMAGE_BYTES + 1,
    });
    expect(validateAssistantImageFile(huge)).toMatch(
      /^Image is too large\. The maximum size is \d+ MB\.$/
    );
  });

  it("sizes and types an upload by the one chat image setting", () => {
    // The cap comes from the chat limits, so the browser and the bucket
    // refuse the same files: a second cap could drift.
    const atCap = new File([new Uint8Array([1, 2, 3])], "map.png", {
      type: "image/png",
    });
    Object.defineProperty(atCap, "size", { value: MAX_CHAT_IMAGE_BYTES });
    expect(validateAssistantImageFile(atCap)).toBeNull();
  });
});

describe("assistant image paths", () => {
  it("names the private assistant-images bucket", () => {
    expect(ASSISTANT_IMAGES_BUCKET).toBe("assistant-images");
  });

  it("scopes an image to its owner and conversation", () => {
    // The bucket's rules read the first path segment as the uploader and
    // the second as the conversation, so the shape is the access rule.
    expect(
      assistantImageFilePath("gm-1", "conversation-1", "Keep.png")
    ).toBe("gm-1/conversation-1/Keep.png");
  });
});
