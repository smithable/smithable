/**
 * The receipt line on a change (T721): who made it, a rule or which model, and what it cost.
 * Johan, 2026-11-12: shown on every change, in the history and after Apply. It states what was
 * recorded and promises nothing about prices. Where the service pays for the model (Studio on its
 * domains, T750) the line names who made the change and no amount: amounts show only to the
 * person who pays the model.
 */
import type { TraceEntry } from "./api";

type Spent = {
  model?: string;
  costs: Map<string, number>;
  /** What one of the models spent is unknown (a coder of your own, a model without a known price): never 0. */
  unreported?: boolean;
};

/** Whether the line says amounts: not where the service pays for the model. */
let priced = true;

/** Set from the project's state: amounts shown, or not (the service pays). */
export function showCosts(shown: boolean) {
  priced = shown;
}

/** An amount as people read it: 0, or a symbol and enough decimals to show a small one. */
function money(amount: number, currency: string): string {
  if (amount === 0) return "0";
  const symbol = currency === "USD" ? "$" : "€";
  return `${symbol}${amount < 0.1 ? amount.toFixed(4) : amount.toFixed(2)}`;
}

function cost(spent: Spent): string {
  const paid = [...spent.costs].filter(([, n]) => n > 0);
  const sum = paid.map(([c, n]) => money(n, c)).join(" + ");
  if (spent.unreported) return sum ? `${sum} and more not reported` : "not reported";
  return sum || "0";
}

function by(spent: Spent): string {
  if (!priced) return spent.model || "rule, no AI";
  return spent.model ? `${spent.model}, cost ${cost(spent)}` : "rule, no AI, cost 0";
}

/** The receipt of a history entry, or of a request's changes together (their costs summed). */
export function receipt(group: TraceEntry[]): string {
  const costs = new Map<string, number>();
  // Each model, and whether any of its changes says what it spent: a request's is on its first.
  const models = new Map<string, boolean>();
  // Code is a run of its own, never one of a request's later changes: its own cost, or none.
  let unreported = false;
  for (const e of group) {
    if (e.engine === "generator" || e.isUndo) continue;
    const by = e.model ?? e.engine;
    const said = (e.cost ?? 0) > 0 || e.engine !== "frontier model";
    if (e.cost === undefined || (!said && !e.operation)) unreported = true;
    models.set(by, said || models.get(by) === true);
    const currency = e.currency ?? "EUR";
    costs.set(currency, (costs.get(currency) ?? 0) + (e.cost ?? 0));
  }
  const model = models.size ? [...models.keys()].join(" and ") : undefined;
  return `${group.every((e) => e.isUndo) ? "Undone" : "Done"} by ${by({ model, costs, unreported: unreported || [...models.values()].includes(false) })}`;
}

/**
 * What the engine's usage line says was spent on a request: the model in brackets and each
 * currency's total ("€0.0012"), or nothing when no model was used.
 */
function spentOn(usage: string): Spent {
  const costs = new Map<string, number>();
  if (!usage || usage.startsWith("Generator") || usage === "No model was used") return { costs };
  for (const [, symbol, amount] of usage.matchAll(/([€$])(\d+(?:\.\d+)?)/g)) {
    const currency = symbol === "$" ? "USD" : "EUR";
    costs.set(currency, (costs.get(currency) ?? 0) + Number(amount));
  }
  return {
    model: /\(([^)]+)\)/.exec(usage)?.[1] ?? usage.split(" (")[0],
    costs,
    unreported: / [·+] unknown cost/.test(usage),
  };
}

/** The receipt of a request from its usage line: done, still a proposal, or nothing changed. */
export function usageReceipt(
  usage: string,
  state: "done" | "proposed" | "answered" | "nothing",
): string {
  const spent = spentOn(usage);
  if (state === "nothing")
    return spent.model
      ? `Nothing changed; AI was asked${priced ? `, cost ${cost(spent)}` : ""}`
      : `Nothing changed${priced ? ", cost 0" : ""}`;
  const verb = { done: "Done by", proposed: "Proposed by", answered: "Answered by" }[state];
  return `${verb} ${by(spent)}`;
}
