import type { Diagnostic } from "@smithable/core";
import { useState } from "react";
import type { IdeaView } from "../ideas";
import { cx } from "../ui";
import { CHIP, CHIP_MAIN, SMITHS } from "./chat-style";

/** An idea in Smith's column: offered in a line, then shown, with nothing changed until Add it. */
export function IdeaLine({
  view,
  notes,
  disabled,
  onOpen,
  onPass,
  onAdd,
  onNotes,
}: {
  view: IdeaView;
  /** What the app's checks say is half done: named after an idea. */
  notes: Diagnostic[];
  disabled: boolean;
  onOpen: () => void;
  onPass: () => void;
  onAdd: (answer?: number) => void;
  onNotes: () => void;
}) {
  if (view.kind === "looking") return <p className={cx(SMITHS, "text-quiet")}>…</p>;
  if (view.kind === "said")
    return (
      <p data-idea="said" className={SMITHS}>
        {view.text}
      </p>
    );
  const chip = (label: string, act: () => void, main = false) => (
    <button
      type="button"
      disabled={disabled}
      onClick={act}
      className={cx(main ? CHIP_MAIN : CHIP, "disabled:pointer-events-none disabled:opacity-50")}
    >
      {label}
    </button>
  );
  if (view.kind === "offer")
    return (
      <section aria-label="An idea" data-idea="offer" className={cx(SMITHS, "space-y-2")}>
        <p>I have an idea for this app: {view.idea.offer}. Do you want to see it?</p>
        <div className="flex flex-wrap gap-1.5">
          {chip("Show me", onOpen, true)}
          {chip("Not now", onPass)}
        </div>
      </section>
    );
  return (
    <IdeaCard
      key={view.idea.id}
      view={view}
      notes={notes}
      chip={chip}
      onPass={onPass}
      onAdd={onAdd}
      onNotes={onNotes}
    />
  );
}

function IdeaCard({
  view: { idea, passed, adding },
  notes,
  chip,
  onPass,
  onAdd,
  onNotes,
}: {
  view: Extract<IdeaView, { kind: "idea" }>;
  notes: Diagnostic[];
  chip: (label: string, act: () => void, main?: boolean) => React.ReactNode;
  onPass: () => void;
  onAdd: (answer?: number) => void;
  onNotes: () => void;
}) {
  const [picture, setPicture] = useState(true);
  return (
    <section aria-label="An idea" data-idea={idea.id} className={cx(SMITHS, "space-y-2")}>
      {passed && <p className="text-xs text-muted">You passed on this one before.</p>}
      <p className="font-medium">{idea.what}</p>
      <p>{idea.why}</p>
      {picture && (
        <figure className="space-y-1">
          <img
            src={`/ideas/${idea.id}.webp`}
            alt=""
            onError={() => setPicture(false)}
            className="w-full rounded-md border border-line"
          />
          <figcaption className="text-xs text-muted">From an example app, not yours.</figcaption>
        </figure>
      )}
      <div>
        <p className="text-xs font-medium text-muted">What it changes in your app</p>
        <ul className="list-disc pl-4 text-xs">
          {idea.changes.map((change) => (
            <li key={change}>{change}</li>
          ))}
        </ul>
      </div>
      {idea.question && <p>{idea.question}</p>}
      <div className="flex flex-wrap gap-1.5">
        {adding ? (
          <p className="text-quiet">Adding it…</p>
        ) : (
          <>
            {idea.choices.map((choice, at) => (
              <span key={choice.label ?? "add"} className="contents">
                {chip(choice.label ?? "Add it", () => onAdd(at), true)}
              </span>
            ))}
            {chip("Not now", onPass)}
          </>
        )}
      </div>
      {notes[0] && !adding && (
        <p className="text-xs text-muted">
          {notes.length === 1
            ? "One thing in the app is half done: "
            : `${notes.length} things in the app are half done, the first: `}
          {notes[0].message}{" "}
          <button type="button" className="underline" onClick={onNotes}>
            What should I do next?
          </button>
        </p>
      )}
    </section>
  );
}
