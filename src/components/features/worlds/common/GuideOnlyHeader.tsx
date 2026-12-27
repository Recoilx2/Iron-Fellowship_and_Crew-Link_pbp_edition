import { Alert } from "@mui/material";
import {
  SectionHeading,
  SectionHeadingProps,
} from "components/shared/SectionHeading";

type GuideOnlyHeaderProps = Omit<SectionHeadingProps, "label">;

export function GuideOnlyHeader(props: GuideOnlyHeaderProps) {
  return (
    <>
      <SectionHeading label={"GM only"} {...props} />
      <Alert severity="info" sx={{ mt: 2 }}>
        In campaigns with a GM, this information will only be visible to the
        GM. In solo or co-op campaigns, all players will be able to see this
        information.
      </Alert>
    </>
  );
}
