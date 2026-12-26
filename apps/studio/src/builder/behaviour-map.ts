// The behaviour view's content (A 127, docs/design/app-map.md): what the app does by itself or at a
// press of a button, as boxes and arrows: standard actions on their kind of record with their
// `when` and `set`, custom actions as code with what their contract says they read, write and
// may send (intents.md §7), timers and what they run, and the outgoing entries with what sets
// each off. Read from the IR only.
import {
  type ActionValueIR,
  type Channel,
  type Condition,
  channelsOf,
  cronText,
  type OutgoingIR,
  type RecipientIR,
  type SpecIR,
  type TimerScheduleIR,
  words,
} from "@smithable/core";
import { shownName } from "../code-jump";

export interface BehaviourNode {
  id: string;
  /** `input`: a custom action's input, on the left of its own picture. */
  kind: "model" | "action" | "custom" | "timer" | "outgoing" | "input";
  /** Its name as it is shown; the id has the files' own. */
  title: string;
  /** What it does, a line each: its condition, what it sets, when it runs, who is told. */
  lines: string[];
}

export interface BehaviourEdge {
  id: string;
  source: string;
  target: string;
  label?: string;
}

/** How the lines say it: the files' own names and values in Code mode, otherwise words. */
interface Wording {
  name: (name: string) => string;
  condition: (c: Condition) => string;
  /** What an action sets, and what its copy differs in. */
  sets: (values: ActionValueIR[]) => string;
  copies: (values: ActionValueIR[]) => string;
  path: (path: string[]) => string;
  cron: (cron: string) => string;
  channel: (channel: Channel) => string;
}

const setText = (v: ActionValueIR) =>
  "value" in v
    ? `${v.field} = ${String(v.value)}`
    : "formula" in v
      ? `${v.field} = ${v.text}`
      : "asked" in v
        ? `${v.field}: asked`
        : `${v.field} = whoever pressed it`;

const IN_CODE: Wording = {
  name: shownName(true),
  condition: (c) =>
    Object.entries(c)
      .map(
        ([field, v]) => `${field} ${Array.isArray(v) ? `is ${v.join(" or ")}` : `= ${String(v)}`}`,
      )
      .join(", "),
  sets: (values) => `sets ${values.map(setText).join(", ")}`,
  copies: (values) => `copies it${values.length ? `: ${values.map(setText).join(", ")}` : ""}`,
  path: (path) => path.join("."),
  cron: (cron) => `cron ${cron}`,
  channel: (channel) => channel,
};

const CHANNELS: Record<Channel, string> = {
  mail: "mail",
  push: "notification",
  sms: "text message",
};

/** A model's choices are names, said as words; any other value is the owner's own, said as written. */
function inWords(ir: SpecIR): Wording {
  const name = shownName(false);
  const choices = new Set(
    ir.models.flatMap((m) =>
      m.fields.flatMap((f) => (f.type.kind === "choice" ? f.type.values : [])),
    ),
  );
  const value = (v: string | number | boolean) =>
    typeof v === "boolean"
      ? v
        ? "yes"
        : "no"
      : v === "ME()"
        ? "the person signed in"
        : v === "not ME()"
          ? "someone else than the person signed in"
          : typeof v === "string" && (choices.has(v) || v === "none" || v === "any")
            ? name(v)
            : String(v);
  const put = (v: ActionValueIR) =>
    "value" in v
      ? `${name(v.field)} to ${value(v.value)}`
      : "formula" in v
        ? `${name(v.field)} to what it works out`
        : "asked" in v
          ? `${name(v.field)} to what it asks for`
          : `${name(v.field)} to whoever pressed it`;
  const sets = (values: ActionValueIR[]) => `sets ${values.map(put).join(", ")}`;
  return {
    name,
    condition: (c) =>
      Object.entries(c)
        .map(([field, v]) => `${name(field)} is ${[v].flat().map(value).join(" or ")}`)
        .join(", "),
    sets,
    copies: (values) => `copies it${values.length ? ` and ${sets(values)}` : ""}`,
    // "Email of Client": the field, then the record it is on.
    path: (path) => [...path].reverse().map(name).join(" of "),
    cron: (expression) => {
      const description = cronText(expression);
      return description === `on the schedule "${expression}"`
        ? "on a custom schedule"
        : description;
    },
    channel: (channel) => CHANNELS[channel],
  };
}

