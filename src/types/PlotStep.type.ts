/**
 * One step of a world's plot (ticket #370): an ordered GM-only beat
 * of the story. `details` is the GM-only text behind the step's
 * summary; the whole step is invisible to players (decision #394).
 */
export interface PlotStep {
  title: string;
  summary: string;
  details: string;
  sortOrder: number;
  done: boolean;
  updatedDate: Date;
  createdDate: Date;
}
