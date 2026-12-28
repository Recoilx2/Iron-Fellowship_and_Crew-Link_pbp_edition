import { Control, Controller } from "react-hook-form";
import { MoveFormDraft } from "./MoveFormTypes";
import { MoveType } from "api-calls/homebrew/moves/moves/_homebrewMove.type";
import { Box, Grid, Typography } from "@mui/material";
import { MoveTypeCard } from "./MoveTypeCard";

const moveTypes: MoveType[] = [
  MoveType.NoRoll,
  MoveType.ActionRoll,
  MoveType.ProgressRoll,
  MoveType.SpecialTrack,
];

export interface MoveTypeInputProps {
  control: Control<MoveFormDraft>;
}

export function MoveTypeInput(props: MoveTypeInputProps) {
  const { control } = props;

  return (
    <Box>
      <Typography variant={"overline"}>Move type</Typography>
      <Controller
        control={control}
        name={"type"}
        defaultValue={MoveType.NoRoll}
        render={({ field: { onChange, value } }) => (
          <Grid container spacing={1}>
            {moveTypes.map((moveType) => (
              <MoveTypeCard
                key={moveType}
                moveType={moveType}
                selected={value === moveType}
                onClick={() => onChange(moveType)}
              />
            ))}
          </Grid>
        )}
      />
    </Box>
  );
}
