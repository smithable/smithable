// The sample users (docs/design/sample-users.md §6): people of the sample data who use the app by
// themselves in the preview. Who they are, what they did and the app's answers, with run, pause
// and step, and Follow, which opens the preview signed in as one of them. A panel beside the
// preview, not over it: the point is to watch the app while they act.
import { type AuthIR, PEOPLE_MAX, personaFor, sampleRoles } from "@smithable/core";
import { useEffect, useRef, useState } from "react";
import { api, type PeopleState } from "./api";
import { useCodeModeOn } from "./code-jump";
import { plainRefusal } from "./refusal";
import { Button, cx, DialogHeader, Input, Select } from "./ui";

type PersonDraft = { name: string; role: string; persona: string };

export function PeoplePanel({
  state,
  auth,
  onState,
  onFollow,
  followed,
  onClose,
}: {
  state?: PeopleState;
  /** smithable.auth.yml as parsed: the roles a sample user may have, and their descriptions. */
  auth?: AuthIR;
  onState: (state: PeopleState) => void;
  /** Opens the preview signed in as this sample user. */
  onFollow: (id: string) => void;
  /** The sample user the preview is signed in as by Follow. */
  followed?: string;
  onClose: () => void;
}) {
  const codeMode = useCodeModeOn();
  const dialog = useRef<HTMLDialogElement>(null);
  const discard = useRef<HTMLDialogElement>(null);
  const [draft, setDraft] = useState<PersonDraft>(() => {
    const role = sampleRoles(auth).find((role) => role !== "visitor") ?? "visitor";
    return { name: "", role, persona: personaFor(role, auth) };
  });
  const cleanDraft = useRef(draft);
  const writing = useRef(false);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<string>();
  const requestClose = () => {
    if (writing.current || discard.current?.open) return;
    if (
      draft.name ||
      draft.role !== cleanDraft.current.role ||
      draft.persona !== cleanDraft.current.persona
    ) {
      discard.current?.showModal();
    } else {
      dialog.current?.close();
    }
  };

  const mutate = async (write: () => Promise<boolean>) => {
    if (writing.current) return false;
    writing.current = true;
    setPending(true);
    setFailure(undefined);
    try {
      return await write();
    } catch (error) {
      setFailure((error as Error).message);
      return false;
    } finally {
      writing.current = false;
      setPending(false);
    }
  };

  useEffect(() => {
    dialog.current?.show();
    api.people().then(onState, () => {});
  }, [onState]);
  const act = (what: "run" | "fast" | "everything" | "pause" | "step" | "clear") =>
    mutate(async () => {
      onState(await api.peopleDo(what, what === "step" ? mode : undefined));
      return true;
    });
  // Sensible, or trying everything (sample-users.md §3a); the run's own mode while one is under way.
  const [chosen, setChosen] = useState<"sensible" | "everything">("sensible");
  const mode = state?.running ? state.mode : chosen;
  // Back to sensible from a fast run stays fast: no model is asked unless it was before.
  const run = (next = mode) =>
    act(next === "everything" ? "everything" : state?.running && state.fast ? "fast" : "run");
  const feed = [...(state?.feed ?? [])].reverse();
  // Adding and removing are changes to samples/people.yml, through the operations like any other.
  const change = (name: string, args: Record<string, unknown>) =>
    mutate(async () => {
      const result = await api.operation(name, args);
      if (!result.ok) {
        setFailure(plainRefusal(result));
        return false;
      }
      // A failed refresh must not turn a successful write into a retry of the operation.
      await api
        .people()
        .then(onState, () => setFailure("Saved. Sample users could not be refreshed."));
      if (result.recovered) setFailure(result.recovered);
      return true;
    });
  const add = async () => {
    const { name, role, persona } = draft;
    if (
      !(await change("addSampleUser", {
        name: name.trim(),
        role,
        ...(persona.trim() ? { persona: persona.trim() } : {}),
      }))
    )
      return false;
    cleanDraft.current = { ...draft, name: "" };
    setDraft(cleanDraft.current);
    return true;
  };
  return (
    <dialog
      ref={dialog}
      aria-label="Sample users"
      onClose={onClose}
      onCancel={(event) => {
        event.preventDefault();
        requestClose();
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.defaultPrevented || discard.current?.open) return;
        event.preventDefault();
        event.stopPropagation();
        requestClose();
      }}
      className="fixed right-4 bottom-4 left-auto top-auto z-50 m-0 flex max-h-[70vh] w-[min(26rem,94vw)] flex-col rounded-lg border border-line bg-panel p-0 text-fg shadow-xl"
    >
      <DialogHeader
        title="Sample users"
        titleClassName="text-sm font-semibold"
        closeLabel="Close sample users"
        onClose={requestClose}
        disabled={pending}
      />
      <div className="min-h-0 space-y-3 overflow-auto p-3 text-sm">
        <p className="text-muted">
          People of the sample data who use the app by themselves, each at their own pace, through
          its own pages and rules. Only in this preview, never in the published app.
        </p>
        {state && state.people.length === 0 && !state.stopped && (
          <p>
            No sample users yet. Add one here, or tell Smith "add three customers who book over the
            week".
          </p>
        )}
        {pending && <p role="status">Saving sample users…</p>}
        {state?.stopped && (
          <p role="status" className="text-amber-800">
            {state.stopped}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2">
          {state?.running ? (
            <Button disabled={pending} onClick={() => void act("pause")}>
              Pause
            </Button>
          ) : (
            <Button disabled={pending} onClick={() => void run()}>
              Let them run
            </Button>
          )}
          <Button
            variant="ghost"
            onClick={() => void act("step")}
            disabled={pending || state?.running}
          >
            One move
          </Button>
          <Button
            variant="ghost"
            title="Moves picked at random, one after another, without a model: a quick test"
            onClick={() => void act("fast")}
            disabled={pending || (state?.running && state.fast)}
          >
            Fast
          </Button>
          <select
            aria-label="How they act"
            className="h-7 rounded border border-line bg-panel px-1 text-xs"
            title="Sensible: each does what makes sense next. Try everything: every move with every value the rules allow and forbid, to find faults."
            value={mode}
            disabled={pending}
            onChange={(e) => {
              const next = e.target.value as "sensible" | "everything";
              setChosen(next);
              // Switched while they run: the run goes on in the new mode.
              if (state?.running) void run(next);
            }}
          >
            <option value="sensible">Sensible</option>
            <option value="everything">Try everything</option>
          </select>
          <span className="ml-auto text-xs text-muted">
            {state?.moves ?? 0} moves
            {state && state.cost > 0 ? ` · ${state.cost.toFixed(3)} ${state.currency}` : ""}
          </span>
        </div>
        {state?.coverage && (
          <p role="status" className="text-xs">
            Tried {state.coverage.tried} of {state.coverage.of} ways to use it:{" "}
            {state.coverage.passes} as the rules say, {state.coverage.findings}{" "}
            {state.coverage.findings === 1 ? "fault" : "faults"}.
          </p>
        )}
        {state && state.people.length > 0 && (
          <ul className="space-y-2">
            {state.people.map((p) => (
              <li key={p.id} className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  <p className="font-medium">
                    {p.name} <span className="font-normal text-muted">· {p.role}</span>
                  </p>
                  <p className="truncate text-xs text-muted" title={p.persona}>
                    {p.last ?? p.persona}
                  </p>
                </div>
                {p.id !== "visitor" && (
                  <Button
                    variant="ghost"
                    aria-pressed={p.id === followed}
                    title={
                      p.id === followed
                        ? `The preview is signed in as ${p.name}. Click to open its start page as ${p.name} again.`
                        : `Open the preview signed in as ${p.name}`
                    }
                    className={cx("h-6", p.id === followed && "bg-accent-soft")}
                    onClick={() => onFollow(p.id)}
                  >
                    {p.id === followed ? "Following" : "Follow"}
                  </Button>
                )}
                <Button
                  variant="ghost"
                  className="h-6"
                  title={`Remove ${p.name} from the sample users`}
                  disabled={pending || state.running}
                  onClick={() => void change("removeSampleUser", { name: p.name })}
                >
                  Remove
                </Button>
              </li>
            ))}
          </ul>
        )}
        {failure && (
          <p role="alert" className="text-red-700">
            {failure}
          </p>
        )}
        {state && state.people.length < PEOPLE_MAX && !state.running && (
          <AddPerson auth={auth} draft={draft} onDraft={setDraft} onAdd={add} pending={pending} />
        )}
        {feed.length > 0 && (
          <div className="space-y-1">
            <div className="flex items-center">
              <h3 className="flex-1 text-xs font-semibold text-muted uppercase">What they did</h3>
              <Button
                variant="ghost"
                className="h-6"
                disabled={pending}
                onClick={() => void act("clear")}
              >
                Clear
              </Button>
            </div>
            <ol aria-label="What they did" className="space-y-1">
              {feed.map((l) => (
                <li
                  key={l.n}
                  data-outcome={l.outcome}
                  className={cx(
                    "rounded px-2 py-1",
                    l.outcome === "refused" && "bg-amber-50 text-amber-950",
                    l.outcome === "finding" && "bg-red-50 text-red-900",
                    l.outcome === "miss" && "text-muted",
                  )}
                >
                  <span className="text-xs text-muted">{time(l.at)}</span> <b>{l.who}</b>: {l.text}
                  {l.why && <span className="text-muted"> ({l.why})</span>}
                  {l.message && (
                    <span className="block text-xs">
                      {l.outcome === "refused"
                        ? `Refused: ${l.message}`
                        : l.outcome === "finding"
                          ? `The app failed: ${l.message}${codeMode && l.seed !== undefined ? ` (seed ${l.seed})` : ""}`
                          : l.message}
                    </span>
                  )}
                </li>
              ))}
            </ol>
          </div>
        )}
      </div>
      <dialog
        ref={discard}
        aria-label="Discard sample user draft?"
        onCancel={(event) => event.stopPropagation()}
        onClose={(event) => event.stopPropagation()}
        className="m-auto w-[min(24rem,92vw)] rounded-lg bg-panel p-0 text-fg shadow-xl backdrop:bg-black/40"
      >
        <DialogHeader
          title="Discard sample user draft?"
          closeLabel="Close discard confirmation"
          onClose={() => discard.current?.close()}
        />
        <div className="flex flex-wrap justify-end gap-2 p-4">
          <Button variant="ghost" onClick={() => discard.current?.close()}>
            Keep editing
          </Button>
          <Button
            onClick={() => {
              discard.current?.close();
              dialog.current?.close();
            }}
          >
            Discard changes
          </Button>
        </div>
      </dialog>
    </dialog>
  );
}

const time = (at: string) =>
  new Date(at).toLocaleTimeString(undefined, {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });

/** One more sample user: a name, a role, and a persona, suggested from the role. */
function AddPerson({
  auth,
  draft,
  onDraft,
  onAdd,
  pending,
}: {
  auth?: AuthIR;
  draft: PersonDraft;
  onDraft: (draft: PersonDraft) => void;
  onAdd: () => Promise<boolean>;
  pending: boolean;
}) {
  const roles = sampleRoles(auth);
  const { name, role, persona } = draft;
  const [open, setOpen] = useState(false);
  if (!open)
    return (
      <Button variant="ghost" disabled={pending} onClick={() => setOpen(true)}>
        Add a sample user
      </Button>
    );
  return (
    <form
      aria-label="Add a sample user"
      className="space-y-2 rounded border border-line p-2"
      onSubmit={async (e) => {
        e.preventDefault();
        // An empty persona is the role's own description, as the operation gives it.
        if (await onAdd()) setOpen(false);
      }}
    >
      <Input
        aria-label="Name"
        placeholder="Name"
        required
        value={name}
        disabled={pending}
        onChange={(e) => onDraft({ ...draft, name: e.target.value })}
      />
      <Select
        aria-label="Role"
        value={role}
        options={roles}
        disabled={pending}
        onChange={(e) => {
          // The persona follows the role until it is written by hand.
          const nextRole = e.target.value;
          onDraft({
            ...draft,
            role: nextRole,
            persona: persona === personaFor(role, auth) ? personaFor(nextRole, auth) : persona,
          });
        }}
      />
      <Input
        aria-label="Persona"
        placeholder="Who they are and what they do, in a sentence"
        value={persona}
        disabled={pending}
        onChange={(e) => onDraft({ ...draft, persona: e.target.value })}
      />
      <div className="flex gap-2">
        <Button type="submit" disabled={pending}>
          Add
        </Button>
        <Button variant="ghost" type="button" disabled={pending} onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
