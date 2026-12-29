import { ReactNode } from "react";
import CharacterIcon from "@mui/icons-material/Person";
import CampaignIcon from "@mui/icons-material/Groups";
import WorldIcon from "@mui/icons-material/Public";
import AdventureIcon from "@mui/icons-material/LibraryBooks";
import RulesetIcon from "@mui/icons-material/Book";
import RulesIcon from "@mui/icons-material/MenuBook";
import SignUpIcon from "@mui/icons-material/PersonAdd";
import LoginIcon from "@mui/icons-material/AccountCircle";
import { BASE_ROUTES, basePaths } from "routes";
import { NAV_ROUTES } from "hooks/useActiveNavRoute";
import { AUTH_STATE } from "stores/auth/auth.slice.type";

/**
 * The shared list of main-menu items (tickets #764 and #750, spec #707).
 * Both the phone menu drawer and the desktop rail read their rows from
 * here, so the two menus always agree. Signed in, the order is
 * Campaigns, Characters, Adventures, Rulesets, Rules and Worlds;
 * signed out, the menu keeps Log In and Sign Up.
 */
export interface MainMenuItem {
  label: string;
  icon: ReactNode;
  href: string;
  /** The nav section the item belongs to, for the current-page highlight. */
  route: NAV_ROUTES;
  /** Whether a signed-in person sees the item (false: signed-out only). */
  signedIn: boolean;
}

export const MAIN_MENU_ITEMS: MainMenuItem[] = [
  {
    label: "Campaigns",
    icon: <CampaignIcon />,
    href: basePaths[BASE_ROUTES.CAMPAIGN],
    route: NAV_ROUTES.CAMPAIGN,
    signedIn: true,
  },
  {
    label: "Characters",
    icon: <CharacterIcon />,
    href: basePaths[BASE_ROUTES.CHARACTER],
    route: NAV_ROUTES.CHARACTER,
    signedIn: true,
  },
  {
    label: "Adventures",
    icon: <AdventureIcon />,
    href: basePaths[BASE_ROUTES.PLAYSETS],
    route: NAV_ROUTES.ADVENTURE,
    signedIn: true,
  },
  {
    label: "Rulesets",
    icon: <RulesetIcon />,
    href: basePaths[BASE_ROUTES.RULESETS],
    route: NAV_ROUTES.RULESETS,
    signedIn: true,
  },
  {
    label: "Rules",
    icon: <RulesIcon />,
    href: basePaths[BASE_ROUTES.RULES],
    route: NAV_ROUTES.RULES,
    signedIn: true,
  },
  {
    label: "Worlds",
    icon: <WorldIcon />,
    href: basePaths[BASE_ROUTES.WORLD],
    route: NAV_ROUTES.WORLD,
    signedIn: true,
  },
  {
    label: "Log In",
    icon: <LoginIcon />,
    href: basePaths[BASE_ROUTES.LOGIN],
    route: NAV_ROUTES.LOGIN,
    signedIn: false,
  },
  {
    label: "Sign Up",
    icon: <SignUpIcon />,
    href: basePaths[BASE_ROUTES.SIGNUP],
    route: NAV_ROUTES.SIGNUP,
    signedIn: false,
  },
];

/** The rows a menu shows for the person's sign-in state. */
export function visibleMainMenuItems(authStatus: AUTH_STATE): MainMenuItem[] {
  return MAIN_MENU_ITEMS.filter((item) =>
    authStatus === AUTH_STATE.AUTHENTICATED ? item.signedIn : !item.signedIn
  );
}
