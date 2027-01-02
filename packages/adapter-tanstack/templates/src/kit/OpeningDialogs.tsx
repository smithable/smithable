// Smithable app kit: the opening sign's dialogs. A press asks for how long and what customers read;
// Customize has the message, the hours or by hand, and closings ahead (docs/design/order-opening.md).
import { Plus } from "lucide-react";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { Button } from "#/components/ui/button";
import { Label, Textarea } from "#/components/ui/input";
import { cn } from "#/lib/utils";
import { Dialog, DiscardDialog } from "./Dialog";
import { closeDialog } from "./dialog-requests";
import { FieldInput } from "./FieldInput";
import { focusAfter } from "./focus";
import { fromInput } from "./format";
import type { Hours } from "./hours";
import type { AppUi, FieldUi } from "./model";
import { LENGTHS, type Length, type Press } from "./opening-staff";
import { hoursText, lengthText, type Opened, planText } from "./opening-text";
import { refusalText } from "./refusal";
import { orderTime, timeBeside } from "./time-text";
import { w } from "./words";

interface Shared {
  now: Opened;
  hours?: Hours;
  app: AppUi;
  press: (asked: Press[]) => Promise<Opened | null>;
  onClose: () => void;
}

/** The window the sign's questions stand in: one form, its press, and what was refused. */
function Asking({
  title,
  lead,
  submit,
  changed,
  onSubmit,
  onBack,
  onClose,
  children,
}: {
  title: string;
  lead?: ReactNode;
  submit: string;
  /** Something is written that closing would lose. */
  changed: boolean;
  /** True keeps the window open: there is more to do in it. */
  onSubmit: () => Promise<unknown>;
  /** Cancel leads back here instead of out. */
  onBack?: () => void;
  onClose: () => void;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string>();
  const [discard, setDiscard] = useState(false);
  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
  }, []);
  const close = () => closeDialog(dialog.current);
  const dismiss = () => {
    if (busy) return;
    if (changed) setDiscard(true);
    else close();
  };
  return (
    <Dialog
      ref={dialog}
      data-part="opening"
      aria-label={title}
      heading={<h2 className="text-lg">{title}</h2>}
      onClose={onClose}
      onDismiss={dismiss}
      pending={busy}
      protectedDraft={changed}
      className="m-auto w-[calc(100%-2.5rem)] max-w-lg border bg-card p-0 text-card-foreground backdrop:bg-black/50 max-sm:mx-0 max-sm:mb-0 max-sm:w-full max-sm:max-w-none max-sm:rounded-b-none"
    >
      <form
        method="post"
        className="space-y-5"
        onSubmit={async (event) => {
          event.preventDefault();
          setBusy(true);
          setFailure(undefined);
          try {
            if ((await onSubmit()) !== true) close();
          } catch (error) {
            setFailure(refusalText(error, w.tryAgain, { changes: true }));
          }
          setBusy(false);
        }}
      >
        {lead && <div className="text-sm text-muted-foreground">{lead}</div>}
        {children}
        {failure && (
          <p role="alert" className="text-sm text-destructive">
            {failure}
          </p>
        )}
        <div className="flex justify-end gap-2 max-sm:*:flex-1">
          <Button type="button" variant="outline" disabled={busy} onClick={onBack ?? dismiss}>
            {w.cancel}
          </Button>
          <Button type="submit" disabled={busy}>
            {busy ? w.saving : submit}
          </Button>
        </div>
      </form>
      {discard && <DiscardDialog onStay={() => setDiscard(false)} onDiscard={close} />}
    </Dialog>
  );
}

