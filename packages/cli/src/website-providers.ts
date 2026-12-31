// The model calls of a website's generation, behind one privacy boundary.

import {
  type Completion,
  CutOffAnswerError,
  DeclinedAnswerError,
  FailedAnswerError,
  PausedError,
  type Provider,
} from "@smithable/ai";
import { replaceSitePersonalText, type SitePersonalMap } from "./site-personal.js";
import { isHeldService } from "./site-personal-held.js";
import { mayHoldPerson, namesService } from "./site-personal-service.js";
import { answerContext, type Declared, declare, draftAnswer } from "./website-answer.js";
import { SavedAnswerMiss, type SavedAnswers } from "./website-answers.js";

/**
 * Whether `path` in a sample-records answer ({ Model: [{ field: value }] }) is the name of a
 * service's record, or a reference to one (T3757). The written files are checked again, with the spec.
 */
function ofServiceRecord(answer: unknown, path: (string | number)[]): boolean {
  const [model, row, field] = path;
  if (path.length !== 3 || typeof model !== "string" || typeof row !== "number") return false;
  if (typeof field !== "string") return false;
  if (field !== "name" && field !== "title") return namesService(field);
  const record = (answer as Record<string, unknown[]>)[model]?.[row];
  return namesService(model) && !mayHoldPerson(Object.keys(record ?? {}));
}

const UNFINISHED = "The website model request could not finish.";

/** What a call used, without its text. */
const numbers = ({ model, inputTokens, outputTokens, cost, cached }: Completion): Completion => ({
  text: "",
  model,
  inputTokens,
  outputTokens,
  ...(cost ? { cost } : {}),
  ...(cached ? { cached } : {}),
});

/**
 * A failure that the retry, the spending limit or the person must recognize, as a new error of the
 * same kind with its numbers and times only: a cut-off answer, a refusal or a failed run without its
 * text, a pause with its reason and time.
 */
function knownFailure(error: unknown): Error | undefined {
  if (error instanceof CutOffAnswerError) return new CutOffAnswerError(numbers(error.completion));
  if (error instanceof DeclinedAnswerError)
    return new DeclinedAnswerError(numbers(error.completion));
  if (error instanceof FailedAnswerError)
    return new FailedAnswerError(UNFINISHED, "failed", numbers(error.completion), error.malformed);
  if (error instanceof PausedError && !Number.isNaN(Date.parse(error.paused.until))) {
    const { reason, until } = error.paused;
    // A date may be written with words around it: only a plain time is passed on as it is.
    const plain = /^[\dTZ:.+-]+$/.test(until) ? until : new Date(until).toISOString();
    const { expected, left } = error.paused;
    return new PausedError({
      reason,
      until: plain,
      ...(expected !== undefined && left !== undefined ? { expected, left } : {}),
    });
  }
  return undefined;
}

