// smithable.context.yml (ARCHITECTURE §3.4): how the app is built. Checked against its JSON
// Schema like the other companions; the CLI reads its plugins and packages.

import { isMap, LineCounter, parseDocument } from "yaml";
import { ParseContext } from "./context.js";
import type { Diagnostic } from "./diagnostics.js";
import type { SpecIR } from "./ir.js";
import { checkJson } from "./plugin.js";
import type { JsonSchema } from "./section.js";
import { rejectYamlFeatures } from "./spec.js";
import { rejectUnsafeText } from "./text-safety.js";

const strings: JsonSchema = { type: "array", items: { type: "string" } };

/**
 * The analytics an app may name (docs/design/analytics.md), with what its id looks like. The
 * cookie-free counters need no consent; Google does, and turns on the consent bar.
 */
export const ANALYTICS = {
  plausible: { id: "^[a-z0-9.-]+\\.[a-z]{2,}$", consent: false, example: "shop.example.com" },
  umami: {
    id: "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$",
    consent: false,
    example: "4f2a1c3e-…",
  },
  fathom: { id: "^[A-Z0-9]{8}$", consent: false, example: "ABCDEFGH" },
  google: { id: "^G-[A-Z0-9]{4,12}$", consent: true, example: "G-XXXXXXXXXX" },
} as const;

export type AnalyticsProvider = keyof typeof ANALYTICS;

/** The analytics smithable.context.yml names, if any. */
export interface AnalyticsSetting {
  provider: AnalyticsProvider;
  id: string;
}

/**
 * The payment providers an app may name (docs/design/payments.md §3.5, §5): one per app. `fake`
 * is the app's own page, for development, tests and previews.
 */
export const PAYMENT_PROVIDERS = ["stripe", "mollie", "fake"] as const;
export type PaymentProvider = (typeof PAYMENT_PROVIDERS)[number];

/**
 * A contact section's map source (docs/design/contact-map.md §2.1). A frame is the provider's own
 * page, its address with {pluscode}, {lat}, {lon}, {address} and {key} filled in; the key is
 * never in a file: `key` names the server setting that holds it.
 */
export interface MapSetting {
  kind: "frame";
  frame: string;
  key?: string;
}

/** An exact version like 4.4.1 (a prerelease tag allowed); what `packages` may hold. */
export const EXACT_VERSION = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;

/** The frame's address: https on a named host, an optional port, then a path or a query. */
export const MAP_FRAME = "^https://[a-z0-9-]+(\\.[a-z0-9-]+)+(:[0-9]{1,5})?[/?][^\\s]*$";
/** The server setting that holds a map provider's key: only a MAP_ name, never another setting. */
export const MAP_KEY = "^MAP_[A-Z0-9_]+$";

export const CONTEXT_SCHEMA: JsonSchema = {
  type: "object",
  required: ["smithableContext"],
  additionalProperties: false,
  properties: {
    smithableContext: { enum: [0.1] },
    adapter: { type: "string" },
    database: { type: "string" },
    conventions: strings,
    guidance: { type: "string" },
    plugins: strings,
    // Exact versions only (as setPackage insists), so a hand edit cannot ask for "latest",
    // "^1" or a git address: a build is then the same every time.
    packages: {
      type: "object",
      additionalProperties: {
        type: "string",
        pattern: EXACT_VERSION.source,
        "x-expected": "an exact version like 4.4.1",
      },
    },
    analytics: {
      type: "object",
      additionalProperties: false,
      properties: Object.fromEntries(
        Object.entries(ANALYTICS).map(([name, a]) => [name, { type: "string", pattern: a.id }]),
      ),
    },
    ai: {
      type: "object",
      additionalProperties: false,
      properties: {
        policy: { enum: ["local-only", "eu-only", "best-available", "custom"] },
        allow: strings,
      },
    },
    map: {
      type: "object",
      description:
        "Where a contact section's map comes from (docs/design/contact-map.md): a provider's page in a frame.",
      required: ["kind"],
      additionalProperties: false,
      properties: {
        kind: { enum: ["frame"], description: "frame: the provider's own map page in a frame." },
        frame: {
          type: "string",
          pattern: MAP_FRAME,
          "x-expected":
            "an https: address on a named host, with {pluscode}, {lat} and {lon}, or {address} for the place",
          description:
            "The frame's address; {pluscode}, {lat}, {lon} and {address} are the place, {key} the key.",
        },
        key: {
          type: "string",
          pattern: MAP_KEY,
          description:
            "The server setting that holds the provider's key, a name starting MAP_ (the visitor's browser sees the key in the map's address); never the key itself.",
        },
      },
    },
    payments: {
      type: "object",
      description:
        "Who takes the payments of the spec's payments section; its keys are settings, never in a file.",
      required: ["provider"],
      additionalProperties: false,
      properties: {
        provider: {
          enum: [...PAYMENT_PROVIDERS],
          description: "stripe, mollie, or fake (the app's own page, for development and tests).",
        },
      },
    },
  },
};

