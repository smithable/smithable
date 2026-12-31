// src/generated/api.server.ts: each offered model's conversions, and the OpenAPI description.

import {
  type Allowed,
  type AuthIR,
  actionAccess,
  camel,
  modelAccess,
  roleMay,
  type SpecIR,
} from "@smithable/core";
import { askedFields, askedKeys } from "../actions.js";
import { HEADER, type Texts } from "../shared.js";
import { apiFields, conversionsCode, entered, fieldSchema } from "./fields.js";
import { apiParts } from "./parts.js";

/** A merge's choices as the API takes them: keep, an id, or the sum or the texts joined where offered. */
const CHOICES_SCHEMA = {
  type: "object",
  additionalProperties: { oneOf: [{ enum: ["keep", "sum", "join"] }, { type: "integer" }] },
};

/** src/generated/api.server.ts: each offered model's conversions, and the OpenAPI description. */
export function apiModule(ir: SpecIR, auth: AuthIR, t: Texts): string {
  const { models, actions, rowsActions } = apiParts(ir, auth, t);
  const paths: Record<string, unknown> = {};
  const schemas: Record<string, unknown> = {};
  const problem = {
    description: "Refused, with the app's own words",
    content: { "application/problem+json": { schema: { $ref: "#/components/schemas/Problem" } } },
  };
  for (const { model, n, path } of models) {
    const fields = apiFields(model);
    schemas[model.name] = {
      type: "object",
      properties: {
        id: { type: "integer", readOnly: true },
        ...Object.fromEntries(
          fields.map((f) => [
            f.name,
            {
              ...fieldSchema(f, ir.app.timezone),
              ...(f.formula || f.byApp ? { readOnly: true } : {}),
            },
          ]),
        ),
        createdAt: { type: "string", format: "date-time", readOnly: true },
        updatedAt: { type: "string", format: "date-time", readOnly: true },
      },
      required: entered(model)
        .filter((f) => f.required)
        .map((f) => f.name),
    };
    const one = {
      content: { "application/json": { schema: { $ref: `#/components/schemas/${model.name}` } } },
    };
    const plural = camel(path);
    paths[`/api/v1/${path}`] = {
      get: {
        operationId: `${plural}List`,
        summary: `${n.pluralLabel} the key's role may read`,
        description: `The same list as CSV is at /api/v1/${path}.csv, at most 10,000 records (when X-Rows is below X-Total-Count it is cut); page through this one for all of them. The CSV puts an apostrophe before text a spreadsheet could read as a formula; JSON is the exact form.`,
        parameters: [
          { name: "page", in: "query", schema: { type: "integer", minimum: 1 } },
          { name: "limit", in: "query", schema: { type: "integer", minimum: 1, maximum: 100 } },
          ...(model.trash
            ? [
                {
                  name: "trashed",
                  in: "query",
                  description: "true: the records in the trash the key's role may delete",
                  schema: { type: "boolean" },
                },
              ]
            : []),
        ],
        responses: {
          200: {
            description: `A page of ${n.pluralLabel.toLowerCase()}: every one the key's role reads, else those anyone may read; 403 when it may read none`,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["items", "page", "pages", "total"],
                  properties: {
                    items: { type: "array", items: { $ref: `#/components/schemas/${model.name}` } },
                    page: { type: "integer" },
                    pages: { type: "integer" },
                    total: { type: "integer" },
                    sums: { type: "object", additionalProperties: { type: ["number", "null"] } },
                  },
                },
              },
            },
          },
          401: problem,
        },
      },
      post: {
        operationId: `${plural}Add`,
        summary: `Add a ${n.label.toLowerCase()}`,
        requestBody: one,
        responses: {
          201: { description: "Added", ...one },
          401: problem,
          403: problem,
          422: problem,
        },
      },
    };
    paths[`/api/v1/${path}/{id}`] = {
      parameters: [{ name: "id", in: "path", required: true, schema: { type: "integer" } }],
      get: {
        operationId: `${plural}Get`,
        summary: `One ${n.label.toLowerCase()}`,
        responses: {
          200: { description: "The record", ...one },
          404: problem,
          ...(model.trash
            ? {
                410: {
                  ...problem,
                  description: "In the trash: deletedAt, deletedBy, removedOn, restore",
                },
              }
            : {}),
        },
      },
      patch: {
        operationId: `${plural}Change`,
        summary: `Change a ${n.label.toLowerCase()} (the fields given)`,
        requestBody: one,
        responses: {
          200: { description: "Changed", ...one },
          403: problem,
          404: problem,
          422: problem,
        },
      },
      delete: {
        operationId: `${plural}Delete`,
        summary: model.trash
          ? `Move a ${n.label.toLowerCase()} to the trash; with permanent=true, remove one in the trash for good`
          : `Delete a ${n.label.toLowerCase()}`,
        description: `A ${n.label.toLowerCase()} that other records point to with a required reference is refused with 409 and the facts: what points to it, by kind and count (with), what would show no ${n.label.toLowerCase()} (loose), and whether they can go to the trash together.${
          model.trash
            ? " With together=true they are moved to the trash with it, and restored with it."
            : ""
        }`,
        ...(model.trash
          ? {
              parameters: [
                { name: "permanent", in: "query", schema: { type: "boolean" } },
                { name: "together", in: "query", schema: { type: "boolean" } },
              ],
            }
          : {}),
        responses: { 204: { description: "Deleted" }, 403: problem, 404: problem, 409: problem },
      },
    };
    if (model.trash)
      paths[`/api/v1/${path}/{id}/restore`] = {
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "integer" } }],
        post: {
          operationId: `${plural}Restore`,
          summary: `Take a ${n.label.toLowerCase()} out of the trash`,
          responses: { 200: { description: "Restored", ...one }, 401: problem, 404: problem },
        },
      };
  }
  for (const action of actions.filter((a) => a.merge?.into !== "new")) {
    const path = models.find((m) => m.model.name === action.on)?.path;
    paths[`/api/v1/${path}/{id}/actions/${action.name}`] = {
      parameters: [{ name: "id", in: "path", required: true, schema: { type: "integer" } }],
      post: {
        operationId: `action_${action.name}`,
        summary: action.intent ?? action.name,
        ...(action.merge || action.split
          ? {
              requestBody: {
                content: {
                  "application/json": {
                    schema: action.merge
                      ? {
                          type: "object",
                          required: ["others"],
                          description:
                            "A merge: the record in the path stays; others go into it. choices: for each field the records differ in where the merge asks, keep or the id of the record whose value is taken.",
                          properties: {
                            others: { type: "array", items: { type: "integer" }, minItems: 1 },
                            choices: CHOICES_SCHEMA,
                          },
                        }
                      : {
                          type: "object",
                          required: ["move"],
                          description:
                            "A split: the ids of the records of its list that go to the new record (at least one goes, one stays).",
                          properties: { move: { type: "array", items: { type: "integer" } } },
                        },
                  },
                },
              },
            }
          : askedFields(action).length
            ? {
                requestBody: {
                  content: {
                    "application/json": {
                      schema: {
                        type: "object",
                        description: `What the action asks for: ${askedKeys(action, ir)
                          .map((x) => x.key)
                          .join(", ")}`,
                      },
                    },
                  },
                },
              }
            : {}),
        responses: {
          200: { description: "Done: the record as it is now" },
          403: problem,
          404: problem,
          409: problem,
        },
      },
    };
  }
  for (const action of actions.filter((a) => a.merge?.into === "new")) {
    const path = models.find((m) => m.model.name === action.on)?.path;
    paths[`/api/v1/${path}/actions/${action.name}`] = {
      post: {
        operationId: `action_${action.name}`,
        summary: action.intent ?? action.name,
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["ids"],
                description:
                  "A combine: a new record from the records given, in order, which stay beside it. choices: for each field they differ in where it asks, the id of the record whose value is taken. remove: they go to the trash, when they are the same apart from the sums and nothing refers to them.",
                properties: {
                  ids: { type: "array", items: { type: "integer" }, minItems: 2, maxItems: 50 },
                  choices: CHOICES_SCHEMA,
                  remove: { type: "boolean" },
                },
              },
            },
          },
        },
        responses: {
          200: { description: "Done: the new record" },
          400: problem,
          403: problem,
          404: problem,
          409: problem,
        },
      },
    };
  }
  for (const action of rowsActions) {
    const path = models.find((m) => m.model.name === action.rows.model)?.path;
    const others = action.input.filter((f) => f.name !== action.rows.field).map((f) => f.name);
    paths[`/api/v1/${path}/actions/${action.name}`] = {
      post: {
        operationId: `action_${action.name}`,
        summary: action.intent ?? action.name,
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["ids"],
                properties: {
                  ids: { type: "array", items: { type: "integer" }, minItems: 1, maxItems: 1000 },
                },
                description: `The rows to run it on${others.length ? `, and what it asks for: ${others.join(", ")}` : ""}`,
              },
            },
          },
        },
        responses: {
          200: { description: "Done: what the action returns" },
          400: problem,
          403: problem,
        },
      },
    };
  }
  schemas.Problem = {
    type: "object",
    properties: {
      status: { type: "integer" },
      title: { type: "string" },
      errors: { type: "array", items: { type: "object" } },
    },
  };
  const openapi = {
    openapi: "3.1.0",
    info: { title: ir.app.name, version: "1", description: ir.app.description ?? "" },
    paths,
    components: {
      schemas,
      securitySchemes: {
        key: { type: "http", scheme: "bearer", description: "A key made on the users page" },
      },
    },
    security: [{ key: [] }],
  };
  // What a stranger is shown (api-only.md §3.4): the reading and adding anyone may do, no key.
  const { visitors } = apiParts(ir, auth, t);
  const visitorPaths: Record<string, unknown> = {};
  for (const { model, n, path } of models) {
    const list = paths[`/api/v1/${path}`] as Record<string, unknown>;
    const one = paths[`/api/v1/${path}/{id}`] as Record<string, unknown>;
    const read = visitors.read.includes(model.name);
    const add = visitors.create.includes(model.name);
    if (read || add)
      visitorPaths[`/api/v1/${path}`] = {
        ...(read
          ? { get: { ...(list.get as object), summary: `${n.pluralLabel} anyone may read` } }
          : {}),
        ...(add ? { post: list.post } : {}),
      };
    if (read) visitorPaths[`/api/v1/${path}/{id}`] = { parameters: one.parameters, get: one.get };
  }
  // Only the visitors' models' schemas: a closed app names no model or field to a stranger.
  const shown = [...visitors.read, ...visitors.create, "Problem"];
  const visitorApi = {
    openapi: openapi.openapi,
    info: openapi.info,
    paths: visitorPaths,
    components: {
      schemas: Object.fromEntries(Object.entries(schemas).filter(([k]) => shown.includes(k))),
    },
  };
  // What each role is shown (T821 #4): the paths and methods its role may use, and the schemas of
  // the kinds it may read or add; a key reads as its role, so it sees its role's.
  const byRole: [string, unknown][] = [];
  if (auth.signIn !== "none")
    for (const role of auth.roles.map((r) => r.name)) {
      const may = (a: Allowed) => roleMay(a, role);
      const rolePaths: Record<string, unknown> = {};
      const keep = (at: string, methods: Record<string, boolean>) => {
        const entry = paths[at] as Record<string, unknown> | undefined;
        if (!entry) return;
        const kept = Object.fromEntries(
          Object.entries(entry).filter(([k]) => k === "parameters" || methods[k]),
        );
        if (Object.keys(kept).some((k) => k !== "parameters")) rolePaths[at] = kept;
      };
      const kinds: string[] = [];
      for (const { model, path } of models) {
        const a = modelAccess(model, auth);
        const [read, create, write, remove] = [
          may(a.read),
          may(a.create),
          may(a.write),
          may(a.delete),
        ];
        // Its schema wherever the role may do anything with it: no reference left dangling.
        if (read || create || write || remove) kinds.push(model.name);
        keep(`/api/v1/${path}`, { get: read, post: create });
        keep(`/api/v1/${path}/{id}`, { get: read, patch: write, put: write, delete: remove });
        keep(`/api/v1/${path}/{id}/restore`, { post: remove });
      }
      // Each action at its own address: on a record, or on the kind (a combine, a run on rows).
      for (const action of actions) {
        if (!may(actionAccess(action, auth, ir.models))) continue;
        const path = models.find((m) => m.model.name === action.on)?.path;
        keep(
          action.merge?.into === "new"
            ? `/api/v1/${path}/actions/${action.name}`
            : `/api/v1/${path}/{id}/actions/${action.name}`,
          { post: true },
        );
      }
      for (const action of rowsActions) {
        if (!may(actionAccess(action, auth, ir.models))) continue;
        const path = models.find((m) => m.model.name === action.rows.model)?.path;
        keep(`/api/v1/${path}/actions/${action.name}`, { post: true });
      }
      byRole.push([
        role,
        {
          ...openapi,
          paths: rolePaths,
          components: {
            ...openapi.components,
            schemas: Object.fromEntries(
              Object.entries(schemas).filter(([k]) => k === "Problem" || kinds.includes(k)),
            ),
          },
        },
      ]);
    }
  return `${HEADER}// The API's conversions (docs/design/integrations.md §2): records as programs read them (the
// spec's field names, amounts as decimal texts, times as ISO texts) and their values back, checked
// by each model's own schema, as a form's are.
import { BadInput } from "#/kit/api.server";
${conversionsCode(models, ir.app.timezone)}

/** The whole API in the OpenAPI format, for tools and agents. */
export const OPENAPI = ${JSON.stringify(openapi, null, 2)};

/** What a stranger is shown: the reading and adding anyone may do; nothing in a closed app. */
export const VISITOR_OPENAPI = ${JSON.stringify(visitorApi, null, 2)};

/** What each role is shown, by role: the paths, methods and kinds the role may use. */
export const OPENAPI_BY_ROLE: ReadonlyMap<string, unknown> = new Map(${JSON.stringify(byRole, null, 2)});
`;
}
