// Smithable app kit: Import on a list page (A 238), for the roles that may add. The person picks a
// CSV file (a spreadsheet saves one); the panel shows which field each column fills, as its header
// suggests, and the person may choose another field or Ignore for any column. Every row that would
// be refused is listed with its line and column before anything is added. Then the rows that fit
// go in, as previewed, and for a day "Undo the import" takes them back.
import { useRouter } from "@tanstack/react-router";
import { useRef, useState } from "react";
import { Button } from "#/components/ui/button";
import { Card } from "#/components/ui/card";
import { parseCsv } from "./csv-read";
import { Dialog } from "./Dialog";
import { type ImportRefusal, importable } from "./import";
import type { ModelUi } from "./model";
import { refusalText } from "./refusal";
import { tx, w } from "./words";

export interface ImportAnswer {
  columns: { column: string; field: string }[];
  ignored: string[];
  workedOut?: string[];
  refusals: ImportRefusal[];
  mapping: (string | null)[];
  digest?: string;
  count: number;
  undo?: number;
  unfollowed?: number[];
  stopped?: { row: number; of: number; count: number; going: boolean; undo?: number };
  mail?: "held" | "testers" | "all";
}

/** At most this many refusals listed; the rest counted. */
const SHOWN = 50;

export function ImportDialog({
  ui,
  run,
  undo,
}: {
  ui: ModelUi;
  run: (data: {
    file: string;
    rows: string[][];
    dryRun: boolean;
    mapping?: (string | null)[];
    digest?: string;
  }) => Promise<ImportAnswer>;
  undo: (
    id: number,
  ) => Promise<{ undone: number; changed: number; kept: string[]; blocked: string[] }>;
}) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const [file, setFile] = useState<{ name: string; rows: string[][] }>();
  const [preview, setPreview] = useState<ImportAnswer>();
  /** The field each column fills, by place, as the person chose (null: Ignore). */
  const [mapping, setMapping] = useState<(string | null)[]>();
  const [done, setDone] = useState<ImportAnswer>();
  const [undone, setUndone] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string>();
  const reset = () => {
    setFile(undefined);
    setPreview(undefined);
    setMapping(undefined);
    setDone(undefined);
    setUndone(undefined);
    setFailure(undefined);
  };
  const step = async (work: () => Promise<void>, changes = false) => {
    setBusy(true);
    setFailure(undefined);
    try {
      await work();
    } catch (error) {
      setFailure(refusalText(error, w.tryAgain, { changes }));
    } finally {
      setBusy(false);
    }
  };
  const choose = (picked: File | undefined) =>
    picked &&
    step(async () => {
      const rows = parseCsv(await picked.text());
      setFile({ name: picked.name, rows });
      setMapping(undefined);
      const answer = await run({ file: picked.name, rows, dryRun: true });
      setPreview(answer);
      setMapping(answer.mapping);
    });
  /** Another field, or Ignore, for the column at `at`: previewed again with the whole choice. */
  const pick = (at: number, field: string | null) =>
    file &&
    mapping &&
    step(async () => {
      const next = mapping.map((m, i) => (i === at ? field : m));
      setMapping(next);
      setPreview(undefined);
      setPreview(await run({ file: file.name, rows: file.rows, dryRun: true, mapping: next }));
    });
  /** The rows that fit go in; with no answer, the preview says how far the import came. */
  const go = (file: { name: string; rows: string[][] }, { mapping, digest }: ImportAnswer) =>
    step(async () => {
      const sent = { file: file.name, rows: file.rows, mapping };
      try {
        setDone(await run({ ...sent, dryRun: false, ...(digest ? { digest } : {}) }));
        setUndone(undefined);
      } catch (error) {
        const now = await run({ ...sent, dryRun: true }).catch(() => undefined);
        if (now) setPreview(now);
        throw error;
      }
    }, true);
  /** Takes back the import just made, or the one of this file that stopped on the way. */
  const takeBack = (id: number) =>
    step(async () => {
      const result = await undo(id);
      setUndone(w.importUndone(result.undone, result.kept, result.blocked));
      if (!done) setPreview((p) => p && { ...p, stopped: undefined });
    }, true);
  const fields = ui.fields.filter(importable);
  const header = file?.rows[0] ?? [];
  const shown = done ?? preview;
  const stopped = done ? undefined : preview?.stopped;
  const back = done ? (undone ? undefined : done.undo) : stopped?.undo;
  return (
    <>
      <Button
        type="button"
        variant="outline"
        onClick={() => {
          reset();
          dialog.current?.showModal();
        }}
      >
        {w.importIt}
      </Button>
      <Dialog
        ref={dialog}
        pending={busy}
        aria-label={w.importTitle(tx(ui.pluralLabel))}
        // The list loads again with what went in (or came back out).
        onClose={() => (done || undone || stopped) && void router.invalidate()}
        className="m-auto w-full max-w-2xl bg-transparent p-0 backdrop:bg-black/50"
      >
        <Card className="space-y-4 rounded-xl p-card text-left">
          <h2 className="text-lg">{w.importTitle(tx(ui.pluralLabel))}</h2>
          {!done && (
            <div className="space-y-1">
              <input
                type="file"
                accept=".csv,text/csv"
                aria-label={w.importFile}
                disabled={busy}
                onChange={(e) => {
                  void choose(e.target.files?.[0]);
                  // Emptied, so the same file, mended, can be chosen again.
                  e.target.value = "";
                }}
                className="block text-sm"
              />
              <p className="text-sm text-muted-foreground">{w.importHint}</p>
            </div>
          )}
          {!done && mapping && mapping.length === header.length && (
            <table data-kit="import-columns" className="w-full text-sm">
              <thead>
                <tr className="text-left text-muted-foreground">
                  <th className="py-1 pr-2 font-normal">{w.importColumnHeader}</th>
                  <th className="py-1 font-normal">{w.importFieldHeader}</th>
                </tr>
              </thead>
              <tbody>
                {header.map((raw, at) => {
                  const column = raw.trim() || `#${at + 1}`;
                  return (
                    // A file's columns keep their places while the panel is open.
                    <tr key={at}>
                      <td className="py-1 pr-2">{column}</td>
                      <td className="py-1">
                        <select
                          aria-label={w.importFieldFor(column)}
                          value={mapping[at] ?? ""}
                          disabled={busy}
                          onChange={(e) => void pick(at, e.target.value || null)}
                          className="w-full rounded-md border border-input bg-background px-2 py-1"
                        >
                          <option value="">{w.importIgnore}</option>
                          {fields.map((f) => (
                            <option key={f.name} value={f.name}>
                              {tx(f.label)}
                            </option>
                          ))}
                        </select>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
          {shown && (
            <div className="space-y-2 text-sm">
              {done && shown.columns.length > 0 && (
                <p>
                  {w.importColumns}{" "}
                  {shown.columns.map((c) => `${c.column} → ${tx(c.field)}`).join(", ")}
                </p>
              )}
              {done && shown.ignored.length > 0 && (
                <p>{w.importIgnored(shown.ignored.join(", "))}</p>
              )}
              {!!shown.workedOut?.length && <p>{w.importWorkedOut(shown.workedOut.join(", "))}</p>}
              <p role="status" className="font-medium">
                {done ? w.importAdded(done.count) : w.importWillAdd(shown.count)}
              </p>
              {stopped && (
                <p data-kit="import-stopped">
                  {stopped.going
                    ? w.importStillGoing(stopped.row, stopped.of)
                    : w.importStopped(stopped.row, stopped.of, stopped.count)}
                </p>
              )}
              {!!shown.unfollowed?.length && (
                <p data-kit="import-unfollowed">
                  {w.importUnfollowed(
                    shown.unfollowed.slice(0, SHOWN).join(", ") +
                      (shown.unfollowed.length > SHOWN
                        ? ` ${w.importMore(shown.unfollowed.length - SHOWN)}`
                        : ""),
                  )}
                </p>
              )}
              {/* Whether the addresses in the file are mailed, where the app was started with a mode. */}
              {shown.mail && <p data-kit="import-mail">{w.importMail[shown.mail]}</p>}
              {shown.refusals.length > 0 && (
                <div className="space-y-1">
                  <p>{w.importRefusedRows(shown.refusals.length)}</p>
                  <ul
                    aria-label={w.importRefusals}
                    className="max-h-48 overflow-auto rounded-md border p-2"
                  >
                    {shown.refusals.slice(0, SHOWN).map((r) => (
                      <li key={`${r.line}|${r.column ?? ""}|${r.message}`}>
                        {w.importLine(r.line, r.column)} {r.message}
                      </li>
                    ))}
                    {shown.refusals.length > SHOWN && (
                      <li>{w.importMore(shown.refusals.length - SHOWN)}</li>
                    )}
                  </ul>
                </div>
              )}
            </div>
          )}
          {undone && <p role="status">{undone}</p>}
          {failure && (
            <p role="alert" className="text-sm text-destructive">
              {failure}
            </p>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            {back !== undefined && (
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => void takeBack(back)}
              >
                {w.importUndo}
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => dialog.current?.close()}
            >
              {done ? w.close : w.cancel}
            </Button>
            {!done && (
              <Button
                type="button"
                disabled={busy || !file || !preview?.count}
                onClick={() => file && preview && void go(file, preview)}
              >
                {w.importGo(preview?.count ?? 0)}
              </Button>
            )}
          </div>
        </Card>
      </Dialog>
    </>
  );
}
