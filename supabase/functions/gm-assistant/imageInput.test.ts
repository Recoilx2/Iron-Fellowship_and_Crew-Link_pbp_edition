/**
 * Images in the conversation reach the GM's vision model (spec #251,
 * ticket #414).
 *
 * Seam: the handler's HTTP boundary (Request in, streamed Response out),
 * with the PostgREST reads, the storage reads and the stand-in model going
 * through the one injected fetch. What this proves: an image message is
 * sent to the model the GM picked for images — read from their own settings
 * row — with the image itself as an image part, fetched from private
 * storage with the caller's own JWT; a message without images still goes to
 * the chat model as before; and without a usable vision model the GM is
 * asked to pick one while nothing at all is sent upstream. What it misses
 * (covered by the live tests): real row-level security, the real storage
 * API and the real upstream.
 */
import { describe, expect, it } from "vitest";

import { createGmAssistantHandler } from "./handler";
import {
  baseEnv,
  CONVERSATION_ID,
  FAKE_IMAGE_BYTES,
  GM_ID,
  CAMPAIGN_A,
  imageUrlsOf,
  makeFake,
  textOf,
  type ModelCall,
  type Row,
} from "./testHarness";
import { mintRs256 } from "./testTokens";

/** An image path in the GM's own folder of this conversation (#413). */
const IMAGE_PATH = `${GM_ID}/${CONVERSATION_ID}/map.png`;

/** The chat model the settings pick, and the vision model beside it. */
const CHAT_MODEL = "chat-model";
const VISION_MODEL = "vision-model";

/** The data URL the model receives for the fake's stored bytes. */
const IMAGE_DATA_URL = `data:image/png;base64,${btoa(
  String.fromCharCode(...FAKE_IMAGE_BYTES),
)}`;

function chatRequest(body: Record<string, unknown>): Request {
  return new Request("http://x/gm-assistant/chat", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${mintRs256({
        role: "authenticated",
        sub: GM_ID,
        exp: Math.floor(Date.now() / 1000) + 3600,
      })}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ conversationId: CONVERSATION_ID, ...body }),
  });
}

/** The GM's own settings row, with whichever models the case needs. */
function settingsRow(options: {
  model?: string | null;
  visionModel?: string | null;
}): Row {
  return {
    campaign_id: CAMPAIGN_A,
    gm_id: GM_ID,
    model: options.model === undefined ? CHAT_MODEL : options.model,
    vision_model:
      options.visionModel === undefined ? VISION_MODEL : options.visionModel,
  };
}

function fakeWith(options: {
  settings?: Row[];
  imageModels?: string;
  toolModels?: string;
  replies?: Array<{ chunks?: string[]; toolCalls?: Array<{ name: string; arguments: string }> }>;
}) {
  return makeFake({
    tables: {
      assistant_conversations: [
        { id: CONVERSATION_ID, campaign_id: CAMPAIGN_A },
      ],
      assistant_settings: options.settings ?? [settingsRow({})],
    },
    models: [
      { id: CHAT_MODEL, context_length: 4096 },
      { id: VISION_MODEL, context_length: 8192 },
    ],
    replies: options.replies ?? [{ chunks: ["Seen."] }],
  });
}

/** The one model call the turn made, or a plain failure when none went out. */
function onlyModelCall(modelCalls: ModelCall[]): ModelCall {
  expect(modelCalls).toHaveLength(1);
  return modelCalls[0];
}