/** Checks smithable.context.yml; each problem is placed on the top-level key it is under. */
export function validateContext(file: { path: string; text: string }): Diagnostic[] {
  const lines = new LineCounter();
  const doc = parseDocument(file.text, {
    lineCounter: lines,
    uniqueKeys: true,
    prettyErrors: false,
  });
  const ctx = new ParseContext(file.path, lines);
  for (const error of doc.errors)
    ctx.errorAtOffset(error.pos[0], "yaml-syntax", error.message.split("\n")[0] ?? "");
  if (doc.errors.length) return ctx.diagnostics;
  // An alias would make the file unreadable as data (one with no anchor throws): refused, as in the spec.
  rejectYamlFeatures(ctx, doc);
  rejectUnsafeText(ctx, doc);
  if (ctx.diagnostics.length) return ctx.diagnostics;
  const keys = isMap(doc.contents) ? doc.contents.items : [];
  let schemaMap = false;
  for (const problem of checkJson(CONTEXT_SCHEMA, doc.toJSON() ?? {}, "")) {
    const key = /^"?([^".[]+)/.exec(problem.replace(/^Unknown key /, ""))?.[1];
    if (key === "map") schemaMap = true;
    const node = keys.find((p) => (p.key as { value?: unknown }).value === key)?.key as
      | { range?: [number, number] }
      | undefined;
    ctx.errorAtOffset(
      node?.range?.[0] ?? 0,
      "invalid-context",
      `smithable.context.yml: ${problem}`,
    );
  }
  // One counter at a time: two would count every visit twice.
  const analytics = doc.toJSON()?.analytics;
  if (analytics && typeof analytics === "object" && Object.keys(analytics).length !== 1) {
    const node = keys.find((p) => (p.key as { value?: unknown }).value === "analytics")?.key as
      | { range?: [number, number] }
      | undefined;
    ctx.errorAtOffset(
      node?.range?.[0] ?? 0,
      "invalid-context",
      `smithable.context.yml: "analytics" names one of ${Object.keys(ANALYTICS).join(", ")}, with its id.`,
    );
  }
  // A frame needs its address, and a key for a provider that asks for one in it; a problem the
  // schema already named on map is not said twice.
  const map = doc.toJSON()?.map;
  const mapProblem = map !== undefined && !schemaMap ? mapProblemOf(map) : undefined;
  if (mapProblem) {
    const node = keys.find((p) => (p.key as { value?: unknown }).value === "map")?.key as
      | { range?: [number, number] }
      | undefined;
    ctx.errorAtOffset(
      node?.range?.[0] ?? 0,
      "invalid-context",
      `smithable.context.yml: ${mapProblem}`,
    );
  }
  return ctx.diagnostics;
}

/** What is wrong with the map a context file's text names, if it names one. */
export function mapProblemIn(text: string | undefined): string | undefined {
  const map = text ? (parseDocument(text).toJSON() as { map?: unknown } | null)?.map : undefined;
  return map === undefined ? undefined : mapProblemOf(map);
}

