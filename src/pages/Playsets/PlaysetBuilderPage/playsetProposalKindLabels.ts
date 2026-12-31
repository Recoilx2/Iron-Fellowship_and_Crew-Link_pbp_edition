import type { PlaysetProposalKind } from "../../../../supabase/functions/shared/playsetProposals";

/** The readable name of each playset proposal kind (#379, #393). */
export const PLAYSET_PROPOSAL_KIND_LABELS: Record<
  PlaysetProposalKind,
  string
> = {
  npc: "NPC",
  location: "Location",
  lore: "Lore",
  "random-table": "Random table",
  "plot-step": "Plot step",
  scene: "Scene",
  introduction: "Introduction",
};