const scheduleText = (s: TimerScheduleIR, say: Wording) =>
  s.kind === "record"
    ? `at ${say.path(s.path)}${s.offset ? `, ${s.offset.amount} ${s.offset.unit}${s.offset.amount === 1 ? "" : "s"} ${s.offset.direction}` : ""}`
    : s.kind === "every"
      ? `every ${String(s.every)} at ${s.at}`
      : say.cron(s.cron);

const recipientText = (r: RecipientIR | undefined, say: Wording) =>
  !r
    ? "the owner"
    : r.kind === "owner"
      ? "the owner"
      : r.kind === "role"
        ? `every ${say.name(r.role)}`
        : r.kind === "field"
          ? say.path(r.path)
          : `each of ${say.name(r.list)}`;

const told = (o: OutgoingIR, say: Wording) => {
  const channels = channelsOf(o)?.map(say.channel);
  return channels
    ? `${channels.join(", ").replace(/, ([\w ]+)$/, " and $1")} to ${recipientText(o.recipient, say)}`
    : `call to ${say.name(o.to)}`;
};

export function behaviourOf(
  ir: SpecIR,
  codeMode: boolean,
): { nodes: BehaviourNode[]; edges: BehaviourEdge[] } {
  const say = codeMode ? IN_CODE : inWords(ir);
  const nodes: BehaviourNode[] = [];
  const edges: BehaviourEdge[] = [];
  const models = new Set<string>();
  for (const a of ir.actions) {
    if (a.custom) {
      // Its code is not read here; what it is for, and what its contract says it touches.
      nodes.push({
        id: `action:${a.name}`,
        kind: "custom",
        title: say.name(a.name),
        lines: [
          "made for this app",
          ...(a.intent ? [a.intent] : []),
          ...(a.output?.length
            ? [`gives ${a.output.map((f) => words(f.name).join(" ")).join(", ")}`]
            : []),
        ],
      });
      const writes = a.touches?.writes ?? [];
      for (const w of writes) {
        models.add(w.model);
        edges.push({
          id: `writes:${a.name}:${w.model}`,
          source: `action:${a.name}`,
          target: `model:${w.model}`,
          label: w.fields?.length ? `writes ${w.fields.map(say.name).join(", ")}` : "writes",
        });
      }
      // One it writes is read too: one arrow, the write's.
      for (const r of a.touches?.reads ?? []) {
        if (writes.some((w) => w.model === r)) continue;
        models.add(r);
        edges.push({
          id: `reads:${a.name}:${r}`,
          source: `model:${r}`,
          target: `action:${a.name}`,
          label: "reads",
        });
      }
      // Its own entry has its arrow already (returned); one on a record it writes, this one.
      for (const name of a.triggers ?? [])
        if (
          ir.outgoing.some(
            (o) => o.name === name && !("custom" in o.when && o.when.custom === a.name),
          )
        )
          edges.push({
            id: `may-send:${a.name}:${name}`,
            source: `action:${a.name}`,
            target: `outgoing:${name}`,
            label: "may send",
          });
      continue;
    }
    models.add(a.on);
    nodes.push({
      id: `action:${a.name}`,
      kind: "action",
      title: say.name(a.name),
      lines: [
        ...(a.when ? [`when ${say.condition(a.when)}`] : []),
        ...(a.copy ? [say.copies(a.copy)] : []),
        ...(a.set.length ? [say.sets(a.set)] : []),
      ],
    });
    edges.push({ id: `on:${a.name}`, source: `model:${a.on}`, target: `action:${a.name}` });
    for (const add of a.add ?? []) {
      models.add(add.model);
      edges.push({
        id: `adds:${a.name}:${add.model}`,
        source: `action:${a.name}`,
        target: `model:${add.model}`,
        label: "adds",
      });
    }
  }
  for (const t of ir.timers) {
    nodes.push({
      id: `timer:${t.name}`,
      kind: "timer",
      title: say.name(t.name),
      lines: [scheduleText(t.schedule, say), ...(t.where ? [`for ${say.condition(t.where)}`] : [])],
    });
    if (t.on) {
      models.add(t.on);
      edges.push({ id: `timer-on:${t.name}`, source: `model:${t.on}`, target: `timer:${t.name}` });
    }
    if (t.run)
      edges.push({
        id: `runs:${t.name}`,
        source: `timer:${t.name}`,
        target: `action:${t.run}`,
        label: "runs",
      });
  }
  for (const o of ir.outgoing) {
    nodes.push({
      id: `outgoing:${o.name}`,
      kind: "outgoing",
      title: say.name(o.name),
      lines: [told(o, say), ...(o.where ? [`for ${say.condition(o.where)}`] : [])],
    });
    const w = o.when;
    if ("event" in w) {
      models.add(w.model);
      edges.push({
        id: `when:${o.name}`,
        source: `model:${w.model}`,
        target: `outgoing:${o.name}`,
        label: w.event,
      });
    } else if ("action" in w)
      edges.push({
        id: `when:${o.name}`,
        source: `action:${w.action}`,
        target: `outgoing:${o.name}`,
        label: "ran",
      });
    else if ("custom" in w)
      edges.push({
        id: `when:${o.name}`,
        source: `action:${w.custom}`,
        target: `outgoing:${o.name}`,
        label: "returned",
      });
    else if ("payment" in w) {
      models.add(w.model);
      edges.push({
        id: `when:${o.name}`,
        source: `model:${w.model}`,
        target: `outgoing:${o.name}`,
        label: "paid",
      });
    } else
      edges.push({
        id: `when:${o.name}`,
        source: `timer:${w.timer}`,
        target: `outgoing:${o.name}`,
        label: "came",
      });
  }
  return {
    nodes: [
      ...ir.models
        .filter((m) => models.has(m.name))
        .map((m) => ({
          id: `model:${m.name}`,
          kind: "model" as const,
          title: say.name(m.name),
          lines: [],
        })),
      ...nodes,
    ],
    edges,
  };
}

