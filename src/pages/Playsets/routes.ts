import { BASE_ROUTES, basePaths } from "routes";

export enum PLAYSET_ROUTES {
  PAGE,
}

export const playsetPaths: { [key in PLAYSET_ROUTES]: string } = {
  [PLAYSET_ROUTES.PAGE]: ":playsetId",
};

/** The page address for one playset (#362). */
export function constructPlaysetPath(playsetId: string): string {
  return `${basePaths[BASE_ROUTES.PLAYSETS]}/${playsetId}`;
}
