import { BASE_ROUTES, basePaths } from "routes";

export enum PLAYSET_ROUTES {
  PAGE,
  BUILDER,
}

export const playsetPaths: { [key in PLAYSET_ROUTES]: string } = {
  [PLAYSET_ROUTES.PAGE]: ":playsetId",
  [PLAYSET_ROUTES.BUILDER]: ":playsetId/builder",
};

/** The page address for one playset (#362). */
export function constructPlaysetPath(playsetId: string): string {
  return `${basePaths[BASE_ROUTES.PLAYSETS]}/${playsetId}`;
}

/** The builder page address for one playset (#376). */
export function constructPlaysetBuilderPath(playsetId: string): string {
  return `${basePaths[BASE_ROUTES.PLAYSETS]}/${playsetId}/builder`;
}
