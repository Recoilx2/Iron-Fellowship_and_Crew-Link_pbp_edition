import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  Alert,
  Box,
  IconButton,
  Menu,
  MenuItem,
  Stack,
  TextField,
  Tooltip,
  Typography,
} from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import DeleteIcon from "@mui/icons-material/DeleteOutline";
import HistoryIcon from "@mui/icons-material/History";
import CopyIcon from "@mui/icons-material/ContentCopy";
import SendIcon from "@mui/icons-material/Send";
import StopIcon from "@mui/icons-material/Stop";
import type { ConversationFailure } from "./conversationFailure";

/** One message in a conversation thread. Callers may add their own
 * fields (a campaign outline proposal, say) and read them in the
 * render callbacks below. */
export interface ConversationThreadMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  /** A reply stopped partway still keeps the text written so far. */
  stoppedPartway?: boolean;
}

/** One entry in the history menu: a conversation the caller can open. */
export interface ConversationThreadOption {
  id: string;
  title: string;
}

/**
 * A conversation thread outside any campaign (ticket #313, split out
 * of the GM assistant's Chat tab): the header with its history menu,
 * the message list with Copy on each reply, the reply streaming in,
 * the failure alert, and the composer with Send and Stop. Where a
 * conversation comes from, how a reply streams, and what extra actions
 * or previews a surface adds are the caller's: it passes the open
 * conversation and the stream state (see `useConversationStream`), and
 * may render extra assistant actions and extra content under a message.
 */
