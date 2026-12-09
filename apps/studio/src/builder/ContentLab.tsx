// The content lab (T2471): for an administrator, everything the content command proposes for this
// app, to try: the mark, the hero and each other picture with where it is, the visitors' texts by
// page and section, and a few records of each type. Beside each a reload (another picture, texts
// drafted again, new records); each is one change, and undo puts the last one back. The Content tab
// stays as it is, for everyone.
import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { Button, cx } from "../ui";

type Lab = Awaited<ReturnType<typeof api.lab>>;

export function ContentLab({ version, onClose }: { version: unknown; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [lab, setLab] = useState<Lab>();
  const [failed, setFailed] = useState<string>();
  const [busy, setBusy] = useState<string>();
  const [said, setSaid] = useState<{ ok: boolean; text: string }>();
  // Only the newest read is shown: an older answer never brings back what an undo took.
  const asked = useRef(0);
  const read = () => {
    const n = ++asked.current;
    api
      .lab()
      .then((l) => {
        if (n !== asked.current) return;
        setLab(l);
        setFailed(undefined);
      })
      .catch((e: Error) => n === asked.current && setFailed(e.message));
  };
  useEffect(() => dialog.current?.showModal(), []);
  // Read again after every change, an undo too.
  // biome-ignore lint/correctness/useExhaustiveDependencies: version is the change signal.
  useEffect(() => read(), [version]);
  const reload = async (key: string, run: () => Promise<{ ok: boolean; output: string }>) => {
    setBusy(key);
    setSaid(undefined);
    const result = await run().catch((error: Error) => ({ ok: false, output: error.message }));
    setSaid({ ok: result.ok, text: result.output.trim().split("\n").join(" ") });
    setBusy(undefined);
    read();
  };
  const reloadButton = (
    key: string,
    label: string,
    run: () => Promise<{ ok: boolean; output: string }>,
  ) => (
    <Button
      variant="ghost"
      className="h-7 shrink-0 border border-line text-xs"
      disabled={busy !== undefined}
      onClick={() => reload(key, run)}
    >
      {busy === key ? "Working…" : label}
    </Button>
  );
  const heading = "text-xs font-semibold tracking-wide text-quiet uppercase";
  return (
    <dialog
      ref={dialog}
      aria-label="Content lab"
      onClose={onClose}
      className="m-auto max-h-[90vh] w-[min(56rem,94vw)] rounded-lg bg-panel p-0 text-fg shadow-xl backdrop:bg-black/40"
    >
      <div className="sticky top-0 flex items-center gap-2 border-b border-line bg-panel px-4 py-3">
        <h2 className="flex-1 font-semibold">Content lab</h2>
        <Button variant="ghost" onClick={() => dialog.current?.close()}>
          Close
        </Button>
      </div>
      <div className="space-y-5 p-4" data-part="content-lab">
        <p className="text-xs text-quiet">
          What the content command proposes for this app, for administrators. Each reload is one
          change: undo puts the last one back.
        </p>
        {failed && (
          <p role="alert" className="text-sm text-red-700">
            {failed}
          </p>
        )}
        {!lab && !failed && <p className="text-sm text-quiet">Reading…</p>}
        {lab && (
          <>
            <section aria-label="Pictures" className="space-y-2">
              <h3 className={heading}>Pictures</h3>
              {lab.pictures.length ? (
                <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                  {lab.pictures.map((p) => (
                    <li key={p.file} className="space-y-1 text-xs" data-picture={p.file}>
                      <img
                        src={`/api/images/${p.file}?v=${p.entry ?? ""}${p.seed ?? ""}`}
                        alt={p.alt ?? ""}
                        className="aspect-video w-full rounded object-cover"
                      />
                      <p className="font-medium">{p.place}</p>
                      {p.why.length > 0 && (
                        <p className="text-quiet">Picked for: {p.why.join(", ")}</p>
                      )}
                      {reloadButton(p.file, "Another picture", () => api.reloadPicture(p.file))}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-quiet">The library placed no pictures in this app.</p>
              )}
              {lab.misses.length > 0 && (
                <p className="text-xs text-quiet">
                  No good match in the library for {lab.misses.join(", ")}.
                </p>
              )}
            </section>
            <section aria-label="Texts" className="space-y-2">
              <h3 className={heading}>Texts</h3>
              <ul className="space-y-3">
                {lab.texts.map((t) => {
                  const key = `texts:${t.page}:${t.section ?? ""}`;
                  return (
                    <li
                      key={key}
                      className="rounded border border-line p-2 text-sm"
                      data-texts={key}
                    >
                      <div className="flex items-center gap-2">
                        <p className="flex-1 font-medium">
                          {t.page}
                          {t.section ? `, ${t.section}` : ""}
                        </p>
                        {reloadButton(key, "Draft again", () => api.reloadTexts(t.page, t.section))}
                      </div>
                      <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 text-xs">
                        {Object.entries(t.texts).map(([name, text]) => (
                          <div key={name} className="contents">
                            <dt className="text-quiet">{name}</dt>
                            <dd>{text}</dd>
                          </div>
                        ))}
                      </dl>
                    </li>
                  );
                })}
              </ul>
            </section>
            <section aria-label="Records" className="space-y-2">
              <h3 className={heading}>Records</h3>
              {lab.samples.length ? (
                <ul className="space-y-2 text-sm">
                  {lab.samples.map((s) => (
                    <li key={s.model} className="flex items-start gap-2" data-samples={s.model}>
                      <div className="flex-1">
                        <p className="font-medium">{s.model}</p>
                        <p className="text-xs text-quiet">
                          {s.records.filter(Boolean).join(" · ")}
                        </p>
                      </div>
                      {reloadButton(`samples:${s.model}`, "New records", () =>
                        api.reloadSamples(s.model),
                      )}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-quiet">This app has no sample records.</p>
              )}
            </section>
          </>
        )}
        {said && (
          <p
            role={said.ok ? "status" : "alert"}
            className={cx("text-xs", !said.ok && "text-red-700")}
          >
            {said.text}
          </p>
        )}
      </div>
    </dialog>
  );
}
