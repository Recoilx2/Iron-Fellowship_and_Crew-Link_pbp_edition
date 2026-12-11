/** @vitest-environment jsdom */
import { afterEach, describe, expect, it } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { Datasworn } from "@datasworn-community/core";
import { useStore } from "stores/store";
import { useDataswornRulesetId } from "../useDataswornRulesetId";

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

function Probe(props: { catalogueRulesetId?: string }) {
  const dataswornRulesetId = useDataswornRulesetId(
    props.catalogueRulesetId,
  );
  return <p>{dataswornRulesetId ?? "none"}</p>;
}

describe("useDataswornRulesetId", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
    useStore.setState((store) => {
      store.rules.activeRulesetId = "";
      store.rules.baseRuleset = undefined;
    });
  });

  function renderProbe(catalogueRulesetId?: string): string {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(<Probe catalogueRulesetId={catalogueRulesetId} />);
    });
    return container.textContent ?? "";
  }

  it("resolves a user copy's catalogue id to its Datasworn id", () => {
    // A copy of classic has its own catalogue id but keeps classic's
    // Datasworn content id (#272), so its expansions are classic's.
    useStore.setState((store) => {
      store.rules.activeRulesetId = "user-copy-1";
      store.rules.baseRuleset = {
        _id: "classic",
        title: "Ironsworn",
      } as Datasworn.Ruleset;
    });

    expect(renderProbe("user-copy-1")).toBe("classic");
  });

  it("offers nothing while another ruleset is the loaded one", () => {
    useStore.setState((store) => {
      store.rules.activeRulesetId = "classic";
      store.rules.baseRuleset = {
        _id: "classic",
        title: "Ironsworn",
      } as Datasworn.Ruleset;
    });

    expect(renderProbe("starforged")).toBe("none");
  });

  it("offers nothing with no catalogue id", () => {
    useStore.setState((store) => {
      store.rules.activeRulesetId = "classic";
      store.rules.baseRuleset = {
        _id: "classic",
        title: "Ironsworn",
      } as Datasworn.Ruleset;
    });

    expect(renderProbe(undefined)).toBe("none");
  });
});
