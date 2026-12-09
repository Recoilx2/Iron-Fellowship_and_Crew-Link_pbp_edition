/** @vitest-environment jsdom */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { InitiativeStatus } from "api-calls/character/_character.type";
import { useInitiativeStatusText } from "../useInitiativeStatusText";

const store = vi.hoisted(() => ({
  state: {
    rules: {
      baseRuleset: undefined as { _id: string; title: string } | undefined,
    },
  },
}));

vi.mock("stores/store", () => ({
  useStore: (selector: (state: typeof store.state) => unknown) =>
    selector(store.state),
}));

function InitiativeProbe() {
  const labels = useInitiativeStatusText();
  const shortLabels = useInitiativeStatusText(true);
  return (
    <p>
      {labels[InitiativeStatus.HasInitiative]}|
      {labels[InitiativeStatus.DoesNotHaveInitiative]}|
      {shortLabels[InitiativeStatus.DoesNotHaveInitiative]}|
      {labels[InitiativeStatus.OutOfCombat]}
    </p>
  );
}

function renderProbe(rulesetId: string) {
  (
    globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  store.state.rules.baseRuleset = { _id: rulesetId, title: rulesetId };
  act(() => root.render(<InitiativeProbe />));
  const text = container.textContent;
  act(() => root.unmount());
  container.remove();
  return text;
}

describe("useInitiativeStatusText", () => {
  it("reads the classic profile's initiative text", () => {
    expect(renderProbe("classic")).toBe(
      "Has Initiative|Does not have Initiative|No Initiative|Out of Combat",
    );
  });

  it("reads the starforged profile's initiative text", () => {
    expect(renderProbe("starforged")).toBe(
      "In Control|In a Bad Spot|In a Bad Spot|Out of Combat",
    );
  });

  it("reads the generic profile's initiative text", () => {
    expect(renderProbe("frontier")).toBe(
      "Has Initiative|Does not have Initiative|No Initiative|Out of Combat",
    );
  });
});
