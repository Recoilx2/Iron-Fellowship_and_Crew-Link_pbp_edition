import { ReactNode } from "react";
import CharacterIcon from "@mui/icons-material/Person";
import CampaignIcon from "@mui/icons-material/Groups";
import WorldIcon from "@mui/icons-material/Public";
import HomebrewIcon from "@mui/icons-material/Brush";
import RulesIcon from "@mui/icons-material/MenuBook";
import SignUpIcon from "@mui/icons-material/PersonAdd";
import LoginIcon from "@mui/icons-material/AccountCircle";
import { BASE_ROUTES, basePaths } from "routes";
import { NAV_ROUTES } from "hooks/useActiveNavRoute";

/**
 * The shared list of main-menu items (ticket #764, spec #707). The phone
 * menu drawer reads its rows from here; the desktop rail keeps its own
 * items until the next ticket points it at this list.
 *
 * Seeded with today's items in today's order: Characters, Campaigns,
 * Worlds, Homebrew and Rules for a signed-in person, Log In and Sign Up
 * when signed out.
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
    label: "Characters",
    icon: <CharacterIcon />,
    href: basePaths[BASE_ROUTES.CHARACTER],
    route: NAV_ROUTES.CHARACTER,
    signedIn: true,
  },
  {
    label: "Campaigns",
    icon: <CampaignIcon />,
    href: basePaths[BASE_ROUTES.CAMPAIGN],
    route: NAV_ROUTES.CAMPAIGN,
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
    label: "Homebrew",
    icon: <HomebrewIcon />,
    href: basePaths[BASE_ROUTES.HOMEBREW],
    route: NAV_ROUTES.HOMEBREW,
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
