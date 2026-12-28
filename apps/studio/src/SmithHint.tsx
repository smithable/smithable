import { ChatHint, useFirstHint } from "./chat/Chat";
import { SMITH_HINT, smithHintKey } from "./smith-hint";

/**
 * The hint beside the folded Smith. `opened` is true once the person has opened Smith on purpose
 * while the hint could show: that is the one thing that spends it, so an opening Studio does
 * itself (the guide, the welcome's Continue, a voice choice) never does. Keyed by the project, so
 * one page's second project has its own.
 */
export function SmithHint({
  project,
  eligible,
  opened,
  onOpen,
}: {
  project: string;
  eligible: boolean;
  opened: boolean;
  onOpen: () => void;
}) {
  const first = useFirstHint(smithHintKey(project), opened);
  return eligible && first ? <ChatHint text={SMITH_HINT} onOpen={onOpen} /> : null;
}
