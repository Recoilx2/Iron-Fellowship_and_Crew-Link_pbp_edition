import { BASE_ROUTES, basePaths } from "routes";

export enum RULESET_ROUTES {
  BUILDER,
}

export const rulesetPaths: { [key in RULESET_ROUTES]: string } = {
  [RULESET_ROUTES.BUILDER]: ":rulesetId/builder",
};

/** The builder page address for one ruleset (#314). */
export function constructRulesetBuilderPath(rulesetId: string): string {
  return `${basePaths[BASE_ROUTES.RULESETS]}/${rulesetId}/builder`;
}
