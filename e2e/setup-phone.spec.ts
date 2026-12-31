import { setupPassSuite } from "./setupSuite";

/**
 * The phone setup pass (#754, spec #707): at 390x844, drive the
 * whole setup path — campaigns home and the main menu drawer, a
 * new ruleset and its move, oracle table and asset hand forms, a
 * new adventure from its empty state through its NPC, place, lore
 * and random table forms, both builders (the stand-in model), the
 * four New campaign steps from the adventure, and the join page as
 * a second user — running the shared layout check, touch sizes
 * included, on every screen visited. The 13 tests themselves are
 * defined once in `./setupSuite` and run here at phone size.
 *
 * Nothing here may skip: setup throws without a running stack copy.
 */

setupPassSuite({
  label: "the setup pass at 390x844",
  viewport: { width: 390, height: 844 },
  touchSize: true,
  gmTag: "e2e-setup-phone-gm",
  playerTag: "e2e-setup-phone-player",
  homeAndMenuTitle:
    "the campaigns home and the main menu drawer pass the layout check",
});
