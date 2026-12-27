import { Alert, Typography } from "@mui/material";
import { SectionHeading } from "components/shared/SectionHeading";
import { WorldNameSection } from "pages/World/WorldSheetPage/components/WorldNameSection";
import { useStore } from "stores/store";
import { RtcRichTextEditor } from "components/shared/RichTextEditor/RtcRichTextEditor";
import { DebouncedOracleInput } from "components/shared/DebouncedOracleInput";
import { MarkdownRenderer } from "components/shared/MarkdownRenderer";
import { WorldTruths } from "./WorldTruths";
import { getWorldDescriptionDocumentName } from "config/hocuspocus.config";

export interface WorldSheetProps {
  canEdit: boolean;
  hideCampaignHints?: boolean;
}

export function WorldSheet(props: WorldSheetProps) {
  const { canEdit, hideCampaignHints } = props;

  const world = useStore((store) => store.worlds.currentWorld.currentWorld);
  const worldId = useStore((store) => store.worlds.currentWorld.currentWorldId);
  const updateCurrentWorld = useStore(
    (store) => store.worlds.currentWorld.updateCurrentWorld
  );

  if (!world || !worldId) return null;

  const introduction = world.introduction ?? "";

  return (
    <>
      {canEdit ? (
        <WorldNameSection />
      ) : (
        <Typography
          variant={"h5"}
          component={"h2"}
          sx={(theme) => ({ py: 2, fontFamily: theme.fontFamilyTitle })}
        >
          {world.name}
        </Typography>
      )}
      {(canEdit || introduction.trim().length > 0) && (
        <>
          <SectionHeading
            breakContainer
            label={"Introduction"}
            sx={{ mt: canEdit ? 4 : 0, mb: 2 }}
          />
          {canEdit ? (
            <DebouncedOracleInput
              label={"Introduction"}
              oracleTableId={undefined}
              initialValue={introduction}
              updateValue={(value) =>
                // A blank introduction saves empty (#685): players see
                // no introduction either way, but the stored text should
                // not be the spaces that were typed.
                updateCurrentWorld({
                  introduction: value.trim().length > 0 ? value : "",
                }).catch(() => {})
              }
              multiline
              minRows={4}
            />
          ) : (
            <MarkdownRenderer markdown={introduction} />
          )}
        </>
      )}
      {(canEdit || world.worldDescription) && (
        <>
          <SectionHeading
            breakContainer
            label={"World Description"}
            sx={{ mt: canEdit ? 4 : 0, mb: 2 }}
          />
          {canEdit && !hideCampaignHints && (
            <Alert severity={"info"} sx={{ mb: 2 }}>
              If you add this world to your campaign, this information will be
              shared with your players.
            </Alert>
          )}
          <RtcRichTextEditor
            id={worldId}
            documentName={getWorldDescriptionDocumentName(worldId)}
            editable={canEdit}
            initialValue={world.worldDescription}
            serverPersisted
          />
        </>
      )}
      <WorldTruths canEdit={canEdit} hideCampaignHints={hideCampaignHints} />
    </>
  );
}
