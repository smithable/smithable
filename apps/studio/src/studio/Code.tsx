// The Code window (docs/design/studio-v3.md §4): the spec files in the editor, nothing else.
// A part picked in the preview in Select shows its lines: a text in the content file, anything
// else in smithable.yml.
import {
  EDITABLE_FILES,
  type EditableFile,
  emptyFile,
  formatSpec,
  sameContent,
  validateSpec,
} from "@smithable/core";
import { describeChange } from "@smithable/index";
import { lazy, Suspense, useContext, useEffect, useMemo, useRef, useState } from "react";
import { isMap, isScalar, isSeq, type Node, parseDocument } from "yaml";
import type { Project } from "../api";
import type { Run } from "../builder/ChangeForms";
import { ProjectRead } from "../builder/pending-edit";
import { Wizard, type WizardKind } from "../builder/Wizard";
import type { CodeJump } from "../code-jump";
import { FILE_DOCS } from "../docs";
import { checkFile, type Spec } from "../engine";
import { HelpMark } from "../help";
import { useLatest } from "../open-latest";
import { isPreviewMessage, type Place } from "../preview";
import { Button, Select } from "../ui";

// The editor is its own piece of code, fetched when the window is first shown.
const SpecText = lazy(() => import("./SpecText"));

/** A place to show in the editor: a concept's lines in a file, asked at a time. */
type Jump = { concept: string; file: EditableFile; at: number };

export function Code({
  project,
  spec,
  run,
  place,
  onPlace,
  onLook,
  jumpTo,
  onJumped,
  refresh,
}: {
  project: Project;
  /** Loads the project from the daemon: the editor opens on the latest files (T2185). */
  refresh?: () => Promise<void>;
  spec: Spec;
  run: Run;
  /** Opens the top-bar Look for themes and app-wide settings. */
  onLook: () => void;
  /** A setting to show, asked by another window (App.tsx, from SHOW_CODE). */
  jumpTo?: CodeJump;
  /** The jump was taken: App forgets it, so a Code window opened later does not jump again. */
  onJumped?: () => void;
  /** The file open, kept for the tab's session (App.tsx). */
  place: Place["code"];
  onPlace: (place: Place["code"]) => void;
}) {
  const [jump, setJump] = useState<Jump>();
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (!isPreviewMessage(e) || e.data.type !== "select") return;
      const { concept } = e.data;
      const file = concept.startsWith("text:") ? "smithable.content.yml" : "smithable.yml";
      setJump({ concept, file, at: Date.now() });
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);
  // A setting another window names (Who can's Why?): its file, at a dotted path.
  useEffect(() => {
    if (!jumpTo) return;
    setJump({ concept: `path:${jumpTo.path}`, file: jumpTo.file, at: jumpTo.at });
    onJumped?.();
  }, [jumpTo, onJumped]);
  return (
    <section aria-label="Code" data-guide="files" className="flex h-full min-h-0 flex-col bg-panel">
      <SpecEditor
        project={project}
        spec={spec}
        plugins={spec.plugins}
        run={run}
        jump={jump}
        file={place.file ?? "smithable.yml"}
        onFile={(file) => onPlace({ file })}
        onLook={onLook}
        refresh={refresh}
      />
    </section>
  );
}

/**
 * The spec files as text: smithable.yml and its companions, each checked as you type by the
 * same validator the CLI uses, and saved whole as one change (editSpec). A file the project does
 * not have yet starts from its first line; the auth file is only offered when there is one.
 */