/** The map source a valid smithable.context.yml names, if any. */
export function mapOf(text: string | undefined): MapSetting | undefined {
  if (!text) return undefined;
  const map = parseDocument(text).toJSON()?.map as Record<string, unknown> | undefined;
  // Only a map every check passes: generate refuses the rest, so nothing unchecked is written.
  if (!map || mapProblemOf(map) || typeof map.frame !== "string") return undefined;
  return {
    kind: "frame",
    frame: map.frame,
    ...(typeof map.key === "string" ? { key: map.key } : {}),
  };
}

/** The analytics a valid smithable.context.yml names, if any. */
export function analyticsOf(text: string | undefined): AnalyticsSetting | undefined {
  if (!text) return undefined;
  const analytics = parseDocument(text).toJSON()?.analytics as Record<string, unknown> | undefined;
  const [provider, id] = Object.entries(analytics ?? {})[0] ?? [];
  return provider && Object.hasOwn(ANALYTICS, provider) && typeof id === "string"
    ? { provider: provider as AnalyticsProvider, id }
    : undefined;
}

/** The payment provider a valid smithable.context.yml names, if any. */
export function paymentProviderOf(text: string | undefined): PaymentProvider | undefined {
  if (!text) return undefined;
  const provider = (parseDocument(text).toJSON()?.payments as { provider?: unknown } | undefined)
    ?.provider;
  return PAYMENT_PROVIDERS.find((p) => p === provider);
}

/**
 * A note, never an error, when the spec takes payments and the context file names no provider
 * (payments.md §3.5): the app works with `fake` until a release, which needs a real one.
 */
export function paymentsProviderNote(
  ir: Pick<SpecIR, "payments">,
  context: { path: string; text?: string },
): Diagnostic | undefined {
  if (!ir.payments.length || paymentProviderOf(context.text)) return undefined;
  return {
    severity: "note",
    code: "payments-no-provider",
    message:
      "The app takes payments and smithable.context.yml names no provider: development and preview use fake; a release needs a provider.",
    hint: "smithable op setPaymentProvider stripe (or mollie).",
    file: context.path,
    line: 1,
    column: 1,
  };
}

/**
 * What is wrong with a context file's map, if anything: the schema's patterns and the checks
 * across its parts. Validate, generate and mapOf read the same answer.
 */
export function mapProblemOf(value: unknown): string | undefined {
  const map = (value && typeof value === "object" ? value : {}) as {
    kind?: unknown;
    frame?: unknown;
    key?: unknown;
  };
  if (map.kind !== "frame") return `"map" has kind frame.`;
  if (typeof map.frame === "string" && !new RegExp(MAP_FRAME).test(map.frame))
    return `"map": the frame's address is an https: address on a named host.`;
  if (map.key !== undefined && (typeof map.key !== "string" || !new RegExp(MAP_KEY).test(map.key)))
    return `"map": "key" names a server setting starting MAP_ (capitals, digits and _).`;
  return map && map.kind === "frame" && typeof map.frame !== "string"
    ? `"map" of kind frame names its address in "frame".`
    : map && typeof map.frame === "string" && map.frame.includes("{key}") && !map.key
      ? `"map": the frame's address takes {key}; "key" names the server setting that holds it.`
      : map && typeof map.frame === "string" && map.key && !map.frame.includes("{key}")
        ? `"map": "key" is given, but the frame's address has no {key} for it.`
        : map && typeof map.frame === "string" && !/\{(pluscode|lat|lon|address)\}/.test(map.frame)
          ? `"map": the frame's address has no place in it ({pluscode}, {lat}, {lon} or {address}).`
          : map &&
              typeof map.frame === "string" &&
              Number(map.frame.match(/^https:\/\/[^/?:]+:([0-9]+)/)?.[1] ?? 443) > 65535
            ? `"map": the frame's address has no such port.`
            : map &&
                typeof map.frame === "string" &&
                map.frame.includes("{lat}") !== map.frame.includes("{lon}")
              ? `"map": the frame's address takes {lat} and {lon} together.`
              : map &&
                  typeof map.frame === "string" &&
                  /[{}]/.test(map.frame.replace(/\{(pluscode|lat|lon|address|key)\}/g, ""))
                ? `"map": the frame's address has a place-holder other than {pluscode}, {lat}, {lon}, {address} and {key}.`
                : undefined;
}
