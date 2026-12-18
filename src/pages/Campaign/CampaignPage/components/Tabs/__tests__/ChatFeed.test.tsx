/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, Root } from "react-dom/client";
import { ThemeProvider, createTheme } from "@mui/material";

const editPost = vi.fn();
const deletePost = vi.fn();

import type { PostWithId } from "api-calls/chat/listenToChannelPosts";

function post(overrides: Partial<PostWithId> = {}): PostWithId {
  return {
    id: "post-1",
    channelId: "ic",
    authorId: "player-1",
    speakerCharacterId: null,
    speakerNpcId: null,
    text: "We push on through the bog.",
    imagePaths: [],
    roll: null,
    journeyPromptMoveId: null,
    gmsOnly: false,
    createdAt: "2026-11-13T12:00:00.000Z",
    editedAt: null,
    deletedAt: null,
    ...overrides,
  };
}

const state = {
  auth: { uid: "player-1" },
  appState: { openDialog: vi.fn() },
  accessibilitySettings: { settings: { verboseRollResults: false } },
  gameLog: { addRoll: vi.fn() },
  chat: {
    postsByChannel: { ic: [post()] } as Record<string, PostWithId[]>,
    hasOlderByChannel: {} as Record<string, boolean>,
    postsLoading: false,
    postsError: undefined as string | undefined,
    loadOlderPosts: vi.fn(),
    focusedPostId: undefined as string | undefined,
    clearFocusedPost: vi.fn(),
  },
  campaigns: {
    currentCampaign: {
      characters: {
        characterMap: {} as Record<
          string,
          {
            uid: string;
            campaignId?: string | null;
            isActive?: boolean;
            name?: string;
            stats?: Record<string, number>;
            conditionMeters?: Record<string, number>;
            adds?: number;
          }
        >,
      },
      currentCampaign: { gmIds: ["gm-1"] },
      currentCampaignId: "camp-1" as string | undefined,
    },
  },
  worlds: {
    currentWorld: {
      currentWorldNPCs: {
        npcMap: {
          elder: { name: "Elder Moss", imageUrl: "https://img/elder.png" },
        } as Record<string, { name: string; imageUrl?: string }>,
      },
    },
  },
  users: {
    userMap: {
      "player-1": { doc: { displayName: "Sam" } },
      "gm-1": { doc: { displayName: "Grem" } },
    } as Record<string, { doc: { displayName: string } } | undefined>,
    loadUserDocument: vi.fn(),
    loadUserDocuments: vi.fn(),
  },
  characters: {
    loadCharacterPortrait: vi.fn(),
    characterPortraitMap: {},
    characterMap: {} as Record<
      string,
      {
        uid: string;
        campaignId?: string | null;
        isActive?: boolean;
        name?: string;
        stats?: Record<string, number>;
        conditionMeters?: Record<string, number>;
        adds?: number;
      }
    >,
    currentCharacter: {
      currentCharacterId: undefined as string | undefined,
      currentCharacter: undefined as { name: string } | undefined,
      setCurrentCharacterId: vi.fn(),
    },
  },
  rules: {
    stats: {
      edge: { label: "Edge" },
    } as Record<string, { label: string }>,
    conditionMeters: {} as Record<string, { label: string }>,
    moveMaps: {
      moveMap: {
        "move:test/oath": { _id: "move:test/oath", name: "Swear the Oath" },
      } as Record<string, { _id: string; name: string }>,
    },
  },
};

vi.mock("stores/store", () => ({
  useStore: (selector: (store: typeof state) => unknown) => selector(state),
}));
vi.mock("api-calls/chat/editPost", () => ({
  editPost: (...args: unknown[]) => editPost(...args),
}));
vi.mock("api-calls/chat/deletePost", () => ({
  deletePost: (...args: unknown[]) => deletePost(...args),
}));

import { ChatFeed } from "../ChatFeed";
import { MoveDialogContent } from "components/features/charactersAndCampaigns/LinkedDialog/LinkedDialogContent/MoveDialogContent/MoveDialogContent";
import { SnackbarProvider } from "providers/SnackbarProvider";
import type { ChannelWithId } from "api-calls/chat/listenToCampaignChannels";

const grey = {
  light: "#666",
  main: "#444",
  dark: "#222",
  contrastText: "#fff",
};
const theme = createTheme({
  palette: { darkGrey: grey },
  fontFamilyTitle: "serif",
});

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const ic: ChannelWithId = {
  id: "ic",
  name: "In character",
  kind: "IC",
  visibility: "public",
  isStarting: true,
  archived: false,
};

