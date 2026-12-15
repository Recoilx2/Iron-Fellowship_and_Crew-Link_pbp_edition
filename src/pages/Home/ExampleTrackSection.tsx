import { ProgressTrack } from "components/features/ProgressTrack";
import { useState } from "react";
import {
  Difficulty,
  ProgressTrack as IProgressTrack,
  TrackStatus,
  TrackTypes,
} from "types/Track.type";
import { TryItOut } from "./TryItOut";

/** The home page has no play context, so the example is the classic one. */
const trackDetails: Omit<IProgressTrack, "value"> = {
  label: "Protect Kingsmark",
  description:
    "Serve Jarl Redflame to keep Kingsmark stable and safe from the forces that seek to overthrow him",
  difficulty: Difficulty.Formidable,
  type: TrackTypes.Vow,
  status: TrackStatus.Active,
  createdDate: new Date(),
};

export function ExampleTrackSection() {

  const [trackValue, setTrackValue] = useState(28);

  return (
    <TryItOut>
      <ProgressTrack
        max={40}
        value={trackValue}
        label={trackDetails.label}
        description={trackDetails.description}
        difficulty={trackDetails.difficulty}
        trackType={TrackTypes.Vow}
        onValueChange={(value) => {
          setTrackValue(value);
        }}
      />
    </TryItOut>
  );
}
