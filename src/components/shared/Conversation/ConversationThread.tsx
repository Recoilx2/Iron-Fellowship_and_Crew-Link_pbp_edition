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
import CloseIcon from "@mui/icons-material/Close";
import DeleteIcon from "@mui/icons-material/DeleteOutline";
import HistoryIcon from "@mui/icons-material/History";
import CopyIcon from "@mui/icons-material/ContentCopy";
import ImageIcon from "@mui/icons-material/Image";
import SendIcon from "@mui/icons-material/Send";
import StopIcon from "@mui/icons-material/Stop";
import {
  withReference,
  type ConversationFailure,
} from "./conversationFailure";
import type { AssistantProposalDocument } from "api-calls/assistant/assistantProposals";
import { ProposalCardSwitch } from "./ProposalCardSwitch";
import {
  ConversationMessageImages,
  type ConversationImageLoader,
} from "./ConversationMessageImages";

/** One message in a conversation thread. Callers may add their own
 * fields (a campaign outline proposal, say) and read them in the
 * render callbacks below. */
export interface ConversationThreadMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  /** A reply stopped partway still keeps the text written so far. */
  stoppedPartway?: boolean;
  /** The images the message carries, as stored paths (#413). */
  imagePaths?: readonly string[];
  /**
   * This reply's own no-tools notice (#977): the words it alone
   * carries, or null when the model that wrote it took tools, so a
   * later change of the chosen model cannot relabel it. Absent means
   * the reply carries no saved notice of its own, and the thread's
   * `assistantReplyNotice` applies instead.
   */
  assistantReplyNotice?: string | null;
}

/**
 * Images on the composer (spec #251, #413): the attachments the next
 * message will carry, the refusal to show when one was not accepted, and
 * how a drop, a pick or a Remove reports itself. A surface that takes no
 * images passes none, and the composer shows no attach button, the thread
 * takes no drop and no thumbnails show. A drop anywhere in the thread —
 * over the messages as much as over the composer — attaches (#991).
 */
export interface ConversationThreadPendingImage {
  key: string;
  /** The filename, shown beside its thumbnail and in Remove's label. */
  name: string;
  /** A local object URL, shown while the upload runs. */
  previewUrl: string;
  /** The stored path, once the upload finished. */
  path: string | null;
  uploading?: boolean;
}

export interface ConversationThreadImages {
  pending: readonly ConversationThreadPendingImage[];
  /** The refusal to show above the composer (wrong type, too large). */
  error?: string | null;
  onAttach: (files: File[]) => void;
  onRemove: (key: string) => void;
  /** Dismisses the refusal once the GM has read it. */
  onDismissError?: () => void;
  /** The attach button's label; defaults to "Attach images". */
  attachLabel?: string;
}

/**
 * The proposal cards a thread renders under its replies (ticket #407):
 * the proposals grouped by the reply that carries them, and the
 * host's Apply and Dismiss. Rendered through the proposal card switch,
 * so every proposal kind a caller saves shows its own card.
 */