// Seam under test: the feed readers see. A GM's NPC voice shows the NPC's
// name and portrait with a GM tag beside the author. Out-of-character posts
// and direct messages lead with the author's display name, then their
// campaign character, while in-character posts still lead with the speaking
// character. Edited posts show their new text with an edited marker,
// soft-deleted posts keep a "post deleted" marker in place of their content,
// and authors and GMs get the controls the access rules allow them to use.
// Posting itself is covered by the data-layer live tests and the browser
// test; here the mutations are stubbed.
describe("ChatFeed NPC voices", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
    state.chat.postsByChannel = { ic: [post()] };
    state.chat.focusedPostId = undefined;
    vi.clearAllMocks();
  });

  function render() {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <ThemeProvider theme={theme}>
          <ChatFeed channel={ic} />
        </ThemeProvider>
      );
    });
    return container as HTMLDivElement;
  }

  it("shows the NPC as speaker and that a GM posted it", () => {
    state.chat.postsByChannel = {
      ic: [
        post({
          authorId: "gm-1",
          speakerNpcId: "elder",
          text: "The bog remembers.",
        }),
      ],
    };
    const view = render();

    expect(view.textContent).toContain("Elder Moss");
    expect(view.textContent).toContain("Grem");
    expect(view.textContent).toContain("GM");
    expect(view.textContent).toContain("The bog remembers.");

    const portrait = view.querySelector('img[alt="Elder Moss"]');
    expect(portrait?.getAttribute("src")).toBe("https://img/elder.png");
  });

  it("falls back to an initial when the NPC has no portrait", () => {
    state.chat.postsByChannel = {
      ic: [
        post({
          authorId: "gm-1",
          speakerNpcId: "elder",
          text: "The bog remembers.",
        }),
      ],
    };
    const npcs = state.worlds.currentWorld.currentWorldNPCs.npcMap;
    const withPortrait = npcs["elder"];
    npcs["elder"] = { name: "Elder Moss" };
    try {
      const view = render();
      expect(view.textContent).toContain("Elder Moss");
      expect(view.querySelector('img[alt="Elder Moss"]')).toBeNull();
      expect(view.textContent).toContain("GM");
    } finally {
      npcs["elder"] = withPortrait;
    }
  });
});

describe("ChatFeed name lines", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  const ooc: ChannelWithId = {
    id: "ooc",
    name: "Out of character",
    kind: "OOC",
    visibility: "public",
    isStarting: true,
    archived: false,
  };

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
    state.chat.postsByChannel = { ic: [post()] };
    state.chat.focusedPostId = undefined;
    state.campaigns.currentCampaign.characters.characterMap = {};
    vi.clearAllMocks();
  });

  function render(channel: ChannelWithId) {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <ThemeProvider theme={theme}>
          <ChatFeed channel={channel} />
        </ThemeProvider>
      );
    });
    return container as HTMLDivElement;
  }

  it("leads an out-of-character post with the display name and campaign character", () => {
    state.campaigns.currentCampaign.characters.characterMap = {
      kira: { uid: "player-1", name: "Kira Vey" },
    } as typeof state.campaigns.currentCampaign.characters.characterMap;
    state.chat.postsByChannel = {
      ooc: [post({ channelId: "ooc", speakerCharacterId: null })],
    };
    const view = render(ooc);

    expect(view.textContent).toContain("Sam");
    expect(view.textContent).toContain("Kira Vey");
    expect(view.textContent).toContain("We push on through the bog.");
  });

  it("still leads an in-character post with the speaking character", () => {
    state.campaigns.currentCampaign.characters.characterMap = {
      kira: { uid: "player-1", name: "Kira Vey" },
    } as typeof state.campaigns.currentCampaign.characters.characterMap;
    state.chat.postsByChannel = {
      ic: [post({ speakerCharacterId: "kira" })],
    };
    const view = render(ic);

    expect(view.textContent).toContain("Kira Vey");
    expect(view.textContent).toContain("Sam");
  });

  it("gives posts an id, highlights a focused post and clears the focus", () => {
    state.chat.focusedPostId = "post-1";
    const view = render(ic);

    const target = view.querySelector("#post-post-1");
    expect(target).not.toBeNull();
    expect(target?.getAttribute("data-highlighted")).toBe("true");
    expect(state.chat.clearFocusedPost).toHaveBeenCalled();
  });
});

