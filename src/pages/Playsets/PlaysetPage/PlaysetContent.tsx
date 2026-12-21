import { Box, Stack, TextField, Typography } from "@mui/material";
import { useState } from "react";
import { MarkdownRenderer } from "components/shared/MarkdownRenderer";
import { MarkdownEditor } from "components/shared/RichTextEditor/MarkdownEditor";
import type { PlaysetTableRow } from "api-calls/playsets/_getRef";

export interface PlaysetContentProps {
  playset: PlaysetTableRow;
  isCreator: boolean;
  onUpdate: (fields: {
    name?: string;
    description?: string;
    introduction?: string;
  }) => void;
}

/**
 * The playset page's content area (#362): the description and the
 * introduction (Markdown) every signed-in user reads. Only the
 * creator edits them -- the name and description as fields saving on
 * blur, the introduction through the Markdown editor saving on blur.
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
            label={"Playset name"}
            defaultValue={playset.name}
            size={"small"}
            fullWidth
            onBlur={(e) => {
              const name = e.currentTarget.value.trim();
              if (name && name !== playset.name) {
                onUpdate({ name });
              }
            }}
          />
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
    </Stack>
  );
}
