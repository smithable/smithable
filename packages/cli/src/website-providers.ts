// The model calls of a website's generation, behind one privacy boundary.

import type { Provider } from "@smithable/ai";
import { replaceSitePersonalText, type SitePersonalMap } from "./site-personal.js";
import { answerContext, type Declared, declare, draftAnswer } from "./website-answer.js";

const PERSON_NAME = /^(?:firstName|lastName|givenName|familyName|fullName)$/i;
const privateProviders = new WeakMap<Provider, string>();
/** One boundary for every model call, including retries, repair errors and schema keys. */
export function websitePrivateProviders(
  providers: Provider[],
  map: SitePersonalMap,
  full = false,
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
  ): unknown => {
    if (typeof value === "string") return replace(value, contextAt(path, value));
    if (typeof value === "number") {
      const text = String(value),
        replaced = replace(text, contextAt(path, text));
      return replaced === text ? value : replaced;
    }
    if (Array.isArray(value))
      return value.map((child, i) => safe(child, contextAt, [...path, i], replace));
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
      result[target] = safe(child, contextAt, [...path, key], replace);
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
    );
  };
  return providers.map((provider) => {
    if (privateProviders.get(provider) === signature) return provider;
    const wrapped: Provider = {
      ...provider,
      async complete(request) {
        try {
          const answer = await provider.complete(safe(request, () => "code") as typeof request);
          let parsed: unknown;
          let json = false;
          try {
            parsed = JSON.parse(answer.text);
            json = true;
          } catch {
            /* Non-JSON repair text still uses the same known-set pass. */
          }
          const text = json ? JSON.stringify(safeAnswer(parsed)) : answerText(answer.text, "text");
          return { ...answer, text };
        } catch (error) {
          const clean = new Error("The website model request could not finish.");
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
