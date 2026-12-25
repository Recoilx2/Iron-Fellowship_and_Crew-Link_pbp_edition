import { Box, Stack, TextField, Typography } from "@mui/material";
import { useState } from "react";
import { MarkdownRenderer } from "components/shared/MarkdownRenderer";
import { MarkdownEditor } from "components/shared/RichTextEditor/MarkdownEditor";
import type {
  PlaysetContentFilter,
  PlaysetTableRow,
} from "api-calls/playsets/_getRef";
import { PlaysetLocations } from "./PlaysetLocations";
import { PlaysetNPCs } from "./PlaysetNPCs";
import { PlaysetLore } from "./PlaysetLore";
import { PlaysetRandomTables } from "./PlaysetRandomTables";
import { PlaysetPlotSteps } from "./PlaysetPlotSteps";
import { PlaysetContentFilters } from "./PlaysetContentFilters";

export interface PlaysetContentProps {
  playset: PlaysetTableRow;
  isCreator: boolean;
  onUpdate: (fields: {
    name?: string;
    description?: string;
    introduction?: string;
    contentFilter?: PlaysetContentFilter;
  }) => void;
}

/**
 * The playset page's content area (#362): the description and the
 * introduction (Markdown) every signed-in user reads. Only the
 * creator edits them -- the description as a field saving on blur,
 * the introduction through the Markdown editor saving on blur (the
 * name is edited in the header). Below the introduction, the creator
 * alone sees the Locations section (#363), the NPCs section (#364)
 * the Lore section (#365), the Random tables section (#366), the
 * Plot steps section (#367) and the Content filters section (#375).
 * Later tickets add one section each below the introduction.
 */
export function PlaysetContent(props: PlaysetContentProps) {
  const { playset, isCreator, onUpdate } = props;
  const [introduction, setIntroduction] = useState(playset.introduction);

  return (
    <Stack spacing={3}>
      {isCreator ? (
        <>
          <TextField
            label={"Description"}
            defaultValue={playset.description}
            size={"small"}
            fullWidth
            multiline
            minRows={2}
            onBlur={(e) => {
              if (e.currentTarget.value !== playset.description) {
                onUpdate({ description: e.currentTarget.value });
              }
            }}
          />
        </>
      ) : (
        <Box>
          <Typography variant={"h6"} component={"h2"}>
            Description
          </Typography>
          {playset.description ? (
            <Typography variant={"body2"} whiteSpace={"pre-wrap"}>
              {playset.description}
            </Typography>
          ) : (
            <Typography variant={"body2"} color={"text.secondary"}>
              No description yet.
            </Typography>
          )}
        </Box>
      )}
      <Box>
        <Typography variant={"h6"} component={"h2"}>
          Introduction
        </Typography>
        {isCreator ? (
          <MarkdownEditor
            label={"Introduction"}
            content={introduction}
            onChange={(value) => setIntroduction(value)}
            onBlur={() => {
              if (introduction !== playset.introduction) {
                onUpdate({ introduction });
              }
            }}
          />
        ) : playset.introduction ? (
          <MarkdownRenderer markdown={playset.introduction} />
        ) : (
          <Typography variant={"body2"} color={"text.secondary"}>
            No introduction yet.
          </Typography>
        )}
      </Box>
      {isCreator && <PlaysetLocations playsetId={playset.id} />}
      {isCreator && <PlaysetNPCs playsetId={playset.id} />}
      {isCreator && <PlaysetLore playsetId={playset.id} />}
      {isCreator && <PlaysetRandomTables playsetId={playset.id} />}
      {isCreator && <PlaysetPlotSteps playsetId={playset.id} />}
      {isCreator && (
        <PlaysetContentFilters
          contentFilter={playset.content_filter}
          onSave={(contentFilter) => onUpdate({ contentFilter })}
        />
      )}
    </Stack>
  );
}
