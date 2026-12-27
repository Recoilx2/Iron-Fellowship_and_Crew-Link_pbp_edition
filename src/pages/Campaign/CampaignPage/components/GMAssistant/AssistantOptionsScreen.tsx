import {
  Box,
  FormControl,
  FormControlLabel,
  FormLabel,
  Radio,
  RadioGroup,
  Stack,
  Typography,
} from "@mui/material";
import { ConversationModelPicker } from "components/shared/Conversation/ConversationModelPicker";
import type { AssistantModelOption } from "api-calls/assistant/gmAssistantClient";
import type {
  AssistantApprovalMode,
  AssistantSettingsDocument,
} from "api-calls/assistant/_assistant.type";

/**
 * The assistant options screen (#411, part of spec #251): one per campaign,
 * opened from the assistant panel's Options tab and GM-only like the panel
 * itself. It holds the approval mode (explicit, the default, or
 * auto-apply), the chat model — the same setting the panel header's v1
 * picker saves — and the vision model for image input, each picked from
 * the server's allowed list; the vision list shows only the models the
 * server marks as image-capable (#382). Every change saves at once to the
 * GM's own per-campaign settings row; the caller owns the saving and the
 * settings state.
 */
export function AssistantOptionsScreen(props: {
  models: AssistantModelOption[] | null;
  settings: AssistantSettingsDocument | null;
  /** The chat model in force: the saved pick, else the first model. */
  chatModel: string;
  onChanged: (patch: {
    model?: string | null;
    approvalMode?: AssistantApprovalMode;
    visionModel?: string | null;
  }) => void;
}) {
  const { models, settings, chatModel, onChanged } = props;
  const approvalMode: AssistantApprovalMode =
    settings?.approvalMode ?? "explicit";
  const visionModel = settings?.visionModel ?? "";
  const visionModels = (models ?? []).filter((model) => model.supportsImages);
  return (
    <Box sx={{ p: 2, overflowY: "auto" }}>
      <Stack spacing={2}>
        <Typography fontWeight={700}>Assistant options</Typography>
        <FormControl>
          <FormLabel id="assistant-approval-mode-label">
            Approval mode
          </FormLabel>
          <RadioGroup
            aria-labelledby="assistant-approval-mode-label"
            value={approvalMode}
            onChange={(event) =>
              onChanged({
                approvalMode: event.target.value as AssistantApprovalMode,
              })
            }
          >
            <FormControlLabel
              value="explicit"
              control={<Radio />}
              label="Explicit approval"
            />
            <FormControlLabel
              value="auto-apply"
              control={<Radio />}
              label="Auto-apply"
            />
          </RadioGroup>
        </FormControl>
        {models !== null && models.length > 0 && (
          <>
            <Stack spacing={1}>
              <Typography variant="body2">Chat model</Typography>
              <ConversationModelPicker
                models={models}
                value={chatModel}
                onChange={(id) => onChanged({ model: id })}
                label="Chat model"
              />
            </Stack>
            <Stack spacing={1}>
              <Typography variant="body2">Vision model</Typography>
              <ConversationModelPicker
                models={visionModels}
                value={visionModel}
                onChange={(id) =>
                  onChanged({ visionModel: id === "" ? null : id })
                }
                label="Vision model"
                noneLabel="No vision model"
              />
            </Stack>
          </>
        )}
      </Stack>
    </Box>
  );
}
