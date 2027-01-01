import { Control, useWatch } from "react-hook-form";
import { MoveFormDraft } from "./MoveFormTypes";
import { MoveType } from "api-calls/homebrew/moves/moves/_homebrewMove.type";
import { PropsWithChildren } from "react";

export interface MoveTypeFieldWrapperProps {
  control: Control<MoveFormDraft>;
  moveType: MoveType;
}

export function MoveTypeFieldWrapper(
  props: PropsWithChildren<MoveTypeFieldWrapperProps>,
) {
  const { control, moveType, children } = props;

  const type = useWatch<MoveFormDraft>({
    name: "type",
    control,
  });

  if (type === moveType) {
    return <>{children}</>;
  }
  return <></>;
}
