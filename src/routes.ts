import { HOMEBREW_ROUTES, homebrewPaths } from "pages/Homebrew/homebrewRoutes";

export enum BASE_ROUTES {
  CHARACTER,
  CAMPAIGN,
  WORLD,
  LOGIN,
  SIGNUP,
  HOME,
  HOMEBREW,
  RULES,
  RULESETS,
  PLAYSETS,
}

export const CHARACTER_PREFIX = "characters";
export const CAMPAIGN_PREFIX = "campaigns";
export const WORLD_PREFIX = "worlds";
export const ADVENTURE_PREFIX = "adventures";
export const RULESET_PREFIX = "rulesets";

export const basePaths: { [key in BASE_ROUTES]: string } = {
  [BASE_ROUTES.CHARACTER]: "/characters",
  [BASE_ROUTES.CAMPAIGN]: "/campaigns",
  [BASE_ROUTES.WORLD]: "/worlds",
  [BASE_ROUTES.HOMEBREW]: "/homebrew",
  [BASE_ROUTES.RULES]: "/rules",
  [BASE_ROUTES.RULESETS]: "/rulesets",
  [BASE_ROUTES.PLAYSETS]: "/adventures",
  [BASE_ROUTES.LOGIN]: "/login",
  [BASE_ROUTES.SIGNUP]: "/join",
  [BASE_ROUTES.HOME]: "/",
};

export const openPaths = [
  basePaths[BASE_ROUTES.LOGIN],
  basePaths[BASE_ROUTES.SIGNUP],
  basePaths[BASE_ROUTES.HOME],
  basePaths[BASE_ROUTES.HOMEBREW] + "/" + homebrewPaths[HOMEBREW_ROUTES.EDITOR],
];

export const onlyUnauthenticatedPaths = [
  basePaths[BASE_ROUTES.LOGIN],
  basePaths[BASE_ROUTES.SIGNUP],
];

export function constructRedirectUrlWithContinueParam(
  redirectPath: string,
  continuePath: string
) {
  const params = new URLSearchParams();
  params.append("continue", continuePath);

  return redirectPath + "?" + params.toString();
}
