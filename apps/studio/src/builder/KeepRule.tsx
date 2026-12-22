import {
  forecastKept,
  humanize,
  isConfirmed,
  keptFingerprint,
  keptRoles,
  missingWords,
} from "@smithable/core";
import { useId, useState } from "react";
import { Button, Input, Select } from "../ui";
import type { Run } from "./ChangeForms";
import {
  type App,
  aboutOf,
  againQuestions,
  firstQuestions,
  keepChange,
  keptRules,
  leaving,
  notKeepable,
  type Question,
  questionText,
  ruleName,
  sentenceOf,
  turnedQuestions,
  who,
} from "./keep-rule";
import { usePendingEdit } from "./pending-edit";

/**
 * "Keep checking this" beside a deadline (docs/design/keep-checking.md §2). The owner answers
 * before anything is said of what the app does; what the run finds is told in the change's line.
 */
export function KeepRule({
  model,
  kept,
  app,
  hosted = false,
  run,
}: {
  model: string;
  /** smithable.kept.yml as it is. */
  kept: string | undefined;
  app: App;
  /** On the hosted service, where no rule is tried yet (§8). */
  hosted?: boolean;
  run: Run;
}) {
  const rules = keptRules(kept);
  const rule = rules.find((r) => r.about === aboutOf(model));
  const roles = keptRoles(model, app);
  const [form, setForm] = useState<{ as: string; questions: Question[]; from?: string }>();
  const [busy, setBusy] = useState(false);
  const forecast = rule && forecastKept(rule, app);
  // The rule or its deadline changed under an open form: what it asks is no longer the question.
  const now = JSON.stringify([
    rule,
    forecast,
    app.ir.models.find((m) => m.name === model)?.capacity,
  ]);
  const start = (as: string, questions: Question[]) => setForm({ as, questions, from: now });
  const send = async (name: string, args: Record<string, unknown>) => {
    setBusy(true);
    try {
      if (await run(name, args)) setForm(undefined);
    } finally {
      setBusy(false);
    }
  };
  if (form)
    return form.from === now ? (
      <Questions
        key={form.as}
        form={form}
        roles={rule ? [form.as] : roles}
        going={rule ? leaving(rule, app) : []}
        busy={busy}
        onRole={(as) => start(as, firstQuestions(model, as, app))}
        onCancel={() => setForm(undefined)}
        onKeep={(questions, says) =>
          send(
            "batch",
            keepChange({ name: ruleName(rules, model), model, as: form.as, says }, questions, rule),
          )
        }
      />
    ) : (
      <Card>
        <p role="status">The deadline or the rule changed meanwhile, so the questions are new.</p>
        <Button variant="ghost" onClick={() => setForm(undefined)}>
          Start again
        </Button>
      </Card>
    );
  if (!rule || !forecast) {
    const as = roles.includes("member") ? "member" : roles[0];
    if (!as) return null;
    return (
      <Card>
        <Button variant="ghost" onClick={() => start(as, firstQuestions(model, as, app))}>
          Keep checking this
        </Button>
        <p className="text-xs text-muted">
          {hosted
            ? `Say what you expect of this deadline. ${NOT_HERE}`
            : "Say what you expect of this deadline, and it is tried after every change."}
        </p>
      </Card>
    );
  }
  const stuck = forecast.missing.length > 0;
  const held = roles.includes(rule.as);
  const moved =
    forecast.conflicts.length > 0 || Boolean(forecast.asks) || forecast.unclear.length > 0;
  return (
    <Card>
      <p className="font-medium">You asked to keep:</p>
      <p>“{rule.says}”</p>
      <p role="status" className="text-xs text-muted">
        {stuck
          ? `It can no longer be checked. ${missingWords(forecast.missing)}`
          : !held
            ? `No deadline for cancelling applies to ${who(rule.as)} now. Put it back, or stop checking the rule.`
            : moved
              ? "The deadline now says otherwise than your answers, or nobody has answered for its own moment. Change the rule, or put the deadline back."
              : isConfirmed(rule)
                ? `You confirmed it on ${rule.confirmed?.on}. ${hosted ? NOT_HERE : "It is tried after every change."}`
                : "It waits for your answers."}
      </p>
      <div className="flex flex-wrap gap-2">
        {!stuck && held && (
          <Button
            variant="ghost"
            disabled={busy}
            onClick={() =>
              start(
                rule.as,
                moved && isConfirmed(rule)
                  ? turnedQuestions(rule, forecast, app)
                  : againQuestions(rule, app),
              )
            }
          >
            {moved && isConfirmed(rule) ? "Change the rule" : "Answer again"}
          </Button>
        )}
        <Button
          variant="ghost"
          disabled={busy}
          onClick={() => void send("dropRule", { name: rule.name, of: keptFingerprint(rule) })}
        >
          Stop checking it
        </Button>
      </div>
    </Card>
  );
}

