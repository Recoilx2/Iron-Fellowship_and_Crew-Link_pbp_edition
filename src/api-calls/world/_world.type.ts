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
  /**
   * Whether the world shows its setting truths (#812): on by
   * default, and copied from the adventure a started world came
   * from. Absent on a document read before the switch existed,
   * which reads as on.
   */
  showTruths?: boolean;
  ownerIds: string[];
}
