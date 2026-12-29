import { Box, Button, LinearProgress, Alert, Typography } from "@mui/material";
import type { AssistantModelOption } from "api-calls/assistant/gmAssistantClient";
import { ConversationThread } from "./ConversationThread";
import { withReference } from "./assistantFailure";

/**
 * A failure as the panel shows it: fixed client text plus the server's
 * reference. `ref` is null when nothing was logged for the failure yet
 * (the network failed before any reference existed).
 */
export interface ModelsFailure {
  code: string;
  message: string;
  ref: string | null;
}

/**
 * The GM assistant panel's Chat tab (spec #10, ticket #130): the
 * not-set-up message, the generic failure with its Retry button, the
 * loading bar, or the conversation thread. Split out of
 * `GMAssistantPanel.tsx` (ticket #151).
 */
export function ChatTab(props: {
  campaignId: string;
  models: AssistantModelOption[] | null;
  failure: ModelsFailure | null;
  currentModel: string;
  /** The model the GM picked for images (#414), or null when none is picked. */
  visionModel: string | null;
  endpointHost: string | null;
  onTokenEstimate: (tokens: number) => void;
  onRetry: () => void;
}) {
  const { campaignId, models, failure, currentModel, visionModel, endpointHost, onTokenEstimate, onRetry } = props;
  if (failure?.code === "NOT_SET_UP") {
    return (
      <Box sx={{ p: 2 }}>
        <Typography variant={"body2"}>
          The assistant isn&apos;t set up on this server. Ask whoever runs
          it.
        </Typography>
      </Box>
    );
  }
  if (failure) {
    return (
      <Box sx={{ p: 2 }}>
        <Alert
          severity={"error"}
          action={
            <Button size={"small"} onClick={onRetry}>
              Retry
            </Button>
          }
        >
          {failure.ref
            ? withReference(failure.message, failure.ref)
            : failure.message}
        </Alert>
      </Box>
    );
  }
  if (models === null) {
    return (
      <Box sx={{ p: 2 }}>
        <LinearProgress aria-label={"Loading models"} />
      </Box>
    );
  }
  // A model the server config explicitly marks as taking no tools
  // (#410) gets the v1 fallback: no tools offered, and the thread shows
  // its notice. A list that never says (an older server) keeps tools.
  // Both models' marks travel (#994): an image turn is served by the
  // vision model, not the chat model, so the streaming reply's notice
  // must follow whichever of them serves it — as a saved reply's own
  // mark (#977) already does.
  const chatModelTakesTools =
    models.find((model) => model.id === currentModel)?.supportsTools !== false;
  const visionModelTakesTools = visionModel
    ? models.find((model) => model.id === visionModel)?.supportsTools !== false
    : undefined;
  return (
    <ConversationThread
      campaignId={campaignId}
      currentModel={currentModel}
      endpointHost={endpointHost}
      onTokenEstimate={onTokenEstimate}
      chatModelTakesTools={chatModelTakesTools}
      visionModelTakesTools={visionModelTakesTools}
    />
  );
}