const NOT_HERE = "Rules are not checked on the hosted service yet.";

const Card = ({ children }: { children: React.ReactNode }) => (
  <section
    aria-label="Keep checking this"
    className="mt-2 space-y-2 rounded-md bg-subtle p-3 text-sm"
  >
    {children}
  </section>
);

function Questions({
  form,
  roles,
  going,
  busy,
  onRole,
  onCancel,
  onKeep,
}: {
  form: { as: string; questions: Question[] };
  roles: string[];
  /** Answers the rule loses when it is kept again. */
  going: string[];
  busy: boolean;
  onRole: (as: string) => void;
  onCancel: () => void;
  onKeep: (questions: Question[], says: string) => void;
}) {
  const [questions, setQuestions] = useState(form.questions);
  // The sentence follows the answers until the owner writes their own.
  const [own, setOwn] = useState<string>();
  const id = useId();
  usePendingEdit(true);
  const says = own ?? sentenceOf(questions, form.as);
  const answered = questions.every((q) => q.answer);
  const why = notKeepable(questions);
  return (
    <Card>
      <p>What do you expect? Answer as it should be, not as the app does it.</p>
      {roles.length > 1 && (
        <div className="flex items-center gap-2">
          About
          <Select
            aria-label="Who the rule is about"
            value={form.as}
            onChange={(e) => onRole(e.target.value)}
            options={roles.map((r) => [r, humanize(r)])}
          />
        </div>
      )}
      <ol className="space-y-2">
        {questions.map((q, i) => (
          <li key={q.moment.minutes}>
            <fieldset disabled={busy}>
              <legend>{questionText(q.moment, form.as)}</legend>
              {q.turned && (
                <p className="text-xs text-muted">
                  You said {q.answer === "allowed" ? "no" : "yes"} before. The new deadline says{" "}
                  {q.answer === "allowed" ? "yes" : "no"}.
                </p>
              )}
              {(["allowed", "refused"] as const).map((answer) => (
                <label key={answer} className="mr-4 inline-flex items-center gap-1">
                  <input
                    type="radio"
                    name={`${id}${q.moment.minutes}`}
                    checked={q.answer === answer}
                    onChange={() =>
                      setQuestions(
                        questions.map((o, n) => (n === i ? { moment: o.moment, answer } : o)),
                      )
                    }
                  />
                  {answer === "allowed" ? "Yes" : "No"}
                </label>
              ))}
            </fieldset>
          </li>
        ))}
      </ol>
      {going.length > 0 && (
        <div role="note" className="text-xs text-muted">
          <p>
            The deadline counts from another date now. These answers go when you keep the rule
            again:
          </p>
          <ul className="list-disc pl-4">
            {going.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </div>
      )}
      {answered && (
        <div className="block space-y-1">
          <p>The rule in your words</p>
          <Input
            aria-label="The rule in your words"
            maxLength={300}
            value={says}
            onChange={(e) => setOwn(e.target.value)}
            className="w-full"
          />
        </div>
      )}
      {answered && why && <p role="alert">{why}</p>}
      <div className="flex gap-2">
        <Button
          disabled={busy || Boolean(why) || !says.trim()}
          onClick={() => onKeep(questions, says)}
        >
          Yes, keep checking this
        </Button>
        <Button variant="ghost" disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </Card>
  );
}
