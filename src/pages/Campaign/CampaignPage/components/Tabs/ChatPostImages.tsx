import {
  CHAT_IMAGE_RELOAD_SECONDS,
  CHAT_IMAGES_BUCKET,
  getChatImageUrl,
} from "api-calls/chat/chatImages";
import { ConversationMessageImages } from "components/shared/Conversation/ConversationMessageImages";

/**
 * A post's image attachments (spec #9, ticket #28): thumbnails inline in
 * the feed, the full image in a dialog on tap. Only campaign members ever
 * receive URLs, because the chat-images access rules refuse everyone else.
 * The showing itself is the shared message-images component (ticket
 * #991), in its reload mode: bytes fetched with the viewer's own token
 * are re-fetched on the chat reload cadence, so a member whose access is
 * revoked stops seeing them shortly after.
 */
export function ChatPostImages(props: { paths: string[] }) {
  return (
    <ConversationMessageImages
      paths={props.paths}
      loadUrl={getChatImageUrl}
      reloadSeconds={CHAT_IMAGE_RELOAD_SECONDS}
      cacheKey={CHAT_IMAGES_BUCKET}
    />
  );
}