describe("ChatFeed edits and deletes", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
    state.auth.uid = "player-1";
    state.chat.postsByChannel = { ic: [post()] };
    state.chat.focusedPostId = undefined;
    vi.clearAllMocks();
  });

  function render(): HTMLDivElement {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <ThemeProvider theme={theme}>
          <ChatFeed channel={ic} />
        </ThemeProvider>
      );
    });
    return container as HTMLDivElement;
  }

  function buttons(view: HTMLDivElement, label: string): HTMLButtonElement[] {
    return Array.from(
      view.querySelectorAll(`button[aria-label="${label}"]`)
    ) as HTMLButtonElement[];
  }

  it("marks edited posts without hiding their text", () => {
    state.chat.postsByChannel = {
      ic: [post({ editedAt: "2026-11-13T12:05:00.000Z" })],
    };
    const view = render();
    expect(view.textContent).toContain("We push on through the bog.");
    expect(view.textContent).toContain("(edited)");
  });

  it("shows a deleted marker in place of deleted content", () => {
    state.chat.postsByChannel = {
      ic: [post({ text: "", deletedAt: "2026-11-13T12:06:00.000Z" })],
    };
    const view = render();
    expect(view.textContent).toContain("post deleted");
    expect(view.textContent).not.toContain("We push on through the bog.");
    // Nothing left to edit or delete on a deleted post.
    expect(buttons(view, "Edit post")).toHaveLength(0);
    expect(buttons(view, "Delete post")).toHaveLength(0);
  });

  it("offers the author edit and delete controls", () => {
    const view = render();
    expect(buttons(view, "Edit post")).toHaveLength(1);
    expect(buttons(view, "Delete post")).toHaveLength(1);
  });

  it("offers GMs delete but never edit on others' posts", () => {
    state.auth.uid = "gm-1";
    const view = render();
    expect(buttons(view, "Edit post")).toHaveLength(0);
    expect(buttons(view, "Delete post")).toHaveLength(1);
  });

  it("offers no controls to members who may neither edit nor delete", () => {
    state.auth.uid = "player-2";
    const view = render();
    expect(buttons(view, "Edit post")).toHaveLength(0);
    expect(buttons(view, "Delete post")).toHaveLength(0);
  });

  it("edits through the edit control", async () => {
    editPost.mockResolvedValue(undefined);
    const view = render();
    act(() => {
      buttons(view, "Edit post")[0]?.click();
    });
    const box = view.querySelector(
      'textarea[aria-label="Edit post text"]'
    ) as HTMLTextAreaElement | null;
    if (!box) {
      throw new Error("no edit box");
    }
    expect(box.value).toBe("We push on through the bog.");
    const setter = Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      "value"
    )?.set;
    act(() => {
      setter?.call(box, "We push on through the bog, quietly.");
      box.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const save = view.querySelector(
      'button[aria-label="Save edit"]'
    ) as HTMLButtonElement | null;
    if (!save) {
      throw new Error("no save button");
    }
    await act(async () => {
      save.click();
    });
    expect(editPost).toHaveBeenCalledWith({
      postId: "post-1",
      text: "We push on through the bog, quietly.",
    });
  });

  it("deletes through a confirm step", async () => {
    deletePost.mockResolvedValue(undefined);
    const view = render();
    act(() => {
      buttons(view, "Delete post")[0]?.click();
    });
    const confirm = view.querySelector(
      'button[aria-label="Confirm delete"]'
    ) as HTMLButtonElement | null;
    if (!confirm) {
      throw new Error("no delete confirm");
    }
    await act(async () => {
      confirm.click();
    });
    expect(deletePost).toHaveBeenCalledWith({ postId: "post-1" });
  });
});