export function ConversationThread<Message extends ConversationThreadMessage>(
  props: {
    conversations: ConversationThreadOption[];
    selectedId: string | null;
    onSelectConversation: (id: string) => void;
    onNewConversation: () => void;
    onDeleteConversation: () => void;
    messages: Message[];
    input: string;
    onInputChange: (value: string) => void;
    streamingText: string | null;
    failure: ConversationFailure | null;
    onDismissFailure: () => void;
    onSend: () => void;
    onStop: () => void;
    /** Aria label of the send button. */
    sendLabel?: string;
    inputPlaceholder?: string;
    /** Small print under the composer (which model, where requests go). */
    caption?: ReactNode;
    noConversationMessage?: string;
    emptyConversationMessage?: string;
    /**
     * Shown in the history menu when there are no earlier conversations
     * to list (#773, the builder). Without it the menu is simply empty,
     * as before.
     */
    emptyHistoryText?: string;
    /** Extra buttons beside Copy on an assistant reply. */
    renderAssistantActions?: (message: Message) => ReactNode;
    /** Extra content under a message (a preview, say). */
    renderMessageExtra?: (message: Message) => ReactNode;
    /** Extra controls in the composer row, beside send and stop. */
    composerExtra?: ReactNode;
    /**
     * When true, the message box and Send are disabled (#732, the
     * builder's not-set-up notice); off by default, so other surfaces
     * keep today's enabled composer.
     */
    composerDisabled?: boolean;
  }
) {
  const {
    conversations,
    selectedId,
    onSelectConversation,
    onNewConversation,
    onDeleteConversation,
    messages,
    input,
    onInputChange,
    streamingText,
    failure,
    onDismissFailure,
    onSend,
    onStop,
    sendLabel = "Send message",
    inputPlaceholder = "Message…",
    caption,
    noConversationMessage = "Start a new conversation.",
    emptyConversationMessage = "Ask a question to get started.",
    emptyHistoryText,
    renderAssistantActions,
    renderMessageExtra,
    composerExtra,
    composerDisabled = false,
  } = props;
  const [historyAnchor, setHistoryAnchor] = useState<HTMLElement | null>(
    null
  );
  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView?.({ block: "end" });
  }, [messages.length, streamingText]);

  const selected = conversations.find((entry) => entry.id === selectedId);

  const copyReply = (text: string): void => {
    try {
      void navigator.clipboard?.writeText(text)?.catch(() => {});
    } catch {
      // Clipboard access is best-effort: the text stays visible to copy
      // by hand when the browser refuses programmatic access.
    }
  };

  return (
    <>
      <Stack
        direction={"row"}
        alignItems={"center"}
        spacing={0.5}
        sx={{ px: 1, py: 0.5, borderBottom: 1, borderColor: "divider" }}
      >
        <Tooltip title={"Conversations"}>
          <IconButton
            size={"small"}
            aria-label={"Conversations"}
            onClick={(event) => setHistoryAnchor(event.currentTarget)}
          >
            <HistoryIcon fontSize={"small"} />
          </IconButton>
        </Tooltip>
        <Typography noWrap sx={{ flexGrow: 1, fontSize: 14 }}>
          {selected?.title ?? "New conversation"}
        </Typography>
        <Tooltip title={"New conversation"}>
          <IconButton
            size={"small"}
            aria-label={"New conversation"}
            onClick={onNewConversation}
          >
            <AddIcon fontSize={"small"} />
          </IconButton>
        </Tooltip>
        <Tooltip title={"Delete conversation"}>
          <IconButton
            size={"small"}
            aria-label={"Delete conversation"}
            disabled={!selectedId}
            onClick={onDeleteConversation}
          >
            <DeleteIcon fontSize={"small"} />
          </IconButton>
        </Tooltip>
        <Menu
          disablePortal
          open={historyAnchor !== null}
          anchorEl={historyAnchor}
          onClose={() => setHistoryAnchor(null)}
        >
          {conversations.length === 0 && emptyHistoryText !== undefined && (
            <MenuItem disabled>{emptyHistoryText}</MenuItem>
          )}
          {conversations.map((entry) => (
            <MenuItem
              key={entry.id}
              selected={entry.id === selectedId}
              onClick={() => {
                onSelectConversation(entry.id);
                onDismissFailure();
                setHistoryAnchor(null);
              }}
            >
              {entry.title}
            </MenuItem>
          ))}
        </Menu>
      </Stack>
      <Box sx={{ flexGrow: 1, overflowY: "auto", p: 1.5, minHeight: 0 }}>
        {selectedId === null && (
          <Typography variant={"body2"} color={"text.secondary"}>
            {noConversationMessage}
          </Typography>
        )}
        {selectedId !== null && messages.length === 0 && (
          <Typography variant={"body2"} color={"text.secondary"}>
            {emptyConversationMessage}
          </Typography>
        )}
        <Stack spacing={1.5}>
          {messages.map((message) => (
            <Box
              key={message.id}
              sx={{
                alignSelf: message.role === "user" ? "flex-end" : "stretch",
                maxWidth: message.role === "user" ? "85%" : "100%",
              }}
            >
              <Box
                sx={{
                  px: 1.5,
                  py: 1,
                  borderRadius: 2,
                  bgcolor:
                    message.role === "user" ? "primary.main" : "action.hover",
                  color:
                    message.role === "user"
                      ? "primary.contrastText"
                      : "text.primary",
                  whiteSpace: "pre-wrap",
                  fontSize: 14,
                }}
              >
                {message.content}
                {message.stoppedPartway && (
                  <Typography
                    variant={"caption"}
                    display={"block"}
                    color={
                      message.role === "user"
                        ? "primary.contrastText"
                        : "text.secondary"
                    }
                  >
                    (stopped)
                  </Typography>
                )}
              </Box>
              {message.role === "assistant" && message.content && (
                <Stack direction={"row"} spacing={0.5} sx={{ mt: 0.5 }}>
                  <Tooltip title={"Copy"}>
                    <IconButton
                      size={"small"}
                      aria-label={"Copy reply"}
                      onClick={() => copyReply(message.content)}
                    >
                      <CopyIcon fontSize={"inherit"} />
                    </IconButton>
                  </Tooltip>
                  {renderAssistantActions?.(message)}
                </Stack>
              )}
              {renderMessageExtra?.(message)}
            </Box>
          ))}
          {streamingText !== null && (
            <Box sx={{ alignSelf: "stretch", maxWidth: "100%" }}>
              <Box
                sx={{
                  px: 1.5,
                  py: 1,
                  borderRadius: 2,
                  bgcolor: "action.hover",
                  whiteSpace: "pre-wrap",
                  fontSize: 14,
                }}
              >
                {streamingText}
                <Box component={"span"} sx={{ opacity: 0.6 }}>
                  {" "}
                  ▍
                </Box>
              </Box>
            </Box>
          )}
        </Stack>
        <div ref={endRef} />
      </Box>
      {failure && (
        <Box sx={{ px: 1, pb: 1 }}>
          <Alert severity={"error"} onClose={onDismissFailure}>
            {failure.message}
            {failure.ref ? ` (ref: ${failure.ref})` : ""}
          </Alert>
        </Box>
      )}
      <Box sx={{ borderTop: 1, borderColor: "divider", p: 1 }}>
        <Stack direction={"row"} spacing={1} alignItems={"flex-end"}>
          <TextField
            multiline
            maxRows={6}
            fullWidth
            size={"small"}
            disabled={composerDisabled}
            placeholder={inputPlaceholder}
            value={input}
            onChange={(event) => onInputChange(event.target.value)}
            onKeyDown={(event) => {
              if (
                event.key === "Enter" &&
                !event.shiftKey &&
                !composerDisabled
              ) {
                event.preventDefault();
                onSend();
              }
            }}
          />
          {composerExtra}
          {streamingText !== null ? (
            <IconButton color={"error"} onClick={onStop} aria-label={"Stop reply"}>
              <StopIcon />
            </IconButton>
          ) : (
            <IconButton
              color={"primary"}
              onClick={onSend}
              disabled={composerDisabled || input.trim().length === 0}
              aria-label={sendLabel}
            >
              <SendIcon />
            </IconButton>
          )}
        </Stack>
        {caption && (
          <Typography variant={"caption"} color={"text.secondary"}>
            {caption}
          </Typography>
        )}
      </Box>
    </>
  );
}
