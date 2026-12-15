/** @vitest-environment jsdom */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import type { Datasworn } from "@datasworn-community/core";
import { useRulesetProfile } from "../useRulesetProfile";

const store = vi.hoisted(() => ({
  state: {
    rules: {
      baseRuleset: undefined as Datasworn.Ruleset | undefined,
    },
  },
}));

vi.mock("stores/store", () => ({
  useStore: (selector: (state: typeof store.state) => unknown) =>
    selector(store.state),
}));

const classic = {
  _id: "classic",
  title: "Ironsworn",
} as Datasworn.Ruleset;
const starforged = {
  _id: "starforged",
  title: "Starforged",
} as Datasworn.Ruleset;

function ProfileProbe() {
  const profile = useRulesetProfile();
  return (
    <p>
      {profile.id}:{profile.labels.game}
    </p>
  );
}

describe("useRulesetProfile", () => {
  it("returns the store ruleset's profile and changes with it", () => {
    (
      globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
    ).IS_REACT_ACT_ENVIRONMENT = true;
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    store.state.rules.baseRuleset = classic;
    act(() => root.render(<ProfileProbe />));
    expect(container.textContent).toBe("classic:Ironsworn");

    store.state.rules.baseRuleset = starforged;
    act(() => root.render(<ProfileProbe />));
    expect(container.textContent).toBe("starforged:Starforged");

    act(() => root.unmount());
    container.remove();
  });
});
