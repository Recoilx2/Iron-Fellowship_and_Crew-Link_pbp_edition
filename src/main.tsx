import React from "react";
import ReactDOM from "react-dom/client";
import { AppProviders } from "providers/AppProviders";
import { Router } from "Router";
import "./styles.css";
import "./polyfills";

import "@fontsource-variable/rubik";
import "@fontsource/bebas-neue";
import { Dice } from "components/shared/Dice";
import { markDiceUnavailable } from "stores/appState/rollers/rollDice";
import { bootstrapRules } from "data/bootstrapRules";
import { useStore } from "stores/store";
import { logError } from "functions/errorReference";

// Without WebGL the 3D dice cannot start. Rolls then skip them at once
// rather than waiting for them to time out.
Promise.resolve()
  .then(() => Dice.init())
  .catch(() => markDiceUnavailable());

function render() {
  ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
    <React.StrictMode>
      <AppProviders>
        <Router />
      </AppProviders>
    </React.StrictMode>,
  );
}

// Mounted rules packages are registered before the first render, so branding
// already reflects the replacing ruleset. Then the store loads that one
// ruleset explicitly, settings included; nothing is preloaded at import. A
// bad mount or load is logged and the site still renders rather than blocking.
bootstrapRules()
  .then((rulesetId) => useStore.getState().rules.setRuleset(rulesetId))
  .catch((e) => logError("bootstrapRules", e))
  .finally(render);