function SpecEditor({
  project,
  spec,
  plugins,
  run,
  jump,
  file,
  onFile: setFile,
  onLook,
  refresh,
}: {
  project: Project;
  spec: Spec;
  plugins: Spec["plugins"];
  run: Run;
  jump?: Jump;
  /** The file open, kept in Code mode's place (App.tsx), so a mode switch comes back to it. */
  file: EditableFile;
  onFile: (file: EditableFile) => void;
  onLook: () => void;
  refresh?: () => Promise<void>;
}) {
  const offered = (Object.keys(EDITABLE_FILES) as EditableFile[]).filter(
    (f) => project.files[EDITABLE_FILES[f]] !== undefined || emptyFile(f) !== undefined,
  );
  // The file as it is on disk, and as the editor shows it: formatted (studio-v3.md §7), so
  // formatting is never a change of its own.
  const onDisk = project.files[EDITABLE_FILES[file]] ?? emptyFile(file) ?? "";
  const saved = useMemo(() => formatted(onDisk), [onDisk]);
  // Unsaved edits, by file, and each file as it was when its editing began: a change on disk
  // replaces the text only when it has not been edited, and is otherwise offered, so typing is
  // never lost. Kept for the browser tab's session, so a mode switch or a reload keeps them
  // (studio-v2.md §2).
  const [drafts, setDrafts] = useState(() => keptDrafts(project.name));
  useEffect(() => {
    for (const f of Object.keys(EDITABLE_FILES) as EditableFile[]) {
      const key = draftKey(project.name, f);
      const draft = drafts[f];
      try {
        if (draft) sessionStorage.setItem(key, JSON.stringify(draft));
        else sessionStorage.removeItem(key);
      } catch {}
    }
  }, [drafts, project.name]);
  // The editor waits for the latest files when it opens: a first edit on an older copy would meet
  // "changed on disk". Unsaved text is never replaced and its notice stays as it is.
  const fresh = useLatest(refresh);
  const draft = drafts[file];
  const { text, base } = draftOver(draft, saved);
  const edited = text !== base;
  const isCurrent =
    !!project.revision &&
    draft?.revision === project.revision &&
    draft?.lookProject === project.lookProject &&
    base === saved;
  const setText = (next: string) => {
    setDrafts((drafts) => ({
      ...drafts,
      [file]: {
        ...(drafts[file] ?? {
          base: saved,
          revision: project.revision,
          lookProject: project.lookProject,
        }),
        text: next,
      },
    }));
  };
  const dropEdits = () => setDrafts(({ [file]: _, ...rest }) => rest);
  // The save on its way, until the project read after it is here: the editor stays open to typing.
  const [sent, setSent] = useState<SentText>();
  const saving = sent !== undefined;
  const projectRead = useContext(ProjectRead) ?? 0;
  useEffect(() => {
    if (sent?.after === undefined || projectRead < sent.after) return;
    const now = {
      saved: formatted(project.files[EDITABLE_FILES[sent.file]] ?? emptyFile(sent.file) ?? ""),
      revision: project.revision,
      lookProject: project.lookProject,
    };
    setDrafts(({ [sent.file]: draft, ...rest }) => {
      const kept = afterSave(draft, sent, now);
      return kept ? { ...rest, [sent.file]: kept } : rest;
    });
    setSent(undefined);
  }, [sent, projectRead, project]);
  useEffect(() => {
    // While it saves, the old text typed back is an edit too: what the save leaves decides.
    if (sent?.file === file) return;
    if (draft && (!edited || saved === text)) setDrafts(({ [file]: _, ...rest }) => rest);
  }, [saved, edited, text, file, draft, sent]);
  // Unsaved edits: the browser asks before a link, Back or closing the tab loses them.
  const unsaved = Object.values(drafts).length > 0;
  useEffect(() => {
    if (!unsaved) return;
    const ask = (event: BeforeUnloadEvent) => event.preventDefault();
    addEventListener("beforeunload", ask);
    return () => removeEventListener("beforeunload", ask);
  }, [unsaved]);
  // Where a concept is declared, to select and bring into view when asked (not as the text
  // changes).
  // biome-ignore lint/correctness/useExhaustiveDependencies: a jump is asked by its time
  useEffect(() => {
    if (jump) setFile(jump.file);
  }, [jump]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a jump is asked by its time
  const select = useMemo(() => {
    if (!jump) return undefined;
    // Found in the text as the editor shows it: the file formatted, or the draft.
    const text =
      drafts[jump.file]?.text ??
      formatted(project.files[EDITABLE_FILES[jump.file]] ?? emptyFile(jump.file) ?? "");
    const range = jump.concept.startsWith("text:")
      ? contentRange(text, jump.concept.slice(5))
      : jump.concept.startsWith("path:")
        ? contentRange(text, jump.concept.slice(5))
        : specRange(text, jump.concept);
    return range && jump ? { from: range[0], to: range[1], at: jump.at } : undefined;
  }, [jump]);
  const { diagnostics, roles } = useMemo(
    () =>
      plugins
        ? checkFile(project.files, file, text, plugins, project.ownThemes)
        : // Not in yet, or one did not load: that is said, not that its section is unknown.
          { diagnostics: spec.diagnostics ?? [], roles: undefined },
    [project.files, file, text, plugins, project.ownThemes, spec.diagnostics],
  );
  const errors = diagnostics.filter((d) => d.severity === "error");
  // The problems shown: a new one once typing pauses, so a line half written is not called
  // wrong; one put right goes at once.
  const [shown, setShown] = useState(diagnostics);
  // biome-ignore lint/correctness/useExhaustiveDependencies: compared with what is shown, not rerun by it
  useEffect(() => {
    const before = new Set(shown.map(problemKey));
    if (diagnostics.every((d) => before.has(problemKey(d)))) {
      setShown(diagnostics);
      return;
    }
    const t = setTimeout(() => setShown(diagnostics), 800);
    return () => clearTimeout(t);
  }, [diagnostics]);
  // Problems first; then notes, advice the app is fine without (docs/design/advice.md).
  const problems = shown.filter((d) => d.severity !== "note");
  const notes = shown.filter((d) => d.severity === "note");
  // An edit is saved when the person leaves the editor (it loses the focus, another window or
  // file is chosen, Ctrl+S), never on a pause, and only after a keystroke in this page's life: a
  // draft kept across a reload is not saved by itself (studio-v3.md §7, Johan's round 6 #6).
  // One that removes a field keeps the Save button, which asks first.
  const fields = (t: string) =>
    (validateSpec({ path: "smithable.yml", text: t }, { plugins }).ir?.models ?? []).flatMap((m) =>
      m.fields.map((f) => `${m.name}.${f.name}`),
    );
  // biome-ignore lint/correctness/useExhaustiveDependencies: the saved file's fields, once per save
  const savedFields = useMemo(
    () => (file === "smithable.yml" ? fields(saved) : []),
    [file, saved, plugins],
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: as the text changes
  const removes = useMemo(() => {
    if (file !== "smithable.yml" || text === saved) return false;
    const now = fields(text);
    return savedFields.some((f) => !now.includes(f));
  }, [file, text, saved, savedFields]);
  const typed = useRef(false);
  const save = async () => {
    if (!isCurrent) return;
    // Formatted before it is compared and saved: an edit that only formats is no change.
    let out = text;
    try {
      out = formatSpec(text);
    } catch {}
    if (sameContent(out, onDisk)) {
      dropEdits();
      return;
    }
    setSent({ file, text, out });
    const ok = await run(
      "editSpec",
      { text: out, ...(file === "smithable.yml" ? {} : { file }) },
      false,
      undefined,
      { expectedRevision: draft?.revision, lookProject: draft?.lookProject },
      { onRead: (after) => setSent((sent) => sent && { ...sent, after }) },
    );
    if (!ok) setSent(undefined);
  };
  const leave = () => {
    if (!typed.current || text === saved || errors.length > 0 || removes || saving) return;
    void save();
  };
  const leaveRef = useRef(leave);
  leaveRef.current = leave;
  // The window closed is leaving too (another file is, where the file is chosen).
  useEffect(() => () => leaveRef.current(), []);
  const state =
    text === saved && sent?.file !== file
      ? "Saved"
      : saving
        ? "Saving…"
        : errors.length
          ? "Not saved: fix the problems first"
          : !isCurrent
            ? "Review the draft before saving"
            : removes
              ? "Not saved: it removes a field, so Save asks first"
              : typed.current
                ? "Edited: it saves when you leave the editor"
                : "Edited earlier: Save to keep it, or keep typing";
  // "What goes here?": the editor's list of what can be written at the cursor, for a phone,
  // which has no Ctrl-Space.
  const [ask, setAsk] = useState(0);
  // The creation wizard, opened from the editor's suggestions.
  const [wizard, setWizard] = useState<WizardKind>();
  // "What goes here?" with nothing to offer says so for a moment, instead of doing nothing.
  const [nothing, setNothing] = useState(false);
  useEffect(() => {
    if (!nothing) return;
    const gone = setTimeout(() => setNothing(false), 4000);
    return () => clearTimeout(gone);
  }, [nothing]);
  // The first time the editor opens in this browser: how to ask it what fits.
  const [hint, setHint] = useState(() => {
    try {
      return localStorage.getItem("smithable:editor-hint") !== "seen";
    } catch {
      return false;
    }
  });
  const hintSeen = () => {
    setHint(false);
    try {
      localStorage.setItem("smithable:editor-hint", "seen");
    } catch {}
  };
  return (
    <div className="flex h-full min-w-0 flex-col">
      {/* In a narrow column the toolbar wraps onto a second line, never a word per line. */}
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-line px-2 py-1.5 text-xs">
        <Select
          aria-label="File"
          value={file}
          onChange={(e) => {
            leave();
            setFile(e.target.value as EditableFile);
          }}
          className="text-xs"
          options={offered.map((f) => [
            f,
            drafts[f] !== undefined &&
            drafts[f]?.text !== formatted(project.files[EDITABLE_FILES[f]] ?? emptyFile(f) ?? "")
              ? `${f} (edited)`
              : f,
          ])}
        />
        {/* How the open file is written: its part of the spec reference, as Help opens. */}
        <a
          href={FILE_DOCS[file]}
          target="_blank"
          rel="noreferrer"
          className="shrink-0 whitespace-nowrap text-xs text-muted hover:underline"
        >
          How this file is written
        </a>
        {project.files[EDITABLE_FILES[file]] === undefined && (
          <span className="text-quiet">Not in the project yet: saving adds it.</span>
        )}
        {/* "What goes here?" is a question mark (Johan, A 204): the editor's list at the cursor,
            and a card saying what it is, with Ctrl-Space. */}
        <span className="ml-auto">
          <HelpMark topic="code" onOpen={() => setAsk((n) => n + 1)} />
        </span>
      </div>
      {nothing && (
        <p role="status" className="border-b border-line bg-subtle px-2 py-1 text-xs text-muted">
          Nothing to suggest at the cursor: put it on a new line where a key goes, or after a key
          and a space.
        </p>
      )}
      {hint && (
        <p
          role="status"
          className="flex flex-wrap items-center gap-x-2 border-b border-line bg-subtle px-2 py-1 text-xs text-muted"
        >
          <span>
            Ctrl-Space (⌃Space on a Mac) lists what fits where the cursor is, and the question mark
            above does the same.
          </span>
          <Button variant="ghost" className="h-6 whitespace-nowrap text-xs" onClick={hintSeen}>
            Got it
          </Button>
        </p>
      )}
      {/* Look holds themes; Layout holds page presentation. The file remains editable. */}
      {file === "smithable.ux.yml" && (
        <p className="flex flex-wrap items-center gap-x-2 border-b border-line bg-subtle px-2 py-1 text-xs text-muted">
          <span>
            Themes and colours have controls in Look. Columns, forms and page sections are in No
            code's Layout tab. Edit here for other settings, or to change a lot at once. Ctrl-Space
            lists what fits.
          </span>
          <Button variant="ghost" className="h-6 whitespace-nowrap text-xs" onClick={onLook}>
            Open Look
          </Button>
        </p>
      )}
      {wizard && (
        <Wizard
          kind={wizard}
          run={run}
          words={(op, args) =>
            spec.ir ? describeChange(op, args, spec.ir, spec.content) : undefined
          }
          models={spec.ir?.models ?? []}
          onClose={() => setWizard(undefined)}
        />
      )}
      {!fresh ? (
        <p className="flex-1 p-3 text-xs text-quiet">Opening the editor…</p>
      ) : (
        <Suspense fallback={<p className="flex-1 p-3 text-xs text-quiet">Opening the editor…</p>}>
          <SpecText
            key={file}
            label={file}
            value={text}
            onChange={(next) => {
              typed.current = true;
              setText(next);
            }}
            onLeave={leave}
            onWizard={setWizard}
            problems={shown.filter((d) => d.file === file)}
            select={jump?.file === file ? select : undefined}
            kept={`smithable:editor:${project.name}:${file}`}
            assist
            ask={ask}
            onNothing={() => setNothing(true)}
            known={{
              ...(roles ? { roles } : {}),
              spec: drafts["smithable.yml"]?.text ?? project.files.spec ?? "",
              themes: project.ownThemes.map((t) => t.name),
            }}
          />
        </Suspense>
      )}
      {edited && !isCurrent && saved !== text && sent?.file !== file && (
        <p
          role="status"
          className="flex items-center gap-2 border-t border-amber-200 bg-amber-50 p-2 text-xs"
        >
          {saved !== base ? (
            <>
              {file} changed on disk while you were editing.
              <Button variant="ghost" onClick={dropEdits}>
                Use the file on disk
              </Button>
            </>
          ) : (
            <>
              Review this draft against the current project before saving.
              {project.revision && draft && (
                <Button
                  variant="ghost"
                  onClick={() =>
                    setDrafts((drafts) => ({
                      ...drafts,
                      [file]: {
                        ...draft,
                        revision: project.revision,
                        lookProject: project.lookProject,
                      },
                    }))
                  }
                >
                  Use current revision
                </Button>
              )}
            </>
          )}
        </p>
      )}
      {/* The problems under the editor, a few lines high and scrolling, so they never push the
          editor out of sight; the buttons on their own line, so a narrow column does not
          squeeze the list to a word a line. Problems first; then notes, advice the app is fine
          without (docs/design/advice.md). */}
      <div data-guide="problems" className="space-y-2 border-t border-line p-2">
        <ul
          aria-label="Problems"
          aria-live="polite"
          className="max-h-24 space-y-0.5 overflow-y-auto text-xs"
        >
          {problems.length === 0 ? (
            <li className="text-green-700">No problems.</li>
          ) : (
            // Keyed by the message too: the YAML parser gives two problems with one place and
            // code, and alike keys left rows behind beside "No problems." (one said twice is
            // shown once).
            [...new Map(problems.map((d) => [problemKey(d), d])).entries()]
              .slice(0, 20)
              .map(([key, d]) => (
                <li
                  key={key}
                  className={d.severity === "error" ? "text-red-700" : "text-amber-700"}
                >
                  {d.file === file ? "Line" : `${d.file} line`} {d.line}: {d.message}
                </li>
              ))
          )}
        </ul>
        {notes.length > 0 && (
          <ul
            aria-label="Worth considering"
            className="max-h-16 space-y-0.5 overflow-y-auto text-xs"
          >
            {notes.slice(0, 3).map((d) => (
              <li
                key={`${d.file}:${d.line}:${d.column}:${d.code}`}
                className="flex items-baseline gap-2 text-sky-700"
              >
                <span>
                  Worth considering, {d.file === file ? "line" : `${d.file} line`} {d.line}:{" "}
                  {d.message}
                </span>
                {/* Its fix through the operation path, as any change: checked, undoable. */}
                {d.fix && (
                  <Button
                    variant="ghost"
                    className="h-5 shrink-0 px-1 text-xs"
                    disabled={text !== saved}
                    title={text !== saved ? "Save or discard your edits first" : undefined}
                    onClick={() => d.fix && void run(d.fix.op, d.fix.args)}
                  >
                    Apply
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
        <div className="flex flex-wrap items-center justify-end gap-2">
          {/* A mistaken edit, or one that cannot be saved, is dropped for the file as saved. */}
          <Button
            variant="ghost"
            disabled={text === saved}
            onClick={() => {
              if (confirm(`Discard your edits to ${file}?`)) dropEdits();
            }}
          >
            Discard
          </Button>
          <span aria-live="polite" className="self-center text-xs text-quiet">
            {state}
          </span>
          <Button
            disabled={errors.length > 0 || text === saved || saving || !isCurrent}
            onClick={() => void save()}
          >
            Save
          </Button>
        </div>
      </div>
    </div>
  );
}

/** A file as the editor shows it: formatted (studio-v3.md §7), or as it is when it cannot be. */
function formatted(text: string): string {
  try {
    return formatSpec(text);
  } catch {
    return text;
  }
}

/** A problem's place and words: two alike are one. */
const problemKey = (d: { file: string; line: number; column: number; message: string }) =>
  `${d.file}:${d.line}:${d.column}:${d.message}`;

/** Where a file's unsaved edit is kept for the session: its text and the file as it was. */
const draftKey = (app: string, file: EditableFile) => `smithable:draft:${app}:${file}`;

interface SpecDraft {
  text: string;
  base: string;
  revision?: string;
  lookProject?: string;
}

/** A file's text on its way to be saved. */
interface SentText {
  file: EditableFile;
  /** The text as typed, and as sent: formatted. */
  text: string;
  out: string;
  /** Once accepted: the first project read that has it. */
  after?: number;
}

/**
 * What is left of a file's draft once its save is in the project. The text sent is dropped, and the
 * editor shows the file as saved. Text typed on meanwhile is kept, begun on the saved file now, so
 * it can be saved in turn; but not over a file that holds something else than was sent, which stays
 * a change on disk to be looked at.
 */
export function afterSave(
  draft: SpecDraft | undefined,
  sent: Pick<SentText, "text" | "out">,
  now: { saved: string; revision?: string; lookProject?: string },
): SpecDraft | undefined {
  if (!draft || draft.text === sent.text || draft.text === now.saved) return undefined;
  if (now.saved !== formatted(sent.out)) return draft;
  return {
    text: draft.text,
    base: now.saved,
    revision: now.revision,
    lookProject: now.lookProject,
  };
}

/** What the editor shows over the saved file: an unsaved edit stays, with the file it began on. */
export const draftOver = (
  draft: Pick<SpecDraft, "text" | "base"> | undefined,
  saved: string,
): { text: string; base: string } => ({ text: draft?.text ?? saved, base: draft?.base ?? saved });

/** Older drafts with text and a base are kept and need an explicit revision before saving. */
function keptDrafts(app: string): Partial<Record<EditableFile, SpecDraft>> {
  const kept: Partial<Record<EditableFile, SpecDraft>> = {};
  for (const f of Object.keys(EDITABLE_FILES) as EditableFile[]) {
    try {
      const value = JSON.parse(
        sessionStorage.getItem(draftKey(app, f)) ?? "null",
      ) as SpecDraft | null;
      if (typeof value?.text === "string" && typeof value.base === "string") kept[f] = value;
    } catch {}
  }
  return kept;
}

/**
 * Where a text is kept in smithable.content.yml, by its dot-separated place
 * ("pages.home.hero.title"): its value, or the nearest key on the way to it when the text is
 * not written there (a wording derived from names), so the line to add it under is shown.
 */
export function contentRange(text: string, path: string): [number, number] | undefined {
  let node: Node | null | undefined = parseDocument(text).contents;
  let found: [number, number] | undefined;
  for (const part of path.split(".")) {
    if (isMap(node)) {
      const pair = node.items.find((p) => isScalar(p.key) && String(p.key.value) === part);
      if (!pair) break;
      const key = pair.key as Node;
      if (key.range) found = [key.range[0], key.range[1]];
      node = pair.value as Node | null;
    } else if (isSeq(node)) {
      node = node.items[Number(part)] as Node | undefined;
    } else break;
    if (node?.range && isScalar(node)) found = [node.range[0], node.range[1]];
  }
  return found;
}

export function specRange(text: string, concept: string): [number, number] | undefined {
  const [kind = "", rest = ""] = concept.split(":");
  const [name = "", field] = rest.split(".");
  const section = {
    model: "models",
    field: "models",
    page: "pages",
    action: "actions",
    outgoing: "outgoing",
    query: "queries",
  }[kind];
  if (!section) return;
  const lines = text.split("\n");
  const offset = (i: number) => lines.slice(0, i).reduce((n, l) => n + l.length + 1, 0);
  const start = lines.indexOf(`${section}:`);
  if (start < 0) return;
  const at = lines.findIndex((l, i) => i > start && new RegExp(`^ {2}${name}:`).test(l));
  if (at < 0) return;
  let end = at + 1;
  while (end < lines.length && /^( {3,}|\s*$)/.test(lines[end] ?? "")) end++;
  if (!field) return [offset(at), offset(at) + (lines[at]?.length ?? 0)];
  const line = lines.findIndex(
    (l, i) => i > at && i < end && new RegExp(`^ {4,}${field}:`).test(l),
  );
  return line < 0 ? undefined : [offset(line), offset(line) + (lines[line]?.length ?? 0)];
}
