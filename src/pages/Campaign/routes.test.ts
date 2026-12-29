import { describe, expect, it } from "vitest";
import { constructCampaignNewPath } from "./routes";

describe("constructCampaignNewPath", () => {
  it("builds the New campaign address with an adventure in it (#763)", () => {
    expect(
      constructCampaignNewPath({ adventure: "adventure-2" })
    ).toBe("/campaigns/new?adventure=adventure-2");
  });
});
