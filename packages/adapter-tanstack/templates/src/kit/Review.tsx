// Smithable app kit: the review page (docs/design/file-review.md). The pictures and files people
// sent to reviewed fields, newest first, each with its record, who sent it and when, Approve, and
// Reject with a reason the sender sees; then what was decided in the last thirty days.

import { useRef, useState } from "react";
import { Button } from "#/components/ui/button";
import { Card } from "#/components/ui/card";
import { focusAfter, focusIfLost, useAfterDraw } from "./focus";
import { formatValue } from "./format";
import type { AppUi, FieldUi } from "./model";
import { refusalText } from "./refusal";
import { w } from "./words";

export interface ReviewItem {
  id: number;
  label: string;
  title: string;
  href?: string;
  fieldLabel: string;
  kind: "picture" | "file";
  sender: string;
  sentAt: string | Date;
  state: string;
  reason: string | null;
}

/** When a file was sent, in the app's own time zone (the same on the server and in the browser). */
const SENT = { kind: "datetime" } as FieldUi;

export function Review({
  app,
  waiting,
  decided,
  fileUrl,
  onDecide,
}: {
  app: AppUi;
  waiting: ReviewItem[];
  decided: ReviewItem[];
  /** Where a reviewer opens the waiting file itself. */
  fileUrl: (id: number) => string;
  onDecide: (id: number, approve: boolean, reason?: string) => Promise<unknown>;
}) {
  const root = useRef<HTMLDivElement>(null);
  return (
    <div ref={root} data-kit="review" className="space-y-8">
      {waiting.length === 0 ? (
        <p data-part="review-title" className="text-muted-foreground">
          {w.reviewEmpty}
        </p>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {waiting.map((item, index) => (
            <li key={item.id}>
              <Waiting
                app={app}
                item={item}
                fileUrl={fileUrl}
                onDecide={async (...args) => {
                  await onDecide(...args);
                  focusAfter(() => {
                    const targets = root.current?.querySelectorAll<HTMLElement>(
                      "[data-part=review-title]",
                    );
                    return targets?.[Math.min(index, targets.length - 1)];
                  });
                }}
              />
            </li>
          ))}
        </ul>
      )}
      {decided.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-lg">{w.reviewDecided}</h2>
          <ul className="divide-y divide-divider rounded-md border text-sm">
            {decided.map((item) => (
              <li key={item.id} data-part="decided" className="flex flex-wrap gap-x-3 px-4 py-2">
                <span className="font-medium">
                  {item.state === "approved" ? w.approved : w.rejected}
                </span>
                <span>
                  {item.label}: {item.title} · {item.fieldLabel}
                </span>
                {item.reason && <span className="text-muted-foreground">{item.reason}</span>}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function Waiting({
  app,
  item,
  fileUrl,
  onDecide,
}: {
  app: AppUi;
  item: ReviewItem;
  fileUrl: (id: number) => string;
  onDecide: (id: number, approve: boolean, reason?: string) => Promise<unknown>;
}) {
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string>();
  // The first Reject and its question replace each other, and the focus goes along.
  const reasonField = useRef<HTMLTextAreaElement>(null);
  const rejectButton = useRef<HTMLButtonElement>(null);
  const failed = useRef<HTMLParagraphElement>(null);
  const afterDraw = useAfterDraw();
  const ask = (on: boolean) => {
    setRejecting(on);
    afterDraw(() => (on ? reasonField : rejectButton).current?.focus());
  };
  const decide = async (approve: boolean) => {
    setBusy(true);
    setFailure(undefined);
    try {
      await onDecide(item.id, approve, approve ? undefined : reason.trim() || undefined);
    } catch (error) {
      setFailure(refusalText(error, w.tryAgain, { changes: true }));
      afterDraw(() => focusIfLost(() => failed.current));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card data-part="waiting" className="space-y-3 p-4">
      {item.kind === "picture" ? (
        // Not marked: a person's own upload, waiting for review, as it was sent.
        <img
          data-photo="plain"
          src={fileUrl(item.id)}
          alt={`${item.label}: ${item.title}`}
          className="aspect-video w-full rounded-md bg-muted object-contain"
        />
      ) : (
        <a href={fileUrl(item.id)} target="_blank" rel="noreferrer" className="underline">
          {item.fieldLabel}
        </a>
      )}
      <div className="text-sm">
        <p data-part="review-title" className="font-medium">
          {item.label}:{" "}
          {item.href ? (
            <a href={item.href} className="underline">
              {item.title}
            </a>
          ) : (
            item.title
          )}{" "}
          · {item.fieldLabel}
        </p>
        <p className="text-muted-foreground">
          {w.sentBy(item.sender, formatValue(SENT, new Date(item.sentAt), app))}
        </p>
      </div>
      {rejecting ? (
        <div className="space-y-2">
          <p className="text-sm">{w.reviewRejectSure}</p>
          <label className="block text-sm">
            {w.rejectReason}
            <textarea
              ref={reasonField}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              maxLength={500}
              className="mt-1 block w-full rounded-md border border-input bg-background p-2"
            />
          </label>
          <div className="flex gap-2">
            <Button variant="destructive" disabled={busy} onClick={() => decide(false)}>
              {w.reject}
            </Button>
            <Button variant="outline" disabled={busy} onClick={() => ask(false)}>
              {w.cancel}
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex gap-2">
          <Button disabled={busy} onClick={() => decide(true)}>
            {w.approve}
          </Button>
          <Button ref={rejectButton} variant="outline" disabled={busy} onClick={() => ask(true)}>
            {w.reject}
          </Button>
        </div>
      )}
      {failure && (
        <p ref={failed} role="alert" className="text-sm text-destructive">
          {failure}
        </p>
      )}
    </Card>
  );
}

/**
 * On a record's page, for its owner and the reviewers: which of its files wait for review, and
 * which a reviewer rejected, with the reason (until a new file is sent).
 */
export function ReviewNotice({
  notes,
  labels,
}: {
  notes: { field: string; state: string; reason: string | null }[];
  labels: Record<string, string>;
}) {
  if (!notes.length) return null;
  return (
    <div
      role="status"
      data-part="review-notice"
      className="mb-4 space-y-1 rounded-md border bg-card px-4 py-2 text-sm"
    >
      {notes.map((note) => (
        <p key={`${note.field}-${note.state}-${note.reason ?? ""}`}>
          <span className="font-medium">{labels[note.field] ?? note.field}:</span>{" "}
          {note.state === "pending"
            ? w.awaitingReview
            : note.reason
              ? w.rejectedBecause(note.reason)
              : w.rejected}
        </p>
      ))}
    </div>
  );
}