describe("ChatFeed email deep links", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
    state.chat.postsByChannel = { ic: [post()] };
    state.chat.focusedPostId = undefined;
  });

  it("uses the shared focus anchor for a linked post", () => {
    state.chat.postsByChannel = {
      ic: [post(), post({ id: "post-2", text: "A later post" })],
    };
    state.chat.focusedPostId = "post-2";
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <ThemeProvider theme={theme}>
          <ChatFeed channel={ic} />
        </ThemeProvider>
      );
    });

    // Search and email deep links share the same store-driven anchor; no
    // second anchor format or highlight path is introduced here.
    expect(container?.querySelector('[id="post-post-1"]')).not.toBeNull();
    expect(container?.querySelector('[id="post-post-2"]')).not.toBeNull();
    expect(
      container?.querySelector('[id="post-post-2"]')?.getAttribute("data-highlighted")
    ).toBe("true");
  });

  it("keeps the jump target in view when the post window changes", () => {
    // The focus effect is declared after the sticky-bottom effects, so its
    // scroll survives their pin-to-bottom on mount and on a new arrival.
    const scrollHeight = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      "scrollHeight"
    );
    const clientHeight = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      "clientHeight"
    );
    const intoView = Object.getOwnPropertyDescriptor(
      Element.prototype,
      "scrollIntoView"
    );
    Object.defineProperty(HTMLElement.prototype, "scrollHeight", {
      configurable: true,
      value: 1000,
    });
    Object.defineProperty(HTMLElement.prototype, "clientHeight", {
      configurable: true,
      value: 400,
    });
    const scrollIntoView = vi.fn(function (this: Element) {
      const scroller = document.querySelector(
        '[aria-label^="Posts in"]'
      ) as HTMLElement | null;
      if (scroller) scroller.scrollTop = 120;
    });
    Object.defineProperty(Element.prototype, "scrollIntoView", {
      configurable: true,
      writable: true,
      value: scrollIntoView,
    });

    try {
      state.chat.postsByChannel = { ic: [post()] };
      state.chat.focusedPostId = "post-1";
      container = document.createElement("div");
      document.body.appendChild(container);
      root = createRoot(container);
      const render = () =>
        root?.render(
          <ThemeProvider theme={theme}>
            <ChatFeed channel={ic} />
          </ThemeProvider>
        );
      act(() => render());

      // A new post growing the live window must not pin the reader back to
      // the bottom after the jump.
      state.chat.postsByChannel = {
        ic: [post(), post({ id: "post-2", text: "A later post" })],
      };
      act(() => render());

      const scroller = container?.querySelector(
        '[aria-label^="Posts in"]'
      ) as HTMLElement;
      expect(scrollIntoView).toHaveBeenCalled();
      expect(scroller.scrollTop).toBe(120);
      expect(scroller.scrollTop).not.toBe(scroller.scrollHeight);
    } finally {
      if (scrollHeight) {
        Object.defineProperty(HTMLElement.prototype, "scrollHeight", scrollHeight);
      } else {
        Reflect.deleteProperty(HTMLElement.prototype, "scrollHeight");
      }
      if (clientHeight) {
        Object.defineProperty(HTMLElement.prototype, "clientHeight", clientHeight);
      } else {
        Reflect.deleteProperty(HTMLElement.prototype, "clientHeight");
      }
      if (intoView) {
        Object.defineProperty(Element.prototype, "scrollIntoView", intoView);
      } else {
        Reflect.deleteProperty(Element.prototype, "scrollIntoView");
      }
    }
  });
});

