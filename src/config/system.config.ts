import { GAME_SYSTEMS, GameSystemChooser } from "types/GameSystems.type";
import { shippedAskTheOracleIds } from "./rulesetProfile";

export type MultiOracleConfig = {
  tables: string | string[];
  joinTables?: boolean;
};

export enum Oracles {}

export enum AskTheOracle {
  AlmostCertain = "almost_certain",
  Likely = "likely",
  FiftyFifty = "fifty_fifty",
  Unlikely = "unlikely",
  SmallChance = "small_chance",
}

interface OracleMap {
  askTheOracle: {
    [AskTheOracle.AlmostCertain]: string;
    [AskTheOracle.Likely]: string;
    [AskTheOracle.FiftyFifty]: string;
    [AskTheOracle.Unlikely]: string;
    [AskTheOracle.SmallChance]: string;
  };
}

export const sharedOracleConfig: GameSystemChooser<OracleMap> = {
  [GAME_SYSTEMS.IRONSWORN]: {
    askTheOracle: shippedAskTheOracleIds.classic,
  },
  [GAME_SYSTEMS.STARFORGED]: {
    askTheOracle: shippedAskTheOracleIds.starforged,
  },
};