/**
 * One custom action's own picture (intents.md §7): its input on the left, the action, the kinds of
 * record it reads and writes and the mails and calls it may send or that follow it, as its
 * contract says; nothing the contract does not say, so without `touches` no kinds of record.
 */
export function pictureOf(
  ir: SpecIR,
  action: string,
  codeMode: boolean,
): { nodes: BehaviourNode[]; edges: BehaviourEdge[] } {
  const a = ir.actions.find((x) => x.name === action && x.custom);
  if (!a?.custom) return { nodes: [], edges: [] };
  const map = behaviourOf(ir, codeMode);
  const id = `action:${action}`;
  const edges = map.edges.filter((e) => e.source === id || e.target === id);
  const near = new Set([id, ...edges.flatMap((e) => [e.source, e.target])]);
  const input = a.input.length
    ? [
        {
          id: `input:${action}`,
          kind: "input" as const,
          title: "Input",
          lines: a.input.map(
            (f) => `${shownName(codeMode)(f.name)}${f.required ? "" : " (optional)"}`,
          ),
        },
      ]
    : [];
  return {
    nodes: [...input, ...map.nodes.filter((n) => near.has(n.id))],
    edges: [
      ...(input.length ? [{ id: `takes:${action}`, source: `input:${action}`, target: id }] : []),
      ...edges,
    ],
  };
}
