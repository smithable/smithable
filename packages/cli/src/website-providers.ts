// The model calls of a website's generation, behind one privacy boundary.

import type { Provider } from "@smithable/ai";
import { replaceSitePersonalText, type SitePersonalMap } from "./site-personal.js";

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
  const safeText = (text: string, context: "code" | "text" | "name" | "key") =>
    replaceSitePersonalText(text, map, { context });
  const safe = (value: unknown, strings: "code" | "text" | "name"): unknown => {
    if (typeof value === "string") return safeText(value, strings);
    if (typeof value === "number") {
      const text = String(value),
        replaced = safeText(text, strings);
      return replaced === text ? value : replaced;
    }
    if (Array.isArray(value)) return value.map((child) => safe(child, strings));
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
      result[target] = safe(
        child,
        strings !== "code" && /^(?:firstName|lastName|givenName|familyName|fullName)$/i.test(key)
          ? "name"
          : strings,
      );
    }
    return result;
  };
  return providers.map((provider) => {
    if (privateProviders.get(provider) === signature) return provider;
    const wrapped: Provider = {
      ...provider,
      async complete(request) {
        try {
          const answer = await provider.complete(safe(request, "code") as typeof request);
          let parsed: unknown;
          let json = false;
          try {
            parsed = JSON.parse(answer.text);
            json = true;
          } catch {
            /* Non-JSON repair text still uses the same known-set pass. */
          }
          const text = json ? JSON.stringify(safe(parsed, "text")) : safeText(answer.text, "text");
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
