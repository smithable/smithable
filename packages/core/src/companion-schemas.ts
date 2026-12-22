// JSON Schemas of the companion files, written from their validators (auth.ts, ux.ts,
// content.ts; the context file's schema is in context-file.ts and is the validator itself).
// They are published beside smithable.yml's for editors (yaml-language-server), and Studio's
// editor offers their keys and explains them from the descriptions here. The validators stay
// the judges: a schema says what may stand where, not every rule between the files.
import { AUTH_SCHEMA } from "./companion-auth-schema.js";
import { CONTENT_SCHEMA } from "./companion-content-schema.js";
import { KEPT_SCHEMA } from "./companion-kept-schema.js";
import { UX_SCHEMA } from "./companion-ux-schema.js";
import { CONTEXT_SCHEMA } from "./context-file.js";
import type { JsonSchema } from "./section.js";

export { AUTH_SCHEMA } from "./companion-auth-schema.js";
export { CONTENT_SCHEMA } from "./companion-content-schema.js";
export { UX_SCHEMA } from "./companion-ux-schema.js";

/** Every companion file's schema, by the file it is for. */
export const COMPANION_SCHEMAS: Record<string, JsonSchema> = {
  "smithable.kept.yml": KEPT_SCHEMA,
  "smithable.auth.yml": AUTH_SCHEMA,
  "smithable.ux.yml": UX_SCHEMA,
  "smithable.content.yml": CONTENT_SCHEMA,
  "smithable.context.yml": {
    $schema: "http://json-schema.org/draft-07/schema#",
    $id: "https://docs.smithable.ai/schema/smithable-context-0.1.json",
    title: "smithable.context.yml",
    description:
      "Implementation choices: the adapter, the database, conventions, packages, plugins and the AI policy. The only file that may name technologies.",
    ...CONTEXT_SCHEMA,
    properties: described((CONTEXT_SCHEMA.properties ?? {}) as Record<string, JsonSchema>, {
      smithableContext: "The file format version.",
      adapter: "The adapter that generates the app (tanstack).",
      database: "The database the app stores its records in (sqlite).",
      conventions:
        "Conventions custom code follows, one per line, for people and models writing it.",
      guidance: "What a model writing custom code should know about this app.",
      plugins: "The project's own plugins (smithable/plugins/<name>/), by name.",
      packages: "Libraries for custom code: name to exact version.",
      ai: "Where a model may run: the policy, and with custom the models allowed.",
      "ai.policy":
        "local-only, eu-only, best-available (the default when nothing is said), or custom.",
      "ai.allow": "With custom: the models allowed, by name.",
      analytics:
        "Counting visits with one provider and the app's id with it, in production builds only. Google needs the visitor's consent, so it turns on the consent bar; the others keep no cookies.",
      "analytics.plausible":
        "Plausible: the app's domain as Plausible knows it, e.g. shop.example.com.",
      "analytics.umami": "Umami (its hosted service): the website id.",
      "analytics.fathom": "Fathom: the site id, eight capital letters or digits.",
      "analytics.google":
        "Google Analytics: the measurement id, e.g. G-XXXXXXXXXX. Asks for consent first.",
    }),
  },
};

/** The properties with descriptions put on them ("a.b" reaches into a property's own). */
function described(
  properties: Record<string, JsonSchema>,
  texts: Record<string, string>,
): Record<string, JsonSchema> {
  const out: Record<string, JsonSchema> = {};
  for (const [key, node] of Object.entries(properties)) {
    const inner = Object.fromEntries(
      Object.entries(texts)
        .filter(([k]) => k.startsWith(`${key}.`))
        .map(([k, v]) => [k.slice(key.length + 1), v]),
    );
    out[key] = {
      ...node,
      ...(texts[key] ? { description: texts[key] } : {}),
      ...(node.properties && Object.keys(inner).length
        ? { properties: described(node.properties as Record<string, JsonSchema>, inner) }
        : {}),
    };
  }
  return out;
}
