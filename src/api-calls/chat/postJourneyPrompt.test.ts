import { describe, expect, it, vi, beforeEach } from "vitest";

import { postJourneyPrompt } from "api-calls/chat/postJourneyPrompt";
import { createPost } from "api-calls/chat/createPost";
import { getSupabaseClient } from "config/supabase.config";

vi.mock("config/supabase.config");
vi.mock("api-calls/chat/createPost");

const mockedClient = vi.mocked(getSupabaseClient);
const mockedCreatePost = vi.mocked(createPost);

// Seam under test: the journey prompt funnel (#346). The mover's client
// posts one prompt to the campaign's starting IC channel naming the
// move from the `journey prompt` setting, carrying the move id as a
// structured field and no roll, as the mover themselves — nobody
// character-speaking. Only the mover's client calls this, so only it
// can post.
function setUpClient(channelId: string | null = "ic-1") {
  const client = {
    from: () => ({
      select: () => ({
        eq: () => ({
          eq: () => ({
            eq: () => ({
              limit: () => ({
                single: () =>
                  Promise.resolve(
                    channelId
                      ? { data: { id: channelId }, error: null }
                      : {
                          data: null,
                          error: new Error("no rows"),
                        }
                  ),
              }),
            }),
          }),
        }),
      }),
    }),
    auth: {
      getSession: () =>
        Promise.resolve({
          data: { session: { user: { id: "player-1" } } },
          error: null,
        }),
    },
  };
  mockedClient.mockReturnValue(client as never);
  mockedCreatePost.mockResolvedValue("post-1");
}

describe("postJourneyPrompt", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    setUpClient();
  });

  it("posts one prompt naming the move to the starting IC channel, with the move id structured and no roll", async () => {
    const id = await postJourneyPrompt({
      campaignId: "campaign-1",
      moveId: "move:frontier/frontier_moves/swear_an_oath",
      moveName: "Swear a Frontier Oath",
    });

    expect(id).toBe("post-1");
    expect(mockedCreatePost).toHaveBeenCalledTimes(1);
    expect(mockedCreatePost).toHaveBeenCalledWith({
      channelId: "ic-1",
      text: "Journey prompt: roll Swear a Frontier Oath.",
      speakerCharacterId: null,
      speakerNpcId: null,
      journeyPromptMoveId: "move:frontier/frontier_moves/swear_an_oath",
    });
    const posted = mockedCreatePost.mock.calls[0][0] as {
      roll?: unknown;
    };
    expect(posted.roll).toBeUndefined();
  });

  it("names the move id itself when the ruleset's move name is unknown", async () => {
    await postJourneyPrompt({
      campaignId: "campaign-1",
      moveId: "move:frontier/frontier_moves/swear_an_oath",
    });

    expect(mockedCreatePost).toHaveBeenCalledWith(
      expect.objectContaining({
        text: "Journey prompt: roll move:frontier/frontier_moves/swear_an_oath.",
        journeyPromptMoveId: "move:frontier/frontier_moves/swear_an_oath",
      })
    );
  });

  it("refuses without a campaign, a move, or an in-character channel", async () => {
    await expect(
      postJourneyPrompt({ campaignId: "", moveId: "move:x" })
    ).rejects.toThrow("A campaign is required to post its journey prompt.");
    await expect(
      postJourneyPrompt({ campaignId: "campaign-1", moveId: "" })
    ).rejects.toThrow("A move is required to post a journey prompt.");

    setUpClient(null);
    await expect(
      postJourneyPrompt({ campaignId: "campaign-1", moveId: "move:x" })
    ).rejects.toThrow("no rows");
    expect(mockedCreatePost).not.toHaveBeenCalled();
  });
});
