import { Theme, createTheme } from "@mui/material";
import { sunsetTheme } from "./sunsetTheme";
import { hinterlandsTheme } from "./hinterlandsTheme";
import { sharedStatusColors, baseFontFamilies } from "./constants";
import { green } from "@mui/material/colors";
import { eidolonTheme } from "./eidolonTheme";
import { myriadTheme } from "./myriadTheme";
import { ThemeConfig, ThemeType, Themes } from "./theme.types";

export const themes: Record<Themes, ThemeConfig> = {
  [Themes.Sunset]: sunsetTheme,
  [Themes.Hinterlands]: hinterlandsTheme,
  [Themes.Eidolon]: eidolonTheme,
  [Themes.Myriad]: myriadTheme,
};

/** The smallest touch target, in px, a setup screen offers on a phone. */
const TOUCH_TARGET = 44;

// The controls the phone touch rule sizes. e2e/layoutCheck.ts measures the
// same kinds; keep the two lists in step.
const TOUCH_TARGET_SELECTOR = [
  ".MuiButton-root",
  ".MuiIconButton-root",
  ".MuiToggleButton-root",
  ".MuiCheckbox-root",
  ".MuiRadio-root",
  ".MuiSwitch-root",
  ".MuiTab-root",
  ".MuiListItemButton-root",
  ".MuiMenuItem-root",
]
  .map((selector) => `body.setup-screen ${selector}`)
  .join(", ");

export function getTheme(theme: Themes, type: ThemeType): Theme {
  let config = themes[theme];
  if (!config) {
    config = themes[Themes.Sunset];
  }
  return createTheme({
    palette: {
      mode: type === ThemeType.Light ? "light" : "dark",
      primary: config.palette.primary,
      secondary: green,
      darkGrey: config.configs[type].darkGrey,
      background: {
        ...config.configs[type].background,
        mapBackground:
          type === ThemeType.Light
            ? config.palette.grey[900]
            : config.configs[type].background.default,
      },
      divider: config.palette.grey[type === ThemeType.Light ? 300 : 600],
      grey: config.palette.grey,
      ...sharedStatusColors,
    },
    typography: {
      fontFamily: ["'Rubik Variable'", ...baseFontFamilies].join(","),
    },
    fontFamilyTitle: ["'Bebas Neue'", ...baseFontFamilies].join(","),
    shape: {
      borderRadius: config.borderRadius,
    },
    components: {
      // One rule for touch size (#722): at phone widths, and only while a
      // setup page's frame has put `setup-screen` on the body, every
      // control is at least 44 px each way. It is a body class, not a
      // wrapper, so dialogs, menus and drawers rendered outside the page
      // get it too; the campaign screen never sets the class. Kept in
      // MuiCssBaseline so a theme's own component overrides cannot replace
      // it.
      MuiCssBaseline: {
        styleOverrides: (theme: Theme) => ({
          [theme.breakpoints.down("sm")]: {
            [TOUCH_TARGET_SELECTOR]: {
              minWidth: TOUCH_TARGET,
              minHeight: TOUCH_TARGET,
            },
            // A switch draws its track inside its padding, so growing it
            // means growing the padding and centring the thumb.
            "body.setup-screen .MuiSwitch-root": {
              paddingTop: 15,
              paddingBottom: 15,
            },
            "body.setup-screen .MuiSwitch-root.MuiSwitch-sizeSmall": {
              paddingTop: 17,
              paddingBottom: 17,
            },
            "body.setup-screen .MuiSwitch-switchBase": {
              top: "50%",
              translate: "0 -50%",
            },
          },
        }),
      },
      MuiCard: {
        styleOverrides: {
          root: {
            backgroundImage: "unset!important", // Remove the annoying elevation background filter
          },
        },
      },
      MuiPaper: {
        styleOverrides: {
          root: {
            // border: `1px solid ${
            //   config.palette.grey[type === ThemeType.Light ? 300 : 700]
            // }`,
            backgroundImage: "unset!important", // Remove the annoying elevation background filter
          },
        },
      },
      MuiList: {
        styleOverrides: {
          root: {
            "&& .Mui-selected, && .Mui-selected:hover": {
              backgroundColor:
                config.palette.grey[type === ThemeType.Light ? 200 : 700],
            },
          },
        },
      },
      MuiButton: {
        styleOverrides: {
          root: ({ theme }) => {
            return {
              "&.Mui-focusVisible": {
                boxShadow: `inset 0 0 0 2px ${theme.palette.info.main}, 0 0 0 2px ${theme.palette.info.main}`,
                "&.dark-focus-outline": {
                  boxShadow: `inset 0 0 0 2px ${theme.palette.info.light}, 0 0 0 2px ${theme.palette.info.light}`,
                },
              },
            };
          },
        },
      },
      MuiButtonBase: {
        styleOverrides: {
          root: ({ theme }) => ({
            "&.Mui-focusVisible": {
              boxShadow: `inset 0 0 0 2px ${theme.palette.info.main}, 0 0 0 2px ${theme.palette.info.main}`,
              "&.dark-focus-outline": {
                boxShadow: `inset 0 0 0 2px ${theme.palette.info.light}, 0 0 0 2px ${theme.palette.info.light}`,
              },
            },
          }),
        },
      },
      ...(config.overrides ?? {}),
    },
  });
}
