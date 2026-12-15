import { ChatNotice } from "../chat/Chat";

/**
 * That Smith is AI, at the first interaction and on (legal-1.0 U6, the AI Act's Article 50):
 * answers may be wrong, and that what you ask with the app's files may be sent to an AI service;
 * which one and where under "Which AI?". With no model configured Smith answers by rule, and says
 * nothing leaves Studio.
 */
export function AiNotice({
  to,
  eu,
  privacy,
  onOpenChange,
}: {
  to: string[];
  eu: boolean;
  privacy?: string | undefined;
  onOpenChange?: ((open: boolean) => void) | undefined;
}) {
  if (!to.length)
    return (
      <p data-part="ai-notice" className="rounded-md bg-subtle px-3 py-2 text-xs text-muted">
        No AI model is in use here: Smith answers by rule, and nothing you type leaves Studio.
      </p>
    );
  // The shared chat's notice (chat/Chat.tsx): the first sentence, the whole of it under "?".
  return (
    <ChatNotice
      text={`AI assistant — answers may be wrong. What you ask, with the app's files and this conversation, may be sent to an AI service${eu ? " and processed in the EU" : ""}. Do not include prohibited sensitive information.`}
      label="Which AI?"
      close="Close"
      {...(onOpenChange ? { onOpenChange } : {})}
    >
      <p>{`Sent to ${to.join(" or ")}.`}</p>
      <p>What is sent: your question, this conversation, and the app's files the answer needs.</p>
      {privacy && (
        <p>
          <a href={privacy} target="_blank" rel="noreferrer" className="text-accent underline">
            Privacy
          </a>
        </p>
      )}
    </ChatNotice>
  );
}
