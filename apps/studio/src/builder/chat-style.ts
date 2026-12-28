// The chat's bubbles and chips, Smith's and the person's (Ask, and the history's flows). The
// bubbles are the shared chat's (chat/Chat.tsx), as in the website's and the apps' chats.
import { MINE as CHAT_MINE, THEIRS } from "../chat/Chat";

/** A chip under a line of Smith's, and the one that goes on. */
export const CHIP =
  "smith-chip rounded-full border border-line px-2.5 py-0.5 text-xs text-muted hover:border-accent hover:text-accent";
export const CHIP_MAIN =
  "smith-chip rounded-full border border-accent px-2.5 py-0.5 text-xs text-accent hover:bg-accent-soft";

/** A message's bubble: the person's on the right, Smith's on the left; Smith's rise as they come. */
export const MINE = CHAT_MINE;
export const SMITHS = `smith-line ${THEIRS}`;
