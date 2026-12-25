import type { SpecPlugin } from "@smithable/core";
import { useEffect, useState } from "react";
import { api, type ChangeDetail, type TraceEntry } from "./api";
import { type PartChange, summaryDiff } from "./builder/change-diff";
import { type Read, ReadFailed, settled } from "./ReadFailed";

const Reading = () => <p className="text-xs text-quiet">Reading the change…</p>;

/** A change in the summary's words: the sentences that went struck through, those that came. */
export function ChangeInWords({ read, again }: { read?: Read<PartChange[]>; again: () => void }) {
  if (!read) return <Reading />;
  if ("failed" in read) return <ReadFailed what="This change" why={read.failed} again={again} />;
  if (!read.got.length)
    return (
      <p className="text-xs text-quiet">
        Nothing the summary says changed (the look, a text, or code).
      </p>
    );
  return (
    <section aria-label="What changed" className="space-y-2 text-sm">
      {read.got.map((p) => (
        <div key={p.concept}>
          <p className="text-xs font-semibold text-muted">{p.title}</p>
          {p.removed.map((l) => (
            <p key={`-${l}`} className="text-quiet line-through">
              {l.replace(/^[-•*]\s+/, "")}
            </p>
          ))}
          {p.added.map((l) => (
            <p key={`+${l}`}>{l.replace(/^[-•*]\s+/, "")}</p>
          ))}
        </div>
      ))}
    </section>
  );
}

/** A change's patch of the person's files, with the way to the whole patch. */
export function ChangeInFiles({
  read,
  all,
  onAll,
  again,
}: {
  read?: Read<ChangeDetail>;
  all: boolean;
  onAll: () => void;
  again: () => void;
}) {
  if (!read) return <Reading />;
  if ("failed" in read) return <ReadFailed what="This change" why={read.failed} again={again} />;
  const { patch, generated } = read.got;
  return (
    <div className="space-y-1">
      <section aria-label="The change's patch">
        <pre className="max-h-96 overflow-auto rounded bg-subtle p-2 text-xs">
          {patch || "No file a person edits changed."}
        </pre>
      </section>
      {!all && generated > 0 && (
        <button type="button" className="text-xs text-accent" onClick={onAll}>
          and {generated} generated {generated === 1 ? "file" : "files"}
        </button>
      )}
    </div>
  );
}

export function PlainChange({
  newest,
  oldest,
  plugins,
}: {
  newest: TraceEntry;
  oldest: TraceEntry;
  plugins: SpecPlugin[];
}) {
  const [read, setRead] = useState<Read<PartChange[]>>();
  const [tries, setTries] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: another try reads it again
  useEffect(() => {
    let current = true;
    const asked = Promise.all([api.change(oldest.id), api.change(newest.id)]);
    void settled(
      asked.then(([first, last]) => summaryDiff(first.before, last.after, plugins)),
    ).then((next) => current && setRead(next));
    return () => {
      current = false;
    };
  }, [newest.id, oldest.id, plugins, tries]);
  const again = () => {
    setRead(undefined);
    setTries(tries + 1);
  };
  return <ChangeInWords read={read} again={again} />;
}

export function FilesChange({ entry }: { entry: TraceEntry }) {
  const [all, setAll] = useState(false);
  const [read, setRead] = useState<Read<ChangeDetail>>();
  const [tries, setTries] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: another try reads it again
  useEffect(() => {
    let current = true;
    void settled(api.change(entry.id, all)).then((next) => current && setRead(next));
    return () => {
      current = false;
    };
  }, [entry.id, all, tries]);
  const again = () => {
    setRead(undefined);
    setTries(tries + 1);
  };
  return <ChangeInFiles read={read} all={all} onAll={() => setAll(true)} again={again} />;
}