// Seam under test: the journey prompt post (#342). The button renders
// from the post's structured move id (#346) when the campaign's ruleset
// has that move, and clicking it opens the move through the same dialog
// the moves list opens (appState.openDialog), for the clicker in their
// own session. The campaign page never sets the sheet's current
// character, so the click binds the clicker's active character in this
// campaign (or clears it when they have none) before opening: the
// tests follow the opened id into the real move dialog in the store
// state the click leaves — with the character, its stat rolls from
// their values; without one, stats by name only, no roll buttons, no
// Adds. An unknown move id shows no button, while the post text still
// names it.
describe("ChatFeed journey prompt roll button", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
    state.auth.uid = "player-1";
    state.chat.postsByChannel = { ic: [post()] };
    state.campaigns.currentCampaign.characters.characterMap = {};
    state.characters.characterMap = {};
    state.campaigns.currentCampaign.currentCampaignId = "camp-1";
    state.characters.currentCharacter.currentCharacterId = undefined;
    state.characters.currentCharacter.currentCharacter = undefined;
    state.rules.moveMaps.moveMap = {
      "move:test/oath": { _id: "move:test/oath", name: "Swear the Oath" },
    };
    vi.clearAllMocks();
  });

  function render(): HTMLDivElement {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <ThemeProvider theme={theme}>
          <ChatFeed channel={ic} />
        </ThemeProvider>
      );
    });
    return container as HTMLDivElement;
  }

  function rollButton(view: HTMLDivElement): HTMLButtonElement | null {
    return view.querySelector(
      'button[aria-label="Roll Swear the Oath"]'
    ) as HTMLButtonElement | null;
  }

  // The mocked store's setCurrentCharacterId mirrors the real slice
  // (currentCharacter.slice.ts): the named character is resolved from
  // the signed-in user's own character map — the global map the real
  // setter reads, not the campaign map the button's finder reads — and
  // becomes the current character the move dialog reads.
  function mirrorRealSetCurrentCharacter() {
    vi.mocked(
      state.characters.currentCharacter.setCurrentCharacterId
    ).mockImplementation((characterId?: string) => {
      state.characters.currentCharacter.currentCharacterId = characterId;
      const doc = characterId
        ? state.characters.characterMap[characterId]
        : undefined;
      state.characters.currentCharacter.currentCharacter = doc
        ? (doc as unknown as { name: string })
        : undefined;
    });
  }

  function journeyPost() {
    state.rules.moveMaps.moveMap = {
      "move:test/oath": {
        _id: "move:test/oath",
        name: "Swear the Oath",
        roll_type: "action_roll",
        text: "When you swear the oath, mark it.",
        trigger: {
          text: "",
          conditions: [
            { roll_options: [{ using: "stat", stat: "edge" }] },
          ],
        },
      } as unknown as { _id: string; name: string },
    };
    state.chat.postsByChannel = {
      ic: [
        post({
          text: "Journey prompt: roll Swear the Oath.",
          journeyPromptMoveId: "move:test/oath",
        }),
      ],
    };
  }

  // Follow the button's opened id into the real move dialog, in the
  // store state the click left behind.
  function mountMoveDialog(openedId: string) {
    act(() => root?.unmount());
    root = undefined;
    container?.remove();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <ThemeProvider theme={theme}>
          <SnackbarProvider>
            <MoveDialogContent
              id={openedId}
              handleBack={vi.fn()}
              handleClose={vi.fn()}
              isLastItem={true}
            />
          </SnackbarProvider>
        </ThemeProvider>
      );
    });
    return container as HTMLDivElement;
  }

  function dialogRollLabels(view: HTMLDivElement): string[] {
    return Array.from(view.querySelectorAll("button"))
      .map((button) => button.getAttribute("aria-label") ?? button.textContent)
      .filter((label) => /^roll\b/i.test(label ?? "")) as string[];
  }

  it("opens the move for the player's active campaign character", () => {
    mirrorRealSetCurrentCharacter();
    const hero = {
      uid: "player-1",
      campaignId: "camp-1",
      name: "Sam Hero",
      stats: { edge: 2 },
      conditionMeters: {},
      adds: 0,
    };
    // Both maps hold the clicker's own character in production: the
    // campaign map feeds the button's finder, the global user map
    // feeds the real setter the click calls.
    state.campaigns.currentCampaign.characters.characterMap = {
      "char-1": hero,
    };
    state.characters.characterMap = { "char-1": hero };
    journeyPost();
    const view = render();

    const button = rollButton(view);
    expect(button).not.toBeNull();
    act(() => {
      button?.click();
    });
    expect(state.characters.currentCharacter.setCurrentCharacterId).toHaveBeenCalledWith(
      "char-1"
    );
    expect(state.appState.openDialog).toHaveBeenCalledWith("move:test/oath");
    expect(state.appState.openDialog).toHaveBeenCalledTimes(1);

    const [openedId] = vi.mocked(state.appState.openDialog).mock.calls[0];
    const dialog = mountMoveDialog(openedId);
    expect(dialog.textContent).toContain("Swear the Oath");
    expect(dialogRollLabels(dialog)).toEqual(["Roll Edge +2"]);
    expect(dialog.textContent).toContain("Adds");
  });

  it("opens the move with no character for a player with no active character", () => {
    mirrorRealSetCurrentCharacter();
    journeyPost();
    const view = render();

    const button = rollButton(view);
    expect(button).not.toBeNull();
    act(() => {
      button?.click();
    });
    expect(state.characters.currentCharacter.setCurrentCharacterId).toHaveBeenCalledWith(
      undefined
    );
    expect(state.appState.openDialog).toHaveBeenCalledWith("move:test/oath");
    expect(state.appState.openDialog).toHaveBeenCalledTimes(1);

    // In the no-character store state the click leaves, the dialog
    // renders the move with the stat by name only, no roll buttons and
    // no Adds.
    const [openedId] = vi.mocked(state.appState.openDialog).mock.calls[0];
    const dialog = mountMoveDialog(openedId);
    expect(dialog.textContent).toContain("Swear the Oath");
    expect(dialog.textContent).toContain("edge");
    expect(dialog.textContent).not.toContain("Adds");
    expect(dialogRollLabels(dialog)).toEqual([]);
  });

  it("shows no button for a move id the ruleset does not have", () => {
    state.chat.postsByChannel = {
      ic: [
        post({
          text: "Journey prompt: roll A Forgotten Move.",
          journeyPromptMoveId: "move:test/unknown",
        }),
      ],
    };
    const view = render();

    expect(view.textContent).toContain("Journey prompt: roll A Forgotten Move.");
    expect(rollButton(view)).toBeNull();
    expect(
      view.querySelector('button[aria-label^="Roll "]')
    ).toBeNull();
  });
});
