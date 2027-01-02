export interface AssetDocument {
  id: string;
  enabledAbilities: Record<number, boolean>;
  optionValues?: Record<string, string>;
  controlValues?: Record<string, boolean | string | number>;
  order: number;
  /**
   * Set when the character advanced out of this asset (#1389): the asset
   * is kept with its abilities, shown as completed. Absent means open.
   */
  completed?: boolean;
}
