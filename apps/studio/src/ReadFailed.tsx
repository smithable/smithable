import { StudioRequestError } from "./api";
import { Button } from "./ui";

/** What a read brought, or that it failed, with why when Studio's server said it. */
export type Read<T> = { got: T } | { failed: string };

/** Why a read failed, in the server's words; "" when it gave none (the browser's are no help). */
export const whyFailed = (error: unknown): string =>
  error instanceof StudioRequestError ? error.message : "";

export const settled = <T,>(asked: Promise<T>): Promise<Read<T>> =>
  asked.then(
    (got) => ({ got }),
    (error) => ({ failed: whyFailed(error) }),
  );

/** A read that failed is said, never shown as an empty answer or as waiting without end. */
export function ReadFailed({ what, why, again }: { what: string; why: string; again: () => void }) {
  return (
    <div role="alert" className="space-y-2 text-sm">
      <p>
        {what} could not be read. {why}
      </p>
      <Button onClick={again}>Try again</Button>
    </div>
  );
}

/** Before the project's first read is in. */
export function Opening({ unread, again }: { unread?: string; again: () => void }) {
  if (unread === undefined) return <p className="p-6 text-sm text-quiet">Opening the project…</p>;
  return (
    <div className="p-6">
      <ReadFailed what="The project" why={unread} again={again} />
    </div>
  );
}
