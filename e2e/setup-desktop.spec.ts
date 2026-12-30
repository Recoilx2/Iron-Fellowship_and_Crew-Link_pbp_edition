import { setupPassSuite } from "./setupSuite";

/**
 * The desktop setup pass (#754, spec #707): at 1440x900, visit the
 * same setup screens as the phone pass — campaigns home and the
 * main menu rail, a new ruleset and its move, oracle table and
 * asset hand forms, a new adventure from its empty state through
 * its NPC, place, lore and random table forms, both builders (the
 * stand-in model), the four New campaign steps from the adventure,
 * and the join page as a second user — running the shared layout
 * check, without its touch-size part, on every screen visited.
 * The 13 tests themselves are defined once in `./setupSuite` and
 * run here at desktop size.
 *
 * Nothing here may skip: setup throws without a running stack copy.
 */

setupPassSuite({
  label: "the setup pass at 1440x900",
  viewport: { width: 1440, height: 900 },
  touchSize: false,
  gmTag: "e2e-setup-desktop-gm",
  playerTag: "e2e-setup-desktop-player",
  homeAndMenuTitle:
    "the campaigns home and the main menu rail pass the layout check",
});
