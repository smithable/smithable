import {
  type AuthIR,
  emptyContent,
  type SpecIR,
  validateAuth,
  validateSpec,
} from "@smithable/core";
import { expect, test, vi } from "vitest";
import { generateApp } from "./generate.js";

// csv-read.ts is core's csv.ts, copied into each app (scripts/embed.mjs).
vi.mock("./csv-read", () => import("../../core/src/csv.js"));

// A list as CSV through the API stops at 10,000 records, and says so (T5004).
const ir = validateSpec({
  path: "smithable.yml",
  text: "smithable: 0.1\napp: { name: Acme }\nmodels:\n  Message:\n    fields: { text: string! }\npages:\n  messages: { crud: Message }\n  team: { users: manage }\n",
}).ir as SpecIR;
const auth = validateAuth(
  {
    path: "smithable.auth.yml",
    text: "smithableAuth: 0.1\nsignIn: { providers: [google] }\ndefaultAccess: shared\nroles: { admin: {} }\npublic: { read: [Message] }\napi: { models: all }\n",
  },
  ir,
).auth as AuthIR;
const files = generateApp(ir, { smithableVersion: "0.0.0", auth, content: emptyContent() });
const file = (path: string) => files.find((f) => f.path === path)?.content ?? "";

/** The generated route's answer, its data giving `shown` of `total` records. */
const answer = async (shown: number, total: number) => {
  // The kit's csvName, as the app gets it (a path the build does not follow).
  const kit: string = "../templates/src/kit/csv.ts";
  const { csvName } = (await import(kit)) as { csvName: unknown };
  const code = file("src/routes/api/v1/messages[.]csv.ts");
  const route = code
    .slice(code.indexOf("export const Route"))
    .replace("export const Route =", "return")
    .replace("items as never", "items");
  let asked: { limit?: number } = {};
  const data = {
    find: async (_viewer: unknown, options: { limit?: number }) => {
      asked = options;
      return { items: Array.from({ length: shown }, () => ({})), total };
    },
  };
  type Get = (context: { request: Request }) => Promise<Response>;
  const made = new Function(
    "createFileRoute",
    "openApiCall",
    "messageData",
    "messageUi",
    "app",
    "csvName",
    "csvOf",
    "whereFromQuery",
    route,
  )(
    () => (options: unknown) => options,
    (_request: Request, run: (viewer: null) => Promise<Response>) => run(null),
    data,
    {},
    { timeZone: "UTC" },
    csvName,
    () => "",
    () => undefined,
  ) as { server: { handlers: { GET: Get } } };
  const response = await made.server.handlers.GET({
    request: new Request("https://acme.test/api/v1/messages.csv"),
  });
  return { response, limit: asked.limit };
};

test("a cut CSV says so in its name and headers, a whole one is named plainly", async () => {
  const cut = await answer(2, 5);
  expect(cut.limit).toBe(10_000);
  expect(cut.response.headers.get("Content-Disposition")).toMatch(
    /filename="messages-\d{4}-\d\d-\d\d-2-of-5\.csv"$/,
  );
  expect(cut.response.headers.get("X-Total-Count")).toBe("5");
  expect(cut.response.headers.get("X-Rows")).toBe("2");

  const whole = await answer(2, 2);
  expect(whole.response.headers.get("Content-Disposition")).toMatch(
    /filename="messages-\d{4}-\d\d-\d\d\.csv"$/,
  );
  expect(whole.response.headers.get("X-Total-Count")).toBe("2");
  expect(whole.response.headers.get("X-Rows")).toBe("2");
});

test("the API's description points to the paged list, for a key and for a visitor", () => {
  const described = file("src/generated/api.server.ts").split(
    "The same list as CSV is at /api/v1/messages.csv",
  );
  // The keyed document, the visitors' and the one role's.
  expect(described.length).toBeGreaterThan(3);
});
