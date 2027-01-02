// Smithable app kit: a button that runs an action on a record, then shows the record as it is now.
// An action that asks for values opens a dialog with the form's own fields first; one that asks
// before it runs (record-documents.md §6) puts its question first, filled from the record as it is.
import { useContext, useRef, useState } from "react";
import type { z } from "zod";
import { Button } from "#/components/ui/button";
import { Dialog } from "./Dialog";
import { closeDialog } from "./dialog-requests";
import { ModelForm } from "./ModelForm";
import { type AppUi, type ModelUi, type Options, textMarker } from "./model";
import { RowName } from "./Overflow";
import { newOnce, type Once } from "./once";
import { refusalText } from "./refusal";
import { tx, w } from "./words";

export function ActionButton({
  label: own,
  help: ownHelp,
  concept,
  onRun,
  ask,
  confirm,
}: {
  label: string;
  /** What it does, in the app's words (the content file's help): the tooltip and the dialog's line. */
  help?: string;
  /** The action in the app description ("action:identified"), for the preview editor: development only. */
  concept?: string;
  /** Runs the action, with the asked values when it asks for any. */
  onRun: (values: Record<string, unknown> | undefined, once: Once) => Promise<unknown>;
  /** What the action asks for: the dialog's fields, their schema, and the record they start from. */
  ask?: {
    ui: ModelUi;
    schema: z.ZodType;
    initial: Record<string, unknown>;
    app: AppUi;
    /** The choices of the references it asks for, loaded when the dialog opens. */
    loadOptions?: () => Promise<Options>;
  };
  /**
   * Asks before it runs: the content file's text, its {placeholders} filled with what `load`
   * gives (the record as it is now, its values written out), else the label and the title. A
   * message to an address the record lacks is said instead, and the action is not offered; that
   * it names no person to tell is said after the question.
   */
  confirm?: {
    text?: string;
    load?: () => Promise<
      { values: Record<string, string>; toldNobody?: boolean } | { noRecipient: true }
    >;
  };
}) {
  // The app's texts in the language now (languages.md §4).
  const label = tx(own);
  const help = ownHelp && tx(ownHelp);
  const rowName = useContext(RowName);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string>();
  const dialog = useRef<HTMLDialogElement>(null);
  const dismissForm = useRef<(() => void) | null>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [{ dirty, pending }, setDismissStatus] = useState({ dirty: false, pending: false });
  const [options, setOptions] = useState<Options>();
  const asking = useRef<HTMLDialogElement>(null);
  const [question, setQuestion] = useState<{ text: string; offered: boolean }>();
  const confirmFirst = async () => {
    setBusy(true);
    setFailure(undefined);
    try {
      const got = confirm?.load ? await confirm.load() : { values: {} as Record<string, string> };
      setQuestion(
        "noRecipient" in got
          ? { text: w.asksFirst.noRecipient, offered: false }
          : {
              text: `${
                confirm?.text
                  ? fill(tx(confirm.text), got.values)
                  : w.asksFirst.question(label, got.values.title)
              }${"toldNobody" in got && got.toldNobody ? ` ${w.asksFirst.toldNobody}` : ""}`,
              offered: true,
            },
      );
      asking.current?.showModal();
    } catch (error) {
      setFailure(refusalText(error, w.tryAgain, { label: ask?.ui.label }));
    } finally {
      setBusy(false);
    }
  };
  const go = () => (ask ? void open() : run());
  const open = async () => {
    let choices = options;
    if (ask?.loadOptions && !choices) {
      setBusy(true);
      setFailure(undefined);
      try {
        choices = await ask.loadOptions();
        setOptions(choices);
      } catch (error) {
        setFailure(refusalText(error, w.tryAgain, { label: ask?.ui.label }));
        return;
      } finally {
        setBusy(false);
      }
    }
    // A person it needs whom this person may not choose: said here, since the form leaves it out.
    const fields = ask?.ui.fields ?? [];
    const barred = fields.find(
      (f) => choices?.[f.name] === null && (f.required || fields.length === 1),
    );
    if (barred) setFailure(w.notYoursToFill(barred.label));
    else {
      setFormOpen(true);
      dialog.current?.showModal();
    }
  };
  const once = useRef<Once>(undefined);
  const run = async () => {
    setBusy(true);
    setFailure(undefined);
    try {
      once.current ??= newOnce();
      await onRun(undefined, once.current);
      once.current = undefined;
    } catch (error) {
      // A worked-out value the mail names with no value, a booking full, … (refusal.ts).
      setFailure(refusalText(error, w.tryAgain, { label: ask?.ui.label, changes: true }));
    }
    setBusy(false);
  };
  return (
    <span
      data-kit="action-button"
      {...(import.meta.env.DEV && concept ? { "data-sm-concept": concept } : {})}
      className="inline-flex flex-col items-end gap-1"
    >
      <Button
        ref={opener}
        type="button"
        variant="outline"
        title={help}
        // In a list's row, the record too; a description stands in for the title, so it has the help.
        aria-description={rowName ? [rowName, help].filter(Boolean).join(". ") : undefined}
        disabled={busy}
        onClick={() => (confirm ? void confirmFirst() : go())}
      >
        {/* Its words are the content file's: changed in place in the preview (A 169). */}
        <span {...(concept ? textMarker(`actions.${concept.slice("action:".length)}.label`) : {})}>
          {label}
        </span>
      </Button>
      {failure && (
        <span role="alert" className="text-sm text-destructive">
          {failure}
        </span>
      )}
      {confirm && (
        <Dialog
          ref={asking}
          aria-label={label}
          heading={<h2 className="text-lg">{label}</h2>}
          onClose={() => {
            if (!dialog.current?.open) opener.current?.focus();
          }}
          className="m-auto w-full max-w-md border bg-card p-0 text-left whitespace-normal text-card-foreground backdrop:bg-black/50"
        >
          <div className="space-y-4">
            <p className="text-sm">{question?.text}</p>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => asking.current?.close()}>
                {question?.offered ? w.cancel : w.asksFirst.close}
              </Button>
              {question?.offered && (
                <Button
                  type="button"
                  onClick={() => {
                    asking.current?.close();
                    go();
                  }}
                >
                  {label}
                </Button>
              )}
            </div>
          </div>
        </Dialog>
      )}
      {ask && (
        <Dialog
          ref={dialog}
          aria-label={label}
          heading={<h2 className="text-lg">{label}</h2>}
          pending={pending}
          protectedDraft={dirty}
          onDismiss={(form) => {
            if (dismissForm.current) dismissForm.current();
            else closeDialog(form);
          }}
          onClose={() => {
            setFormOpen(false);
            setDismissStatus({ dirty: false, pending: false });
            opener.current?.focus();
          }}
          className="m-auto w-full max-w-lg border bg-card p-0 text-left whitespace-normal text-card-foreground backdrop:bg-black/50"
        >
          <div className="space-y-4">
            {help && <p className="text-sm text-muted-foreground">{help}</p>}
            {formOpen && (
              <ModelForm
                ui={ask.ui}
                app={ask.app}
                schema={ask.schema}
                initial={ask.initial}
                {...(options ? { options } : {})}
                submitLabel={label}
                dismissRef={dismissForm}
                onDismissStatus={setDismissStatus}
                onSubmit={async (values, sent) => {
                  // A refusal stays in the form, which shows it; done, the dialog closes.
                  await onRun(values as Record<string, unknown>, sent);
                  closeDialog(dialog.current);
                }}
                onCancel={() => closeDialog(dialog.current)}
              />
            )}
          </div>
        </Dialog>
      )}
    </span>
  );
}

/** The {placeholders} of a question filled; one not given is left empty. */
function fill(text: string, values: Record<string, string>): string {
  return text.replace(/\{([^{}]+)\}/g, (_, path: string) =>
    Object.hasOwn(values, path.trim()) ? (values[path.trim()] ?? "") : "",
  );
}
