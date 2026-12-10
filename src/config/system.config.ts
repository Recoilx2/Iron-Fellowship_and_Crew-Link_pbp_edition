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