/** One question with its answers under one another, each with what follows from it. */
function Choices<V extends string>({
  legend,
  value,
  options,
  onChange,
}: {
  legend: string;
  value: V;
  options: { value: V; label: string; help?: string }[];
  onChange: (value: V) => void;
}) {
  const name = useId();
  return (
    <fieldset>
      <legend className="mb-1.5 text-sm font-semibold">{legend}</legend>
      <div className="divide-y divide-divider rounded-md border">
        {options.map((o) => (
          <label
            key={o.value}
            className="grid cursor-pointer grid-cols-[auto_minmax(0,1fr)] gap-x-3 px-3 py-2.5 hover:bg-hover has-checked:bg-muted"
          >
            <input
              type="radio"
              name={name}
              value={o.value}
              checked={value === o.value}
              onChange={() => onChange(o.value)}
              className="mt-0.5 size-4.5 accent-primary"
            />
            <span>
              {o.label}
              {o.help && <span className="block text-sm text-muted-foreground">{o.help}</span>}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function Message({
  value,
  help,
  onChange,
}: {
  value: string;
  help: string;
  onChange: (value: string) => void;
}) {
  const id = useId();
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{w.opening.message}</Label>
      <Textarea
        id={id}
        rows={2}
        maxLength={1000}
        value={value}
        aria-describedby={`${id}help`}
        className="min-h-16"
        onChange={(e) => onChange(e.target.value)}
      />
      <p id={`${id}help`} className="text-sm text-muted-foreground">
        {help}
      </p>
    </div>
  );
}

/** The other side of the sign was pressed: for how long, and what customers read. */
export function PressDialog({ now, app, press, onClose }: Shared) {
  const { asOf, next, hand, begins, decision, standing } = now;
  const words = w.opening;
  const zone = app.timeZone;
  const to = now.open ? "closed" : "open";
  const [length, setLength] = useState<Length>(
    "hours" in next ? "hours" : to === "open" || hand ? "always" : "today",
  );
  const [note, setNote] = useState("");
  const labels = {
    hours: words.untilHours,
    today: words.restOfToday,
    day: words.untilTomorrow,
    always: to === "open" ? words.untilIClose : words.untilIOpen,
  };
  const time = (of: string) => timeBeside(of, asOf, zone);
  return (
    <Asking
      title={to === "open" ? words.openUpNow : words.close}
      lead={
        to === "closed" ? (
          words.closeHelp
        ) : (
          <>
            {begins && (
              <p>
                {words.hoursBegin(
                  time(asOf).time,
                  time(begins).day === "today"
                    ? words.atTime(time(begins).time)
                    : orderTime(begins, asOf, zone),
                )}
              </p>
            )}
            {decision?.until && <p>{words.endsClosing(orderTime(decision.until, asOf, zone))}</p>}
          </>
        )
      }
      submit={to === "open" ? words.openUp : words.close}
      changed={Boolean(note.trim())}
      onSubmit={() => press([{ to, length, note }])}
      onClose={onClose}
    >
      <Choices
        legend={words.howLong}
        value={length}
        options={LENGTHS.filter((of) => of in next).map((of) => ({
          value: of,
          label: labels[of],
          help: lengthText(now, of, zone),
        }))}
        onChange={setLength}
      />
      <Message
        value={note}
        help={
          standing
            ? words.messageStands(standing)
            : to === "closed"
              ? words.messageWhenClosed
              : words.messageWhenOpen
        }
        onChange={setNote}
      />
    </Asking>
  );
}

const moment = (name: string, label: string): FieldUi => ({
  name,
  label,
  kind: "datetime",
  required: true,
});

/** Customize: the message, the opening hours or by hand, and the closings that lie ahead. */
export function CustomizeDialog({ now, hours, app, press, onClose }: Shared) {
  const words = w.opening;
  const [step, setStep] = useState<"all" | "plan">("all");
  const [note, setNote] = useState(now.note ?? "");
  const [hand, setHand] = useState(now.hand);
  const [open, setOpen] = useState(now.open);
  const turned = hand !== now.hand || (hand && open !== now.open);
  // A decision's own text goes with it: what was not written anew follows the choice.
  const choose = (toHand: boolean, toOpen: boolean) => {
    const text = (turns: boolean) => (turns ? now.standing : now.note) ?? "";
    const turns = toHand !== now.hand || (toHand && toOpen !== now.open);
    if (note === text(turned)) setNote(text(turns));
    setHand(toHand);
    setOpen(toOpen);
  };
  const save = () => {
    const asked: Press[] = turned
      ? [hand ? { to: open ? "open" : "closed", length: "always", note } : { to: "hours" }]
      : [];
    if (turned || note.trim() !== (now.note ?? "")) asked.push({ to: "message", note });
    return asked.length ? press(asked) : Promise.resolve();
  };
  if (step === "plan")
    return (
      <PlanDialog
        key="plan"
        app={app}
        press={press}
        onClose={onClose}
        onBack={() => setStep("all")}
      />
    );
  return (
    <Asking
      key="all"
      title={words.title}
      submit={words.save}
      changed={turned || note.trim() !== (now.note ?? "")}
      onSubmit={save}
      onClose={onClose}
    >
      <Message value={note} help={words.messageAlways} onChange={setNote} />
      {hours && (
        <Choices
          legend={words.ways}
          value={hand ? "hand" : "hours"}
          options={[
            { value: "hours", label: words.wayHours, help: words.wayHoursHelp(hoursText(hours)) },
            { value: "hand", label: words.wayHand, help: words.wayHandHelp },
          ]}
          onChange={(way) => choose(way === "hand", open)}
        />
      )}
      {hours && hand && (
        <Choices
          legend={words.now}
          value={open ? "open" : "closed"}
          options={[
            { value: "open", label: words.open },
            { value: "closed", label: words.closed },
          ]}
          onChange={(side) => choose(true, side === "open")}
        />
      )}
      <Plans now={now} app={app} press={press} onAdd={() => setStep("plan")} />
    </Asking>
  );
}

/** The closings ahead: each is taken away at once, and one more is added in its own step. */
function Plans({
  now,
  app,
  press,
  onAdd,
}: Pick<Shared, "now" | "app" | "press"> & { onAdd: () => void }) {
  const words = w.opening;
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string>();
  const add = useRef<HTMLButtonElement>(null);
  const remove = async (id: number) => {
    setBusy(true);
    setFailure(undefined);
    try {
      await press([{ to: "unplan", id }]);
      focusAfter(() => add.current);
    } catch (error) {
      setFailure(refusalText(error, w.tryAgain, { changes: true }));
    }
    setBusy(false);
  };
  return (
    <fieldset>
      <legend className="mb-1.5 text-sm font-semibold">{words.plans}</legend>
      {now.plans.length > 0 && (
        <ul className="mb-2 divide-y divide-divider rounded-md border">
          {now.plans.map((plan) => {
            const when = planText(plan, app.timeZone);
            return (
              <li key={plan.id} className="flex items-center justify-between gap-3 px-3 py-2">
                <span className="min-w-0 wrap-break-word">
                  {when}
                  {plan.note && (
                    <span className="block text-sm text-muted-foreground">“{plan.note}”</span>
                  )}
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  aria-label={words.removePlan(when)}
                  disabled={busy}
                  onClick={() => remove(plan.id)}
                >
                  {w.remove}
                </Button>
              </li>
            );
          })}
        </ul>
      )}
      {failure && (
        <p role="alert" className="mb-2 text-sm text-destructive">
          {failure}
        </p>
      )}
      <Button ref={add} type="button" variant="outline" disabled={busy} onClick={onAdd}>
        <Plus aria-hidden />
        {words.addPlan}
      </Button>
    </fieldset>
  );
}

/** A closing that lies ahead: when orders close, when they open again, and what customers read then. */
function PlanDialog({
  app,
  press,
  onClose,
  onBack,
}: Pick<Shared, "app" | "press" | "onClose"> & { onBack: () => void }) {
  const words = w.opening;
  const id = useId();
  const [times, setTimes] = useState({ from: "", until: "" });
  const [note, setNote] = useState("");
  const [wrong, setWrong] = useState(false);
  const fields = [moment("from", words.planFrom), moment("until", words.planUntil)];
  const add = async () => {
    const [from, until] = fields.map(
      (f) => fromInput(f, times[f.name as "from"], app.timeZone) as Date | null,
    );
    const fits = from && until && +from > Date.now() && +until > +from;
    setWrong(!fits);
    if (fits) {
      await press([{ to: "plan", from, until, note }]);
      onBack();
    }
    return true;
  };
  return (
    <Asking
      title={words.addPlan}
      lead={words.addPlanHelp}
      submit={words.add}
      changed={Boolean(times.from || times.until || note.trim())}
      onSubmit={add}
      onBack={onBack}
      onClose={onClose}
    >
      <div>
        <div className="grid gap-3 sm:grid-cols-2">
          {fields.map((f) => (
            <div key={f.name} className="space-y-1.5">
              <Label htmlFor={`${id}${f.name}`}>{f.label}</Label>
              <FieldInput
                field={f}
                id={`${id}${f.name}`}
                value={times[f.name as "from"]}
                required
                invalid={wrong}
                describedBy={`${id}help`}
                timeZone={app.timeZone}
                onChange={(value) => {
                  setWrong(false);
                  setTimes((t) => ({ ...t, [f.name]: String(value) }));
                }}
              />
            </div>
          ))}
        </div>
        <p
          id={`${id}help`}
          role={wrong ? "alert" : undefined}
          className={cn("mt-1.5 text-sm", wrong ? "text-destructive" : "text-muted-foreground")}
        >
          {wrong ? words.planWrong : words.planHelp}
        </p>
      </div>
      <Message value={note} help={words.messagePlanned} onChange={setNote} />
    </Asking>
  );
}
