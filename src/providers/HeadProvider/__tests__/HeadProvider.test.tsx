/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot } from "react-dom/client";

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("hooks/useGameSystem", () => ({ getSystem: () => "ironsworn" }));
vi.mock("react-router-dom", () => ({ useLocation: () => ({ pathname: "/" }) }));
vi.mock("providers/ThemeProvider/useThemeValue", () => ({
  useThemeValue: () => "/theme/eidolon.svg",
}));
// The head side effects belong to react-helmet-async; render its children
// directly so this test pins only the choices made by HeadProvider.
vi.mock("react-helmet-async", () => ({
  HelmetProvider: ({ children }: { children: React.ReactNode }) => children,
  Helmet: ({ children }: { children: React.ReactNode }) => children,
}));

import { HeadProvider } from "../HeadProvider";
import { loadSiteConfig } from "config/siteConfig";

function renderHead() {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(<HeadProvider>child</HeadProvider>);
  });
  return container;
}

afterEach(async () => {
  document.body.innerHTML = "";
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({ ok: false, status: 404, json: async () => ({}) })),
  );
  await loadSiteConfig();
  vi.unstubAllGlobals();
});

describe("HeadProvider favicon", () => {
  it("follows the selected theme", () => {
    const container = renderHead();
    expect(
      container.querySelector('link[rel="icon"]')?.getAttribute("href"),
    ).toBe("/theme/eidolon.svg");
  });
});

describe("HeadProvider title", () => {
  it("reads the page title and site name from the site config", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({ name: "Test Table" }),
      })),
    );
    await loadSiteConfig();

    const container = renderHead();

    expect(container.querySelector("title")?.textContent).toBe("Test Table");
    expect(
      container
        .querySelector('meta[property="og:site_name"]')
        ?.getAttribute("content"),
    ).toBe("Test Table");
    expect(
      container
        .querySelector('meta[property="og:title"]')
        ?.getAttribute("content"),
    ).toBe("Test Table");
  });
});
