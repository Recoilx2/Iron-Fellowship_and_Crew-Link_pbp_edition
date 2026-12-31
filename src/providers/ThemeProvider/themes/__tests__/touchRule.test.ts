import { describe, expect, it } from "vitest";
import { getTheme } from "../index";
import { ThemeType, Themes } from "../theme.types";

type Rules = Record<string, Record<string, Record<string, unknown>>>;

function cssBaselineRules(theme: ReturnType<typeof getTheme>): Rules {
  const overrides = theme.components?.MuiCssBaseline?.styleOverrides;
  expect(typeof overrides).toBe("function");
  return (overrides as unknown as (t: typeof theme) => Rules)(theme);
}

describe("the phone touch-size rule", () => {
  for (const name of Object.values(Themes)) {
    for (const type of Object.values(ThemeType)) {
      it(`${name} ${type}: 44 px under setup-screen below sm, nothing else`, () => {
        const theme = getTheme(name, type);
        const rules = cssBaselineRules(theme);

        // Only the phone media query carries the rule.
        expect(Object.keys(rules)).toEqual([theme.breakpoints.down("sm")]);
        const phone = rules[theme.breakpoints.down("sm")];

        // Every selector is scoped to the setup-screen body class.
        for (const selectorList of Object.keys(phone)) {
          for (const selector of selectorList.split(", ")) {
            expect(selector.startsWith("body.setup-screen ")).toBe(true);
          }
        }

        const sized = Object.entries(phone).find(
          ([, declarations]) => declarations.minHeight === 44
        );
        expect(sized).toBeDefined();
        const [selectorList, declarations] = sized!;
        expect(declarations.minWidth).toBe(44);
        for (const kind of [
          "MuiButton",
          "MuiIconButton",
          "MuiToggleButton",
          "MuiCheckbox",
          "MuiRadio",
          "MuiSwitch",
          "MuiTab",
          "MuiListItemButton",
          "MuiMenuItem",
        ]) {
          expect(selectorList).toContain(`.${kind}-root`);
        }
      });
    }
  }
});
