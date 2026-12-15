// JSON Schemas of the companion files, written from their validators (auth.ts, ux.ts,
// content.ts; the context file's schema is in context-file.ts and is the validator itself).
// They are published beside smithable.yml's for editors (yaml-language-server), and Studio's
// editor offers their keys and explains them from the descriptions here. The validators stay
// the judges: a schema says what may stand where, not every rule between the files.
import { AUTH_VERSION, PROVIDERS } from "./auth.js";
import { CONTENT_SCHEMA } from "./companion-content-schema.js";
import { strings, text } from "./companion-schema-fields.js";
import { UX_SCHEMA } from "./companion-ux-schema.js";
import { CONTEXT_SCHEMA } from "./context-file.js";
import type { JsonSchema } from "./section.js";

export { CONTENT_SCHEMA } from "./companion-content-schema.js";
export { UX_SCHEMA } from "./companion-ux-schema.js";

const grant = (description: string): JsonSchema => ({
  oneOf: [{ enum: ["all"] }, { type: "array", items: { type: "string" } }],
  description,
});

const readWhere: JsonSchema = {
  oneOf: [
    { type: "string", description: "A model anyone may read." },
    {
      type: "object",
      description:
        "A model with only the records that have these values: { Post: { where: { status: published } } }.",
      additionalProperties: {
        type: "object",
        additionalProperties: false,
        required: ["where"],
        properties: {
          where: {
            type: "object",
            description:
              "A choice field's value or a list of them, or a yes/no field's true or false.",
          },
        },
      },
    },
  ],
};

export const AUTH_SCHEMA: JsonSchema = {
  $schema: "http://json-schema.org/draft-07/schema#",
  $id: `https://docs.smithable.ai/schema/smithable-auth-${AUTH_VERSION}.json`,
  title: "smithable.auth.yml",
  description: "Who signs in, the roles, the default access, and what is public.",
  type: "object",
  required: ["smithableAuth"],
  additionalProperties: false,
  properties: {
    smithableAuth: {
      description: "The file format version.",
      enum: [Number(AUTH_VERSION), AUTH_VERSION],
    },
    signIn: {
      description:
        '"none" for an app without sign-in (only "public" is reachable then), or how people sign in.',
      oneOf: [
        { const: "none" },
        {
          type: "object",
          additionalProperties: false,
          properties: {
            providers: {
              type: "array",
              items: { enum: [...PROVIDERS] },
              description: `The sign-in methods, in button order: ${PROVIDERS.join(", ")}.`,
            },
            allowedDomains: strings(
              "Only addresses on these domains may sign up, e.g. [acme.example].",
            ),
            selfSignUp: {
              type: "boolean",
              description:
                "Whether anyone with an account at a provider may sign up (true by default); false lets only invited addresses and the admins sign in.",
            },
          },
        },
      ],
    },
    defaultAccess: {
      enum: ["shared", "private"],
      description:
        "The default access to records: shared (colleagues see each other's) or private (each sees their own).",
    },
    roles: {
      type: "object",
      description:
        "The roles, by name (camelCase): all (the whole app; always admin's), or a block with a description and what the role may do beyond the record rule. admin always exists, and so does a role for everyone else: member, when none is named.",
      additionalProperties: {
        oneOf: [
          { type: "null" },
          { enum: ["all"], description: "The whole app." },
          {
            type: "object",
            additionalProperties: false,
            properties: {
              description: text("What the role is for, in a sentence."),
              pages: grant("Pages the role may open; all is every page but the administrators'."),
              read: grant("Models whose every record the role reads (with private access)."),
              create: grant("Models the role may add records of."),
              write: grant("Models whose every record the role may change."),
              delete: grant("Models whose every record the role may delete."),
              actions: grant("Custom actions the role may run (a standard action follows write)."),
              review: grant(
                "Models whose waiting pictures and files the role approves or rejects; opens the review page for them.",
              ),
            },
          },
        ],
      },
    },
    defaultRole: text("The role new users get; never admin."),
    admins: strings(
      "Email addresses that get the admin role when they sign in, also one added later, and may always sign in.",
    ),
    public: {
      type: "object",
      description: "What anyone may open, read or create without signing in.",
      additionalProperties: false,
      properties: {
        pages: strings("Pages anyone may open (the sign-in page always is)."),
        read: {
          type: "array",
          items: readWhere,
          description: "Models anyone may read, or only the records of them with certain values.",
        },
        create: strings("Models anyone may create a record of, e.g. a contact form's."),
      },
    },
    api: {
      type: "object",
      description:
        "What other programs may reach with a key, under /api/v1. A key is made in the app by an administrator, with a role, and that role's access decides what it may do.",
      additionalProperties: false,
      required: ["models"],
      properties: {
        models: {
          description: "all (also models added later), or the models other programs may reach.",
          oneOf: [{ const: "all" }, strings("The models, e.g. [Customer, Order].")],
        },
        except: strings("With all: the models left out."),
        actions: {
          description: "Standard actions of the offered models they may run: all, or a list.",
          oneOf: [{ const: "all" }, strings("The actions, e.g. [markPaid].")],
        },
        assistants: {
          description:
            "true offers the same to AI assistants as tools (/mcp); { delete: true } lets them delete too.",
          oneOf: [
            { type: "boolean" },
            {
              type: "object",
              additionalProperties: false,
              properties: { delete: { type: "boolean" } },
            },
          ],
        },
      },
    },
    assistant: {
      type: "object",
      description:
        '"Ask", the assistant in the app, for the people who use it. It acts as the person asking.',
      additionalProperties: false,
      required: ["for"],
      properties: {
        for: {
          description:
            "Who gets it: the roles ([admin, staff]), or signed-in (everyone who signs in), or anyone (visitors too, answered by the app's wording rules over what is public, never by a model).",
          oneOf: [{ enum: ["signed-in", "anyone"] }, strings("The roles that get it.")],
        },
        may: {
          enum: ["read", "change"],
          description:
            "read (the default): it finds, counts and adds up; change: it also adds, changes and runs standard actions, each confirmed by the person. It never deletes.",
        },
      },
    },
  },
};

/** Every companion file's schema, by the file it is for. */
export const COMPANION_SCHEMAS: Record<string, JsonSchema> = {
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
