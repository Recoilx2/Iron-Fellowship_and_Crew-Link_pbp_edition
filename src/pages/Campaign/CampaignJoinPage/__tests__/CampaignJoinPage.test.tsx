/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, Root } from "react-dom/client";
import { ThemeProvider, createTheme } from "@mui/material";

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const mockNavigate = vi.hoisted(() => vi.fn());
const mockPreviewCampaign = vi.hoisted(() => vi.fn());
const mockJoinCampaign = vi.hoisted(() => vi.fn());
const mockGetCampaign = vi.hoisted(() => vi.fn());

const mockParams = vi.hoisted(() => ({
  campaignId: "camp-1" as string | undefined,
}));

const mockState = vi.hoisted(() => ({
  uid: "user-1" as string | undefined,
  campaignMap: {} as Record<string, { users: string[] }>,
}));

vi.mock("react-router-dom", () => ({
  useParams: () => mockParams,
  useNavigate: () => mockNavigate,
  Navigate: ({ to }: { to: string }) => (
    <div data-testid="navigate-redirect" data-to={to} />
  ),
  Link: ({
    to,
    children,
  }: {
    to: string;
    children: React.ReactNode;
  }) => <a href={to}>{children}</a>,
}));

vi.mock("stores/store", () => ({
  useStore: (selector: (store: unknown) => unknown) =>
    selector({
      auth: { uid: mockState.uid },
      campaigns: {
        campaignMap: mockState.campaignMap,
        previewCampaign: mockPreviewCampaign,
        joinCampaign: mockJoinCampaign,
        getCampaign: mockGetCampaign,
      },
    }),
}));

vi.mock("providers/HeadProvider/Head", () => ({ Head: () => null }));
vi.mock("hooks/useAppName", () => ({ useAppName: () => "TestApp" }));

vi.mock("components/shared/Layout", () => ({
  PageContent: (props: { children?: React.ReactNode }) => (
    <div>{props.children}</div>
  ),
  PageHeader: (props: { label?: string }) => <h1>{props.label}</h1>,
}));

vi.mock("components/shared/EmptyState/EmptyState", () => ({
  EmptyState: (props: {
    title?: string;
    message?: string | React.ReactNode;
    callToAction?: React.ReactNode;
  }) => (
    <div>
      <div data-testid="empty-state-title">{props.title}</div>
      <div data-testid="empty-state-message">{props.message}</div>
      <div data-testid="empty-state-cta">{props.callToAction}</div>
    </div>
  ),
}));

import { CampaignJoinPage } from "../CampaignJoinPage";

const theme = createTheme();

describe("CampaignJoinPage (#721)", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  beforeEach(() => {
    mockParams.campaignId = "camp-1";
    mockState.uid = "user-1";
    mockState.campaignMap = {};
    mockPreviewCampaign.mockResolvedValue({ id: "camp-1", name: "Test Campaign" });
    mockJoinCampaign.mockResolvedValue({ id: "camp-1", name: "Test Campaign" });
    mockGetCampaign.mockResolvedValue({
      name: "Test Campaign",
      users: ["user-1"],
      characters: [],
    });
  });

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
    vi.clearAllMocks();
  });

  async function renderPage() {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <ThemeProvider theme={theme}>
          <CampaignJoinPage />
        </ThemeProvider>
      );
    });
    // Let the previewCampaign promise settle.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    return container;
  }

  function findJoinButton(view: HTMLDivElement): HTMLButtonElement | undefined {
    return Array.from(view.querySelectorAll("button")).find((button) =>
      button.textContent?.includes("Join")
    ) as HTMLButtonElement | undefined;
  }

  it("shows 'Joining…' with a disabled button while the join runs, and a second press makes no second call", async () => {
    // A join call that never resolves within the test: the button must show
    // the in-progress state before the call settles.
    let resolveJoin: (value: { id: string; name: string }) => void;
    mockJoinCampaign.mockImplementation(
      () =>
        new Promise<{ id: string; name: string }>((resolve) => {
          resolveJoin = resolve;
        })
    );

    const view = await renderPage();
    const joinButton = findJoinButton(view);
    expect(joinButton).toBeDefined();
    expect(joinButton!.textContent).toContain("Join");
    expect(joinButton!.disabled).toBe(false);

    // Press Join: the button changes at once, before the call resolves.
    await act(async () => {
      joinButton!.click();
    });

    const joiningButton = findJoinButton(view);
    expect(joiningButton).toBeDefined();
    expect(joiningButton!.textContent).toContain("Joining");
    expect(joiningButton!.disabled).toBe(true);

    // A second press while the first join runs makes no second call.
    await act(async () => {
      joiningButton!.click();
    });
    expect(mockJoinCampaign).toHaveBeenCalledTimes(1);

    // Let the join resolve so the test can clean up.
    await act(async () => {
      resolveJoin!({ id: "camp-1", name: "Test Campaign" });
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  });

  it("reads the campaign and navigates to its page after a successful join, without waiting for the live campaign list", async () => {
    // The live campaign list never updates: campaignMap stays empty.
    mockState.campaignMap = {};

    const view = await renderPage();
    const joinButton = findJoinButton(view);
    expect(joinButton).toBeDefined();

    await act(async () => {
      joinButton!.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    // The join call ran, then the campaign was read directly.
    expect(mockJoinCampaign).toHaveBeenCalledTimes(1);
    expect(mockJoinCampaign).toHaveBeenCalledWith("camp-1");
    expect(mockGetCampaign).toHaveBeenCalledTimes(1);
    expect(mockGetCampaign).toHaveBeenCalledWith("camp-1");

    // The page navigated to the campaign's page.
    expect(mockNavigate).toHaveBeenCalledTimes(1);
    expect(mockNavigate).toHaveBeenCalledWith("/campaigns/camp-1");
  });

  it("shows the generic failure message with a 'ref:' code and lets Join be pressed again", async () => {
    mockJoinCampaign.mockRejectedValue(new Error("join failed"));

    const view = await renderPage();
    const joinButton = findJoinButton(view);
    expect(joinButton).toBeDefined();

    await act(async () => {
      joinButton!.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    // The page shows a generic message with a ref code.
    const message = view.querySelector('[data-testid="empty-state-message"]');
    expect(message?.textContent).toContain("ref:");

    // The button reads Join again and is enabled.
    const retryButton = findJoinButton(view);
    expect(retryButton).toBeDefined();
    expect(retryButton!.textContent).toContain("Join");
    expect(retryButton!.textContent).not.toContain("Joining");
    expect(retryButton!.disabled).toBe(false);

    // Pressing it retries the join.
    mockJoinCampaign.mockResolvedValue({ id: "camp-1", name: "Test Campaign" });
    await act(async () => {
      retryButton!.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(mockJoinCampaign).toHaveBeenCalledTimes(2);
  });

  it("an existing member opening the join link goes straight to the campaign", async () => {
    // The user is already in the campaign: the live campaign list has them.
    mockState.campaignMap = {
      "camp-1": { users: ["user-1"] },
    };

    const view = await renderPage();

    // The page redirects straight to the campaign, no Join button shown.
    const redirect = view.querySelector('[data-testid="navigate-redirect"]');
    expect(redirect).toBeDefined();
    expect(redirect?.getAttribute("data-to")).toBe("/campaigns/camp-1");
    expect(mockJoinCampaign).not.toHaveBeenCalled();
  });
});