const PERSON_NAME = /^(?:firstName|lastName|givenName|familyName|fullName)$/i;
const privateProviders = new WeakMap<Provider, string>();
/** One boundary for every model call, including retries, repair errors and schema keys. */
export function websitePrivateProviders(
  providers: Provider[],
  map: SitePersonalMap,
  full = false,
  /** Keeps the answers for a retry, or is the retry: then no provider is called. */
  saved?: SavedAnswers,
): Provider[] {
  if (full) return providers;
  const signature = [
    map.key,
    ...map.entries.map((entry) => entry.id),
    ...map.handles.map((handle) => handle.id),
  ].join(":");
  type Context = "code" | "text" | "name" | "key";
  type Path = (string | number)[];
  const safeText = (text: string, context: Context) =>
    replaceSitePersonalText(text, map, { context });
  /** An answer's own "lessons" is the service (T3678); a request is replaced without this. */
  const answerText = (text: string, context: Context) =>
    replaceSitePersonalText(text, map, { context, serviceWords: true });
  /** Every string of `value` replaced, each read as `contextAt` says of its place. */
  const safe = (
    value: unknown,
    contextAt: (path: Path, text: string) => Context,
    path: Path = [],
    replace = safeText,
    keeps: (path: Path, text: string) => boolean = () => false,
  ): unknown => {
    if (typeof value === "string")
      return keeps(path, value) ? value : replace(value, contextAt(path, value));
    if (typeof value === "number") {
      const text = String(value),
        replaced = replace(text, contextAt(path, text));
      return replaced === text ? value : replaced;
    }
    if (Array.isArray(value))
      return value.map((child, i) => safe(child, contextAt, [...path, i], replace, keeps));
    if (!value || typeof value !== "object") return value;
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) return value;
    const result: Record<string, unknown> = Object.create(prototype);
    for (const [key, child] of Object.entries(value)) {
      const target = safeText(key, "key");
      if (
        ["__proto__", "prototype", "constructor"].includes(target) ||
        Object.hasOwn(result, target)
      )
        throw new Error("The website model data contains conflicting keys.");
      result[target] = safe(child, contextAt, [...path, key], replace, keeps);
    }
    return result;
  };
  // Fields declared by earlier answers count too: a repair sets values of fields made before it.
  const declared: Declared = new Map();
  const safeAnswer = (parsed: unknown) => {
    const answer = draftAnswer(parsed);
    declare(answer, declared);
    // A person's name field is one whatever else its place says.
    return safe(
      answer,
      (path, text) =>
        path.some((part) => PERSON_NAME.test(String(part)))
          ? "name"
          : answerContext(answer, path, text, declared),
      [],
      answerText,
      (path, text) => ofServiceRecord(answer, path) && isHeldService(text, map),
    );
  };
  const stable = (text: string) => {
    try {
      return JSON.stringify(safeAnswer(JSON.parse(text))) === text;
    } catch {
      return false;
    }
  };
  return providers.map((provider) => {
    if (privateProviders.get(provider) === signature) return provider;
    const wrapped: Provider = {
      ...provider,
      async complete(request) {
        let asked: typeof request | undefined;
        try {
          asked = safe(request, () => "code") as typeof request;
          let answer: Completion;
          if (saved?.retry) answer = saved.take(provider, asked);
          else {
            saved?.starting();
            answer = await provider.complete(asked);
          }
          let parsed: unknown;
          let json = false;
          try {
            parsed = JSON.parse(answer.text);
            json = true;
          } catch {
            /* Non-JSON repair text still uses the same known-set pass. */
          }
          const text = json ? JSON.stringify(safeAnswer(parsed)) : answerText(answer.text, "text");
          // Kept only where a second replacement leaves it as it is, so a retry reads the same.
          if (saved && !saved.retry) {
            if (json && stable(text)) saved.keep(provider, asked, { ...answer, text }, map);
            else saved.lost();
          }
          return { ...answer, text };
        } catch (error) {
          if (error instanceof SavedAnswerMiss) throw error;
          if (asked && !saved?.retry) saved?.failed(provider, asked);
          const known = knownFailure(error);
          if (known) throw known;
          const clean = new Error(UNFINISHED);
          const detail =
            error && typeof error === "object" ? (error as { name?: unknown; code?: unknown }) : {};
          if (detail.name === "AbortError" || detail.name === "TimeoutError")
            clean.name = detail.name;
          if (
            (typeof detail.code === "string" &&
              /^[a-z0-9_-]{1,80}$/i.test(detail.code) &&
              replaceSitePersonalText(detail.code, map, { context: "text" }) === detail.code) ||
            (typeof detail.code === "number" &&
              Number.isSafeInteger(detail.code) &&
              detail.code >= 0 &&
              detail.code <= 999)
          )
            Object.assign(clean, { code: detail.code });
          throw clean;
        }
      },
    };
    privateProviders.set(wrapped, signature);
    return wrapped;
  });
}
