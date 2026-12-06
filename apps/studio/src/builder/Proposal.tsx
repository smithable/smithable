// The proposal's part under No code > Content (T2344): each picture the library placed, why it
// was picked and a reload to the next that fits; each model's sample records and a reload that has
// the model write new ones. Every reload is one change, and undo puts the last one back. Texts are
// edited in the form below, as any text is.
import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { Button, cx } from "../ui";

type Proposal = Awaited<ReturnType<typeof api.proposal>>;

/** Where a placed file is in the app, in words. */
const placeOf = (file: string) =>
  file === "hero.webp"
    ? "The landing page's picture"
    : file === "logo.webp"
      ? "The mark"
      : `A sample record's picture (${file.replace(/^samples\//, "")})`;

export function ProposalPart({ version }: { version: unknown }) {
  const [proposal, setProposal] = useState<Proposal>();
  const [busy, setBusy] = useState<string>();
  const [said, setSaid] = useState<{ ok: boolean; text: string }>();
  // Only the newest read is shown: an older answer never brings back what an undo took.
  const asked = useRef(0);
  const read = () => {
    const n = ++asked.current;
    api
      .proposal()
      .then((p) => n === asked.current && setProposal(p))
      .catch(() => n === asked.current && setProposal(undefined));
  };
  // Read again after every change, an undo too: a reload's seed and picture follow the history.
  // biome-ignore lint/correctness/useExhaustiveDependencies: version is the change signal.
  useEffect(() => read(), [version]);
  if (
    !proposal ||
    (!proposal.pictures.length && !proposal.samples.length && !proposal.misses.length)
  )
    return null;
  const reload = async (key: string, run: () => Promise<{ ok: boolean; output: string }>) => {
    setBusy(key);
    setSaid(undefined);
    const result = await run().catch((error: Error) => ({ ok: false, output: error.message }));
    setSaid({ ok: result.ok, text: result.output.trim().split("\n").join(" ") });
    setBusy(undefined);
    read();
  };
  return (
    <section aria-label="Proposal" className="space-y-3 p-4" data-part="proposal">
      <h2 className="text-xs font-semibold tracking-wide text-quiet uppercase">Proposal</h2>
      {proposal.pictures.length > 0 && (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {proposal.pictures.map((p) => (
            <li key={p.file} className="space-y-1 text-xs" data-picture={p.file}>
              <img
                src={`/api/images/${p.file}?v=${p.entry ?? ""}${p.seed ?? ""}`}
                alt={p.alt ?? ""}
                className="aspect-video w-full rounded object-cover"
              />
              <p className="font-medium">{placeOf(p.file)}</p>
              <p className="text-quiet">
                {p.why.length ? `Picked for: ${p.why.join(", ")}` : "The closest fit"}
              </p>
              <Button
                variant="ghost"
                className="h-7 border border-line text-xs"
                disabled={busy !== undefined}
                onClick={() => reload(p.file, () => api.reloadPicture(p.file))}
              >
                {busy === p.file ? "Looking…" : "Another picture"}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {proposal.samples.length > 0 && (
        <ul className="space-y-1 text-sm">
          {proposal.samples.map((model) => (
            <li key={model} className="flex items-center gap-2" data-samples={model}>
              <span>{model}'s sample records</span>
              <Button
                variant="ghost"
                className="h-7 border border-line text-xs"
                disabled={busy !== undefined}
                onClick={() => reload(model, () => api.reloadSamples(model))}
              >
                {busy === model ? "Writing…" : "New records"}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {proposal.misses.length > 0 && (
        <p className="text-xs text-quiet" data-misses>
          No good match in the library for {proposal.misses.join(", ")}.
        </p>
      )}
      <p className="text-xs text-quiet">Each reload is one change: undo puts the last one back.</p>
      {said && (
        <p
          role={said.ok ? "status" : "alert"}
          className={cx("text-xs", !said.ok && "text-red-700")}
        >
          {said.text}
        </p>
      )}
    </section>
  );
}
