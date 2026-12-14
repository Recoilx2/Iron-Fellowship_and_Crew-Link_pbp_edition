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
import { loadSiteConfig } from "config/siteConfig";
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

// The site config is loaded before the first render alongside the rules,
// so the page title, app name and default theme read the server's name
// from the start (#294). Mounted rules packages are registered before the
// first render; they join the catalogue and do not replace the site's
// branding (#291). No ruleset is loaded at start-up (#296): each play
// context (a campaign, a lone character, the rules page) loads its own
// ruleset into the store explicitly, settings included. A bad mount or
// load is logged and the site still renders rather than blocking; the
// site config loader falls back to the defaults itself.
Promise.allSettled([
  bootstrapRules().catch((e) => logError("bootstrapRules", e)),
  loadSiteConfig(),
]).then(render);
