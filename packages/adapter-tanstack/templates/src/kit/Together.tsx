// Smithable app kit: deleting a record that other records point to (docs/design/delete-together.md).
// The server refuses with the facts; the dialog here says what would go with it to the trash
// and offers to move them all, or says why it cannot be deleted.
import { useEffect, useId, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Button } from "#/components/ui/button";
import { Card } from "#/components/ui/card";
import { Dialog } from "./Dialog";
import { type Cleared, type InUse, inUseFacts } from "./refusal";
import { w } from "./words";

export { type Cleared, type InUse, inUseFacts };

/** "3 titles will show no series.", before the button of a delete that nothing refuses. */
export function WillShowNone({ cleared }: { cleared: Cleared[] }) {
  return cleared.map(({ model, label, loose }) => (
    <p key={model} className="mt-2 text-muted-foreground">
      {w.willShowNone(w.listed(loose.map((e) => w.nOf(e.count, e.label, e.plural))), label)}
    </p>
  ));
}

/**
 * What a delete is about to clear, read when it is asked for: `ask` reads it, shows it in the
 * question and goes on with `then`. One press at a time; a read that fails goes no further.
 */
export function useCleared() {
  const [cleared, setCleared] = useState<Cleared[]>([]);
  const asking = useRef(false);
  const ask = async (
    read: (() => Promise<Cleared[]>) | undefined,
    then: (cleared: Cleared[]) => unknown,
  ) => {
    if (asking.current) return;
    if (!read) return then([]);
    asking.current = true;
    try {
      const now = await read();
      // In the question before it opens, so a screen reader reads it there.
      flushSync(() => setCleared(now));
      then(now);
    } finally {
      asking.current = false;
    }
  };
  return { cleared, ask };
}

/** "3 orders and 12 order lines", with "what belongs to them" when deeper records go too. */
function listOf(facts: InUse): string {
  const named = facts.with
    .filter((e) => e.count !== null)
    .map((e) => w.nOf(e.count as number, e.label, e.plural));
  return w.listed(
    facts.with.some((e) => e.count === null) ? [...named, w.whatBelongsToThem] : named,
  );
}

/**
 * Asks whether to move the record and what points to it to the trash together, or says why
 * it cannot be deleted. `what` names the record ("“Acme”", or "this customer"); `rootLabel` is
 * its model's label for "will show no customer".
 */
export function TogetherDialog({
  facts,
  what,
  rootLabel,
  busy,
  onTogether,
  onClose,
}: {
  facts: InUse;
  what: string;
  rootLabel: string;
  busy?: boolean;
  onTogether: () => void;
  onClose: () => void;
}) {
  const list = listOf(facts);
  const n = facts.with.reduce((sum, e) => sum + (e.count ?? 2), 0);
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  // Shown as soon as the facts are there; Escape closes it.
  useEffect(() => dialog.current?.showModal(), []);
  return (
    <Dialog
      ref={dialog}
      pending={busy}
      data-part="together"
      aria-labelledby={title}
      className="m-auto w-[calc(100%-2.5rem)] max-w-md rounded-lg border bg-card p-0 text-card-foreground backdrop:bg-black/50"
      onClose={onClose}
    >
      <Card className="space-y-4 border-0 p-card shadow-none">
        <h2 id={title} className="text-lg">
          {facts.together ? w.moveToTrashAsk(what) : w.cannotDeleteUsed(facts.title, list)}
        </h2>
        <div className="space-y-2 text-muted-foreground">
          {facts.together ? (
            <p>{w.goesWith(list, n)}</p>
          ) : (
            facts.missing.length > 0 && (
              <p>{w.turnTrashOn(w.listed(facts.missing.map((m) => m.toLowerCase())))}</p>
            )
          )}
          {facts.loose.length > 0 && <WillShowNone cleared={[{ ...facts, label: rootLabel }]} />}
        </div>
        <div className="flex flex-wrap justify-end gap-3">
          <Button
            type="button"
            variant="outline"
            onClick={() => dialog.current?.close()}
            disabled={busy}
          >
            {facts.together ? w.cancel : w.close}
          </Button>
          {facts.together && (
            <Button type="button" variant="destructive" onClick={onTogether} disabled={busy}>
              {w.moveAllToTrash}
            </Button>
          )}
        </div>
      </Card>
    </Dialog>
  );
}
