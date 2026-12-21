export interface Truth {
  selectedTruthOptionIndex?: number;
  selectedSubItemIndex?: number | null;

  customTruth?: {
    description: string;
    questStarter: string;
  };
}

export interface World {
  settingKey: string;
  name: string;
  /** Markdown introduction shown to a linked campaign's players (#368). */
  introduction?: string;
  worldDescription?: Uint8Array;
  newTruths?: Record<string, Truth>;
  ownerIds: string[];
}