describe("gm assistant image input (spec #251, ticket #414)", () => {
  it("sends an image message to the vision model with the image as a part", async () => {
    const fake = fakeWith({ imageModels: VISION_MODEL });
    const handle = createGmAssistantHandler(
      { ...baseEnv(), imageModels: VISION_MODEL },
      fake.fetchImpl,
    );

    const res = await handle(
      chatRequest({ message: "What is this map?", imagePaths: [IMAGE_PATH] }),
    );
    expect(res.status).toBe(200);
    await res.text();

    // The vision model, not the chat model the GM picked for text.
    const call = onlyModelCall(fake.modelCalls());
    expect(call.model).toBe(VISION_MODEL);
    // The images themselves ride the user turn as image parts, beside the
    // GM's words.
    const last = call.messages.at(-1);
    expect(last?.role).toBe("user");
    expect(last?.content).toEqual([
      { type: "text", text: "What is this map?" },
      { type: "image_url", image_url: { url: IMAGE_DATA_URL } },
    ]);

    // Read from private storage with the caller's own sign-in, never the
    // service role: the bucket's rules stay the gate.
    const storage = fake.calls.filter((entry) =>
      entry.url.includes("/storage/v1/object/assistant-images/"),
    );
    expect(storage).toHaveLength(1);
    expect(storage[0].url).toContain(IMAGE_PATH);
    expect(storage[0].authorization).toMatch(/^Bearer ey/);
    expect(storage[0].apikey).toBe("anon-key");
  });

  it("tells the model an image-only message carried images, with no blank turn", async () => {
    const fake = fakeWith({ imageModels: VISION_MODEL });
    const handle = createGmAssistantHandler(
      { ...baseEnv(), imageModels: VISION_MODEL },
      fake.fetchImpl,
    );

    const res = await handle(chatRequest({ message: "", imagePaths: [IMAGE_PATH] }));
    expect(res.status).toBe(200);
    await res.text();

    const last = onlyModelCall(fake.modelCalls()).messages.at(-1);
    expect(textOf(last?.content).trim().length).toBeGreaterThan(0);
    expect(imageUrlsOf(last?.content)).toEqual([IMAGE_DATA_URL]);
  });

  it("sends a message without images to the chat model as before", async () => {
    const fake = fakeWith({ imageModels: VISION_MODEL });
    const handle = createGmAssistantHandler(
      { ...baseEnv(), imageModels: VISION_MODEL },
      fake.fetchImpl,
    );

    const res = await handle(chatRequest({ message: "What happens next?" }));
    expect(res.status).toBe(200);
    await res.text();

    const call = onlyModelCall(fake.modelCalls());
    expect(call.model).toBe(CHAT_MODEL);
    // A plain turn is still one string, with no parts at all.
    expect(call.messages.at(-1)).toMatchObject({
      role: "user",
      content: "What happens next?",
    });
  });

  it("asks the GM to pick a vision model, and sends nothing upstream, when none is set", async () => {
    const fake = fakeWith({ settings: [settingsRow({ visionModel: null })] });
    const handle = createGmAssistantHandler(
      { ...baseEnv(), imageModels: VISION_MODEL },
      fake.fetchImpl,
    );

    const res = await handle(
      chatRequest({ message: "What is this map?", imagePaths: [IMAGE_PATH] }),
    );
    expect(res.status).toBe(400);
    const body = (await res.json()) as { code: string; message: string };
    expect(body.code).toBe("VISION_MODEL_REQUIRED");
    expect(body.message).toMatch(/pick a vision model/i);

    // Nothing upstream at all: no model list, no chat call. And nothing was
    // saved, so the GM keeps their images and can send them once they pick.
    expect(fake.calls.filter((entry) => entry.url.endsWith("/models"))).toEqual([]);
    expect(fake.modelCalls()).toEqual([]);
    expect(
      fake.calls.filter(
        (entry) =>
          entry.url.includes("assistant_messages") && entry.method === "POST",
      ),
    ).toEqual([]);
  });

  it("asks for a vision model when the GM's settings row has none at all", async () => {
    const fake = fakeWith({ settings: [] });
    const handle = createGmAssistantHandler(
      { ...baseEnv(), imageModels: VISION_MODEL },
      fake.fetchImpl,
    );

    const res = await handle(chatRequest({ imagePaths: [IMAGE_PATH], message: "Look" }));
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: "VISION_MODEL_REQUIRED" });
    expect(fake.modelCalls()).toEqual([]);
  });

  it("asks for a vision model when the chosen one is text-only", async () => {
    // The GM's own settings name a model the server does not mark as taking
    // images (the options screen only offers marked ones, but the row is the
    // GM's to write): the turn is refused rather than sending an image to a
    // model that cannot read it.
    const fake = fakeWith({
      settings: [settingsRow({ visionModel: CHAT_MODEL })],
    });
    const handle = createGmAssistantHandler(
      { ...baseEnv(), imageModels: VISION_MODEL },
      fake.fetchImpl,
    );

    const res = await handle(
      chatRequest({ message: "What is this?", imagePaths: [IMAGE_PATH] }),
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: "VISION_MODEL_REQUIRED" });
    expect(fake.modelCalls()).toEqual([]);
  });

  it("refuses an image when the server marks no model as taking images", async () => {
    const fake = fakeWith({});
    const handle = createGmAssistantHandler(
      { ...baseEnv(), imageModels: "" },
      fake.fetchImpl,
    );

    const res = await handle(
      chatRequest({ message: "What is this?", imagePaths: [IMAGE_PATH] }),
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: "VISION_MODEL_REQUIRED" });
    expect(fake.modelCalls()).toEqual([]);
  });

  it("offers the vision model the same tools when the config marks it for tools", async () => {
    const fake = fakeWith({
      imageModels: VISION_MODEL,
      toolModels: VISION_MODEL,
      replies: [
        {
          chunks: ["Looking."],
          toolCalls: [
            {
              name: "search_campaign",
              arguments: JSON.stringify({ query: "Mira" }),
            },
          ],
        },
        { chunks: ["Found her."] },
      ],
    });
    const handle = createGmAssistantHandler(
      { ...baseEnv(), imageModels: VISION_MODEL, toolModels: VISION_MODEL },
      fake.fetchImpl,
    );

    const res = await handle(
      chatRequest({ message: "Who is on the map?", imagePaths: [IMAGE_PATH] }),
    );
    expect(res.status).toBe(200);
    await res.text();

    const [first] = fake.modelCalls();
    expect(first.tools?.map((tool) => tool.function.name)).toContain(
      "search_campaign",
    );
  });

  it("gives the vision model no tools when the config does not mark it for them", async () => {
    const fake = fakeWith({ imageModels: VISION_MODEL, toolModels: CHAT_MODEL });
    const handle = createGmAssistantHandler(
      { ...baseEnv(), imageModels: VISION_MODEL, toolModels: CHAT_MODEL },
      fake.fetchImpl,
    );

    const res = await handle(
      chatRequest({ message: "Who is on the map?", imagePaths: [IMAGE_PATH] }),
    );
    expect(res.status).toBe(200);
    await res.text();

    // The v1 fallback: the image still goes, but nothing is offered for it
    // to look up (the panel shows its no-tools notice for that model).
    const [first] = fake.modelCalls();
    expect(first.tools).toBeUndefined();
    expect(imageUrlsOf(first.messages.at(-1)?.content)).toEqual([IMAGE_DATA_URL]);
  });

  it("fails the turn generically when the vision-model settings read fails, instead of asking for a model (#994)", async () => {
    const fake = fakeWith({ imageModels: VISION_MODEL });
    // The settings read for the vision model fails outright: the GM has
    // already picked one, so this is a failure to show, not an invitation
    // to pick again.
    const failSettingsRead: typeof fake.fetchImpl = async (input, init) => {
      const url = typeof input === "string" ? input : String(input);
      if (
        url.includes("assistant_settings") &&
        url.includes("vision_model")
      ) {
        return Response.json({ message: "boom" }, { status: 500 });
      }
      return fake.fetchImpl(input, init);
    };
    const handle = createGmAssistantHandler(
      { ...baseEnv(), imageModels: VISION_MODEL },
      failSettingsRead,
    );

    const res = await handle(
      chatRequest({ message: "What is this?", imagePaths: [IMAGE_PATH] }),
    );
    expect(res.status).toBe(502);
    const body = (await res.json()) as { code: string; message: string };
    expect(body.code).toBe("UPSTREAM_ERROR");
    expect(body.message).toBe("The assistant request failed.");
    expect(body.message).not.toMatch(/pick a vision model/i);
    expect(fake.modelCalls()).toEqual([]);
  });

  it("fails the turn generically when the stored bytes are not an image, whatever the name says (#994)", async () => {
    const fake = fakeWith({ imageModels: VISION_MODEL });
    // Storage answers with text for a path named .png: the bytes are
    // typed by what they are, not by their filename, so nothing reaches
    // the model mislabelled as an image.
    const textStorage: typeof fake.fetchImpl = async (input, init) => {
      const url = typeof input === "string" ? input : String(input);
      if (url.includes("/storage/v1/object/")) {
        return new Response("not an image", { status: 200 });
      }
      return fake.fetchImpl(input, init);
    };
    const handle = createGmAssistantHandler(
      { ...baseEnv(), imageModels: VISION_MODEL },
      textStorage,
    );

    const res = await handle(
      chatRequest({ message: "What is this?", imagePaths: [IMAGE_PATH] }),
    );
    expect(res.status).toBe(502);
    const body = (await res.json()) as { code: string; message: string };
    expect(body.code).toBe("UPSTREAM_ERROR");
    expect(fake.modelCalls()).toEqual([]);
  });

  it("fails the turn generically when an image cannot be read", async () => {
    const fake = fakeWith({ imageModels: VISION_MODEL });
    // Storage answers nothing for this one read.
    const refuseStorage: typeof fake.fetchImpl = async (input, init) => {
      const url = typeof input === "string" ? input : String(input);
      if (url.includes("/storage/v1/object/")) {
        return new Response("denied", { status: 403 });
      }
      return fake.fetchImpl(input, init);
    };
    const handle = createGmAssistantHandler(
      { ...baseEnv(), imageModels: VISION_MODEL },
      refuseStorage,
    );

    const res = await handle(
      chatRequest({ message: "What is this?", imagePaths: [IMAGE_PATH] }),
    );
    expect(res.status).toBe(502);
    const body = (await res.json()) as { code: string; message: string };
    expect(body.code).toBe("UPSTREAM_ERROR");
    expect(body.message).not.toContain("denied");
    // Nothing saved and nothing sent: a half-read turn never reaches the
    // model or the message list.
    expect(fake.modelCalls()).toEqual([]);
    expect(
      fake.calls.filter(
        (entry) =>
          entry.url.includes("assistant_messages") && entry.method === "POST",
      ),
    ).toEqual([]);
  });
});