export interface ConversationThreadProposalCards {
  proposals: ReadonlyMap<string, readonly AssistantProposalDocument[]>;
  onApply: (proposal: AssistantProposalDocument) => void;
  onDismiss: (proposal: AssistantProposalDocument) => void;
  /** The proposal whose Apply is running, if any. */
  applyingId?: string | null;
  /** Apply refusals by proposal id, shown while the proposal stays pending. */
  problems?: ReadonlyMap<string, string>;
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
    /** Proposal cards under the replies that carry them (#407). */
    proposalCards?: ConversationThreadProposalCards;
    /** Extra controls in the composer row, beside send and stop. */
    composerExtra?: ReactNode;
    /**
     * When true, the message box and Send are disabled (#732, the
     * builder's not-set-up notice); off by default, so other surfaces
     * keep today's enabled composer.
     */
    composerDisabled?: boolean;
    /**
     * A notice rendered at the start of every assistant reply that
     * carries no notice of its own (#410): the words a surface shows
     * when its model takes no tools, so the GM reads why a reply
     * looked nothing up and proposed no changes. A saved reply's own
     * `assistantReplyNotice` (#977) wins over this, null included.
     * Absent means no notice.
     */
    assistantReplyNotice?: string;
    /**
     * The notice for the reply streaming now, when the model serving
     * this send differs from the one answering for saved replies
     * (#1239): an image turn is served by the vision model, whose
     * notice (or none, null) must land on the streaming reply alone
     * and never relabel an old saved reply. Absent means the streaming
     * reply takes `assistantReplyNotice`, as before.
     */
    streamingAssistantReplyNotice?: string | null;
    /** Images on the composer (#413); absent means the surface takes none. */
    images?: ConversationThreadImages;
    /**
     * How a message's images are loaded (#413): present only where messages
     * carry them, so a thread without images renders exactly as before.
     */
    messageImages?: { loadUrl: ConversationImageLoader };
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
    proposalCards,
    composerExtra,
    composerDisabled = false,
    assistantReplyNotice,
    streamingAssistantReplyNotice,
    images,
    messageImages,
  } = props;
  const [historyAnchor, setHistoryAnchor] = useState<HTMLElement | null>(
    null
  );
  const [dragging, setDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView?.({ block: "end" });
  }, [messages.length, streamingText]);

  const selected = conversations.find((entry) => entry.id === selectedId);

  // An upload still running holds every send back (#1231): the Send
  // button is disabled for it and Enter refuses outright, from this
  // one reading, so the two paths cannot drift apart.
  const imageUploading = (images?.pending ?? []).some(
    (image) => image.uploading
  );

  const noticeElement = (notice: string): ReactNode => (
    <Typography
      variant={"caption"}
      display={"block"}
      color={"text.secondary"}
      sx={{ mb: 0.5 }}
    >
      {notice}
    </Typography>
  );

  const replyNotice = assistantReplyNotice
    ? noticeElement(assistantReplyNotice)
    : null;

  // The streaming reply's own notice (#1239): a surface whose send is
  // served by a different model than its saved replies (the vision
  // model for an image turn) passes it apart, so it can never flip
  // the notice on a saved reply while the stream runs. Absent, the
  // streaming reply takes the saved replies' notice, as before.
  const streamingReplyNotice =
    streamingAssistantReplyNotice === undefined
      ? replyNotice
      : streamingAssistantReplyNotice
        ? noticeElement(streamingAssistantReplyNotice)
        : null;

  // A saved reply's own notice (#977) is what it carries: present it
  // wins over the thread's notice, null included, so switching the
  // chosen model never relabels it. Only a reply with no saved notice
  // of its own falls back to the thread's.
  const replyNoticeFor = (message: ConversationThreadMessage): ReactNode => {
    if (message.assistantReplyNotice === undefined) {
      return replyNotice;
    }
    return message.assistantReplyNotice
      ? noticeElement(message.assistantReplyNotice)
      : null;
  };

  const copyReply = (text: string): void => {
    try {
      void navigator.clipboard?.writeText(text)?.catch(() => {});
    } catch {
      // Clipboard access is best-effort: the text stays visible to copy
      // by hand when the browser refuses programmatic access.
    }
  };

  // The whole thread takes a drop (#991): an image dropped anywhere in
  // the conversation — over the messages, not only over the composer
  // strip — attaches to the next message, as the spec's "drop into the
  // conversation" promises. A surface without images takes no drop.
  return (
    <Box
      sx={{
        flexGrow: 1,
        minHeight: 0,
        display: "flex",
        flexDirection: "column",
      }}
      onDragOver={(e) => {
        if (images && e.dataTransfer.types.includes("Files")) {
          e.preventDefault();
          setDragging(true);
        }
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        if (!images) {
          return;
        }
        setDragging(false);
        if (e.dataTransfer.files.length > 0) {
          e.preventDefault();
          images.onAttach(Array.from(e.dataTransfer.files));
        }
      }}
    >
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
                {message.role === "assistant" && replyNoticeFor(message)}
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
              {messageImages && (message.imagePaths ?? []).length > 0 && (
                <ConversationMessageImages
                  paths={message.imagePaths ?? []}
                  loadUrl={messageImages.loadUrl}
                />
              )}
              {proposalCards &&
                (proposalCards.proposals.get(message.id) ?? []).map(
                  (proposal) => (
                    <ProposalCardSwitch
                      key={proposal.id}
                      proposal={proposal}
                      onApply={proposalCards.onApply}
                      onDismiss={proposalCards.onDismiss}
                      applying={proposalCards.applyingId === proposal.id}
                      applyProblem={
                        proposalCards.problems?.get(proposal.id) ?? null
                      }
                    />
                  )
                )}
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
                {streamingReplyNotice}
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
            {failure.ref
              ? withReference(failure.message, failure.ref)
              : failure.message}
          </Alert>
        </Box>
      )}
      <Box sx={{ borderTop: 1, borderColor: "divider", p: 1 }}>
        {images && images.pending.length > 0 && (
          <Stack
            direction={"row"}
            spacing={1}
            sx={{ px: 0.5, pb: 1, overflowX: "auto" }}
            aria-label={"Attached images"}
          >
            {images.pending.map((image) => (
              <Box key={image.key} sx={{ position: "relative", flexShrink: 0 }}>
                <Box
                  component={"img"}
                  src={image.previewUrl}
                  alt={image.name}
                  sx={{
                    width: 72,
                    height: 72,
                    objectFit: "cover",
                    borderRadius: 1,
                    display: "block",
                    opacity: image.uploading ? 0.5 : 1,
                  }}
                />
                <IconButton
                  size={"small"}
                  aria-label={`Remove ${image.name}`}
                  onClick={() => images.onRemove(image.key)}
                  sx={{
                    position: "absolute",
                    top: 0,
                    right: 0,
                    bgcolor: "background.paper",
                  }}
                >
                  <CloseIcon fontSize={"small"} />
                </IconButton>
              </Box>
            ))}
          </Stack>
        )}
        {images && images.error && (
          <Alert
            severity={"error"}
            onClose={images.onDismissError}
            sx={{ mb: 1 }}
          >
            {images.error}
          </Alert>
        )}
        <Stack direction={"row"} spacing={1} alignItems={"flex-end"}>
          {images && (
            <>
              <Tooltip title={images.attachLabel ?? "Attach images"}>
                <IconButton
                  color={"inherit"}
                  aria-label={images.attachLabel ?? "Attach images"}
                  disabled={streamingText !== null}
                  onClick={() => fileInputRef.current?.click()}
                >
                  <ImageIcon />
                </IconButton>
              </Tooltip>
              <input
                ref={fileInputRef}
                type={"file"}
                accept={"image/png,image/jpeg,image/gif,image/webp"}
                multiple
                hidden
                aria-label={images.attachLabel ?? "Attach images"}
                onChange={(e) => {
                  images.onAttach(Array.from(e.target.files ?? []));
                  e.target.value = "";
                }}
              />
            </>
          )}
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
                // Enter sends exactly as the Send button does (#1231):
                // while an image is still uploading, neither sends, so a
                // message never goes without its picture.
                if (!imageUploading) {
                  onSend();
                }
              }
            }}
            onPaste={(event) => {
              if (!images) {
                return;
              }
              const pasted = Array.from(event.clipboardData?.files ?? []).filter(
                (file) => file.type.startsWith("image/")
              );
              if (pasted.length > 0) {
                event.preventDefault();
                images.onAttach(pasted);
              }
            }}
            sx={
              dragging
                ? { "& .MuiOutlinedInput-root": { borderColor: "primary.main" } }
                : undefined
            }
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
              disabled={
                composerDisabled ||
                (input.trim().length === 0 &&
                  !(images?.pending ?? []).some((image) => image.path)) ||
                imageUploading
              }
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
    </Box>
  );
}
