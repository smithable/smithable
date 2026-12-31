// Two limits an owner sets in the spec, shown by running the generated app's own code: a model
// `api.except` names is not offered to programs or assistants, and a mailed link ends after its
// `viewDays`. Were either lost on the way to the app, more would be open than was asked for.
// biome-ignore lint/correctness/noNodejsModules: the test runs on Node and strips the types of generated code
import { stripTypeScriptTypes } from "node:module";
import {
  type AuthIR,
  type ContentIR,
  type SpecIR,
  validateAuth,
  validateContent,
  validateSpec,
} from "@smithable/core";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { generateApp } from "./generate.js";

type Row = Record<string, unknown>;
type Module = Record<string, unknown>;

// The kit's refusals as Vitest loads them: Node strips types, but not a constructor's `readonly`.
const refusalPath: string = "../templates/src/kit/refusal.ts";
const refusal = (await import(refusalPath)) as Module;

/** The generated files of an app; a text with an error in it fails here, not as a missing limit. */
function build(spec: string, access: string, texts: string): Map<string, string> {
  const sound = <T extends { diagnostics: { severity: string; message: string }[] }>(read: T) => {
    expect(read.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    return read;
  };
  const ir = sound(validateSpec({ path: "smithable.yml", text: spec })).ir as SpecIR;
  const auth = sound(validateAuth({ path: "smithable.auth.yml", text: access }, ir)).auth as AuthIR;
  const content = sound(validateContent({ path: "smithable.content.yml", text: texts }, ir))
    .content as ContentIR;
  return new Map(
    generateApp(ir, { smithableVersion: "0.0.0", auth, content }).map((f) => [f.path, f.content]),
  );
}

/**
 * Runs a generated file with what it imports: `given` first (the packages and the database an
 * installed app has), then Node's own modules, then the app's other files, each run once.
 */
function runner(files: Map<string, string>, given: Record<string, Module>) {
  const done = new Map<string, Module>();
  const run = (path: string): Module => {
    const before = done.get(path);
    if (before) return before;
    const source = files.get(path);
    if (source === undefined) throw new Error(`No generated file ${path}.`);
    const exports: Module = {};
    done.set(path, exports);
    const names: string[] = [];
    // A page's component is the browser's: only what the server runs of it is run here.
    const code = stripTypeScriptTypes(
      source.replace(/\nfunction \w+Page\(\) \{[\s\S]*$/, "").replace(/^ {2}component: .*$/m, ""),
    )
      .replace(/^import \* as (\w+) from ("[^"]+");/gm, "const $1 = use($2);")
      .replace(
        /^import \{([^}]*)\}\s*from ("[^"]+");/gm,
        (_, list: string, from: string) =>
          `const {${list.replace(/(\w+) as (\w+)/g, "$1: $2")}} = use(${from});`,
      )
      .replace(/^export \{([^}]*)\}(?: from ("[^"]+"))?;/gm, (_, list: string, from?: string) => {
        for (const name of list.split(",").map((n) => n.trim()))
          if (name) names.push(from ? `${name}: use(${from}).${name}` : name);
        return "";
      })
      .replace(/^export ((?:async )?function|class|const|let) (\w+)/gm, (_, kind, name) => {
        names.push(name);
        return `${kind} ${name}`;
      })
      .replace(/import\.meta\b/g, "({ env: {} })");
    const use = (from: string): Module => {
      const at = from.startsWith("#/")
        ? `src/${from.slice(2)}`
        : from.startsWith(".")
          ? new URL(from, `file:///${path}`).pathname.slice(1)
          : from;
      const stand = given[at];
      if (stand) return stand;
      if (at === "src/kit/refusal") return refusal;
      if (from.startsWith("node:")) return process.getBuiltinModule(from) as unknown as Module;
      return run(`${at}.ts`);
    };
    Object.assign(exports, new Function("use", `${code}\nreturn { ${names.join(", ")} };`)(use));
    return exports;
  };
  return run;
}

/** The request as TanStack Start hands it to the server's code. */
const server = { getRequestHeaders: () => new Headers(), getRequestIP: () => "192.0.2.1" };

/** What createFileRoute is given, by the address it is given for. */
const createFileRoute = (path: string) => (options: Row) => ({ path, ...options });

// The app's API and its assistants' tools (docs/design/integrations.md §2, §5b).

type Route = {
  path: string;
  server: {
    handlers: Record<
      string,
      (at: { request: Request; params: Record<string, string> }) => Promise<Response>
    >;
  };
};

/** Calls an app's API and its assistants' endpoint as a program would: by address, with `key` or without one. */
function caller(files: Map<string, string>, run: (path: string) => Module) {
  const routes = [...files.keys()]
    .filter((path) => /^src\/routes\/(api\/v1\/|mcp\.ts$)/.test(path))
    .map((path) => run(path).Route as Route);
  /** The answer at an address, or undefined where the app has nothing at it. */
  const call = async (
    method: string,
    address: string,
    body?: unknown,
    key: string | boolean = true,
  ) => {
    const url = new URL(address, "http://app.test");
    const parts = url.pathname.split("/");
    for (const route of routes) {
      const wanted = route.path.replace(/\/$/, "").split("/");
      const handler = route.server.handlers[method];
      if (
        !handler ||
        wanted.length !== parts.length ||
        !wanted.every((part, i) => part.startsWith("$") || part === parts[i])
      )
        continue;
      const params = Object.fromEntries(
        wanted.flatMap((part, i) =>
          part.startsWith("$") ? [[part.slice(1), parts[i] as string]] : [],
        ),
      );
      const request = new Request(url, {
        method,
        headers: key ? { authorization: `Bearer ${key === true ? "key" : key}` } : {},
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      return handler({ request, params });
    }
    return undefined;
  };
  /** One message to the assistants' endpoint, as its answer's text. */
  const tool = async (method: string, params: Row = {}, key: string | boolean = true) =>
    (await call("POST", "/mcp", { jsonrpc: "2.0", id: 1, method, params }, key))?.text() ?? "";
  return { call, tool };
}

/** An app whose API offers all but what `left` says, called as a program would: by address. */
function apiApp(left = "") {
  const files = build(
    `smithable: 0.1
app: { name: Workshop }
models:
  Customer:
    fields:
      name: string!
      payslips: Payslip[]
  Payslip:
    trash: true
    fields: { title: string!, customer: Customer!, status: { type: draft | paid, default: draft } }
actions:
  approve: { on: Payslip, when: { status: draft }, set: { status: paid } }
pages:
  customers: { crud: Customer }
  payslips: { crud: Payslip, actions: [approve] }
  team: { users: manage }
`,
    `smithableAuth: 0.1
signIn: { providers: [google] }
defaultAccess: shared
roles: { admin: {} }
public: { read: [Customer, Payslip], create: [Payslip] }
api: { models: all${left}, actions: all, assistants: { delete: true } }
`,
    "smithableContent: 0.1\n",
  );
  // Each kind's data functions: they give one record and say they were asked.
  const asked: string[] = [];
  const data = (kind: string, row: Row) =>
    new Proxy({} as Row, {
      get: (_, name) => () => {
        asked.push(`${kind}.${String(name)}`);
        if (name === "find") return { items: [row], total: 1 };
        if (name === "trash") return [{ ...row, deletedAt: new Date(0) }];
        if (name === "restore") return { restored: 1 };
        if (name === "measure") return 1;
        if (name === "remove" || name === "trashed") return undefined;
        return row;
      },
    });
  const customer = { id: 1, name: "Maja" };
  const payslip = { id: 1, title: "May 2026", customerId: 1, status: "draft" };
  const parse = (values: unknown) => values;
  const run = runner(files, {
    "@tanstack/react-router": { createFileRoute },
    "@tanstack/react-start/server": server,
    "drizzle-orm": {},
    zod: { ZodError: class extends Error {} },
    "src/generated/keys.server": {
      keyViewer: (header: string | null) =>
        header === "Bearer key" ? { id: "key:1", role: "admin", name: "Key", email: "" } : null,
    },
    "src/lib/viewer.server": { currentViewer: () => null },
    "src/kit/import.server": {
      importItems: async (_viewer: unknown, kind: string) => {
        asked.push(`${kind}.import`);
        return { results: [], undo: 1 };
      },
    },
    "src/generated/customer": { customerUi: { fields: [] } },
    "src/generated/customer.schema": { customerSchema: { parse } },
    "src/generated/customer.server": { customerData: data("Customer", customer) },
    "src/generated/customer.import.server": { undoCustomersImport: () => ({ removed: 1 }) },
    "src/generated/payslip": { payslipUi: { fields: [] } },
    "src/generated/payslip.schema": { payslipSchema: { parse } },
    "src/generated/payslip.server": { payslipData: data("Payslip", payslip) },
    "src/generated/payslip.import.server": { undoPayslipsImport: () => ({ removed: 1 }) },
    "src/generated/actions/approve.server": { runApprove: () => payslip },
  });
  return { asked, ...caller(files, run) };
}

const EXCEPT = ", except: [Payslip]";
/** Every address the API has for a kind of record, with what is sent there. */
const ADDRESSES = [
  ["GET", "/api/v1/payslips"],
  ["GET", "/api/v1/payslips?trashed=true"],
  ["GET", "/api/v1/payslips.csv"],
  ["POST", "/api/v1/payslips", { title: "June 2026" }],
  ["POST", "/api/v1/payslips", [{ title: "June 2026" }]],
  ["DELETE", "/api/v1/payslips/imports/1"],
  ["GET", "/api/v1/payslips/1"],
  ["PATCH", "/api/v1/payslips/1", { title: "June 2026" }],
  ["DELETE", "/api/v1/payslips/1"],
  ["POST", "/api/v1/payslips/1/restore"],
  ["POST", "/api/v1/payslips/1/actions/approve"],
] as const;
/** The assistants' tools, each called on the kind. */
const TOOLS = [
  ["find", { kind: "Payslip" }],
  ["measure", { kind: "Payslip", of: "count" }],
  ["read", { kind: "Payslip", id: 1 }],
  ["add", { kind: "Payslip", values: { title: "June 2026" } }],
  ["change", { kind: "Payslip", id: 1, values: { title: "June 2026" } }],
  ["delete", { kind: "Payslip", id: 1 }],
  ["describe", { kind: "Payslip" }],
  ["run", { action: "approve", id: 1 }],
  ["run", { action: "restorePayslip", id: 1 }],
] as const;

test("a model the API excepts has no address in the generated app, for a key or a visitor", async () => {
  // Without the exception every address answers, so the list below is the app's own.
  const open = apiApp();
  for (const [method, address, body] of ADDRESSES)
    expect((await open.call(method, address, body))?.ok, `${method} ${address}`).toBe(true);
  expect((await open.call("GET", "/api/v1/payslips", undefined, false))?.ok).toBe(true);
  expect(open.asked).toContain("Payslip.find");

  const { asked, call } = apiApp(EXCEPT);
  for (const [method, address, body] of ADDRESSES)
    for (const key of [true, false])
      expect(await call(method, address, body, key), `${method} ${address}`).toBeUndefined();
  // The model beside it is still offered, and says nothing of the one left out.
  const customers = await call("GET", "/api/v1/customers");
  expect(await customers?.json()).toMatchObject({ items: [{ id: 1, name: "Maja" }], total: 1 });
  expect(asked).toEqual(["Customer.find"]);
});

test("the API's description names an excepted model to nobody", async () => {
  const described = async (left: string, key: boolean) =>
    (await apiApp(left).call("GET", "/api/v1/openapi.json", undefined, key))?.text();
  for (const key of [true, false]) {
    expect(await described("", key)).toMatch(/payslip/i);
    const text = await described(EXCEPT, key);
    expect(text).toContain("/api/v1/customers");
    expect(text).not.toMatch(/payslip|approve/i);
  }
});

test("the API describes paginated lists and gives each visible operation a stable name", async () => {
  type Operation = {
    operationId?: string;
    responses: Record<number, { content: Record<string, { schema: unknown }> }>;
  };
  const { call } = apiApp();
  for (const key of [true, false]) {
    const document = (await (
      await call("GET", "/api/v1/openapi.json", undefined, key)
    )?.json()) as {
      paths: Record<string, Record<string, Operation>>;
      components: { schemas: Record<string, unknown> };
    };
    const { paths, components } = document;
    const list = paths["/api/v1/payslips"]?.get;
    expect(list?.operationId).toBe("payslipsList");
    const schema = list?.responses[200]?.content["application/json"]?.schema;
    expect(schema).toEqual({
      type: "object",
      required: ["items", "page", "pages", "total"],
      properties: {
        items: { type: "array", items: { $ref: "#/components/schemas/Payslip" } },
        page: { type: "integer" },
        pages: { type: "integer" },
        total: { type: "integer" },
        sums: { type: "object", additionalProperties: { type: ["number", "null"] } },
      },
    });
    expect(components.schemas.Payslip).toBeDefined();
    expect(paths["/api/v1/payslips"]?.post?.operationId).toBe("payslipsAdd");
    const record = paths["/api/v1/payslips/{id}"];
    expect(record?.get?.operationId).toBe("payslipsGet");
    if (key) {
      expect(record?.patch?.operationId).toBe("payslipsChange");
      expect(record?.delete?.operationId).toBe("payslipsDelete");
      expect(paths["/api/v1/payslips/{id}/restore"]?.post?.operationId).toBe("payslipsRestore");
      expect(paths["/api/v1/payslips/{id}/actions/approve"]?.post?.operationId).toBe(
        "action_approve",
      );
    } else {
      expect(record?.patch).toBeUndefined();
      expect(record?.delete).toBeUndefined();
      expect(paths["/api/v1/payslips/{id}/restore"]).toBeUndefined();
      expect(paths["/api/v1/payslips/{id}/actions/approve"]).toBeUndefined();
    }
    const ids = Object.values(paths)
      .flatMap((route) => Object.entries(route).filter(([method]) => method !== "parameters"))
      .map(([, operation]) => operation.operationId);
    expect(ids).not.toContain(undefined);
    expect(new Set(ids).size).toBe(ids.length);
  }
});

test("assistants are offered no tool on an excepted model, and a call that names it is refused", async () => {
  const open = apiApp();
  for (const [name, args] of TOOLS)
    expect(await open.tool("tools/call", { name, arguments: args }), name).not.toContain("isError");

  const { asked, tool } = apiApp(EXCEPT);
  for (const key of [true, false]) {
    for (const method of ["initialize", "tools/list"]) {
      expect(await open.tool(method, {}, key)).toMatch(/payslip/i);
      const text = await tool(method, {}, key);
      expect(text).toContain("Customer");
      expect(text).not.toMatch(/payslip|approve/i);
    }
    for (const [name, args] of TOOLS)
      expect(await tool("tools/call", { name, arguments: args }, key), name).toContain(
        '"isError":true',
      );
  }
  expect(asked).toEqual([]);
});

/** An app with an amount worked out and a state only its action sets; `readable`: whether the caller may read what it saved, else how many times it is found first. */
function savingApp(readable = true, found = 1) {
  const files = build(
    `smithable: 0.1
app: { name: Workshop }
models:
  Repair:
    fields:
      title: string!
      mechanic: User!
      price: money!
      withTax: { type: money, formula: price * 1.25 }
      state: { type: open | done, default: open, by: app }
  Memo:
    ownedBy: author
    fields: { text: string!, author: User }
actions:
  finish: { on: Repair, when: { state: open }, set: { state: done } }
pages:
  repairs: { crud: Repair, actions: [finish] }
  memos: { crud: Memo }
  team: { users: manage }
`,
    `smithableAuth: 0.1
signIn: { providers: [google] }
defaultAccess: private
roles:
  admin: all
  desk: { pages: all, read: all, create: [Repair] }
  bench: { pages: all, create: [Memo] }
defaultRole: bench
api: { models: all, actions: all, assistants: true }
`,
    "smithableContent: 0.1\n",
  );
  // As the data functions give it: a save answers the row as stored, a read with what is worked out.
  const stored = { id: 1, title: "Gears", mechanicId: "u1", price: 10000, state: "open" };
  const saved: unknown[] = [];
  const save = (values: unknown) => {
    saved.push(values);
    return stored;
  };
  let reads = 0;
  const run = runner(files, {
    "@tanstack/react-router": { createFileRoute },
    "@tanstack/react-start/server": server,
    "drizzle-orm": {},
    zod: { ZodError: class extends Error {} },
    "src/generated/keys.server": {
      keyViewer: (header: string | null) => {
        const role = { "Bearer key": "admin", "Bearer desk": "desk", "Bearer bench": "bench" }[
          header ?? ""
        ];
        return role ? { id: `key:${role}`, role, name: "Key", email: "" } : null;
      },
    },
    "src/lib/viewer.server": { currentViewer: () => null },
    "src/kit/import.server": { importItems: () => ({ results: [] }) },
    "src/generated/user-choices.server": { peopleNamed: () => [{ id: "u1", name: "Maja" }] },
    "src/generated/repair": { repairUi: { fields: [] } },
    "src/generated/repair.schema": { repairSchema: { parse: (values: unknown) => values } },
    "src/generated/repair.server": {
      repairData: {
        create: (_: unknown, values: unknown) => save(values),
        update: (_: unknown, _id: number, values: unknown) => save(values),
        get: () => (readable || reads++ < found ? { ...stored, withTax: 12500 } : null),
      },
    },
    "src/generated/repair.import.server": { undoRepairsImport: () => ({ removed: 1 }) },
    "src/generated/memo": { memoUi: { fields: [] } },
    "src/generated/memo.schema": { memoSchema: {} },
    "src/generated/memo.server": { memoData: {} },
    "src/generated/memo.import.server": { undoMemosImport: () => ({ removed: 1 }) },
    "src/generated/actions/finish.server": { runFinish: () => save({ state: "done" }) },
  });
  return { saved, ...caller(files, run) };
}

const REPAIR = { title: "Gears", mechanic: "u1", price: "100.00" };

test("the answer to a save is the record as a read gives it, with what is worked out", async () => {
  const app = savingApp();
  const read = await (await app.call("GET", "/api/v1/repairs/1"))?.json();
  expect(read).toMatchObject({ id: 1, price: "100.00", withTax: "125.00" });
  for (const [method, address, body] of [
    ["POST", "/api/v1/repairs", REPAIR],
    ["PATCH", "/api/v1/repairs/1", { title: "Brakes" }],
    ["POST", "/api/v1/repairs/1/actions/finish"],
  ] as const)
    expect(await (await app.call(method, address, body))?.json(), method).toEqual(read);
  for (const [name, args] of [
    ["add", { kind: "Repair", values: REPAIR }],
    ["change", { kind: "Repair", id: 1, values: { title: "Brakes" } }],
    ["run", { action: "finish", id: 1 }],
  ] as const) {
    const text = await app.tool("tools/call", { name, arguments: args });
    expect(text, name).toContain("125.00");
    expect(text, name).not.toContain("isError");
  }
  expect(app.saved).toHaveLength(6);
});

test("the answer to a save the caller may not read back holds its id and what the caller gave", async () => {
  // Found before a change or an action, and not after it; what is added is never found.
  const added = savingApp(false, 0);
  expect(await (await added.call("POST", "/api/v1/repairs", REPAIR))?.json()).toEqual({
    id: 1,
    ...REPAIR,
  });
  const patched = await savingApp(false).call("PATCH", "/api/v1/repairs/1", { title: "Brakes" });
  expect(Object.keys((await patched?.json()) as Row)).toEqual(["id", "title"]);
  const finished = await savingApp(false, 0).call("POST", "/api/v1/repairs/1/actions/finish");
  expect(await finished?.json()).toEqual({ id: 1 });
  // The assistants' tools alike: the mechanic, the state and the times are not told.
  for (const [name, args, found] of [
    ["add", { kind: "Repair", values: { title: "Gears" } }, 0],
    ["change", { kind: "Repair", id: 1, values: { title: "Brakes" } }, 1],
    ["run", { action: "finish", id: 1 }, 1],
  ] as const) {
    const text = await savingApp(false, found).tool("tools/call", { name, arguments: args });
    expect(text, name).not.toContain("isError");
    expect(text, name).not.toMatch(/mechanic|state|100\.00|125\.00|createdAt/);
  }
});

test("a field the app fills is refused with the reason, and nothing is saved", async () => {
  const app = savingApp();
  const why = '"state" is set by the app, so it cannot be given. Fields: title, mechanic, price.';
  for (const [method, address, body] of [
    ["POST", "/api/v1/repairs", { ...REPAIR, state: "done" }],
    ["PATCH", "/api/v1/repairs/1", { state: "done" }],
  ] as const) {
    const answer = await app.call(method, address, body);
    expect(answer?.status, method).toBe(400);
    expect(await answer?.json(), method).toMatchObject({ title: why });
  }
  const added = await app.tool("tools/call", {
    name: "add",
    arguments: { kind: "Repair", values: { ...REPAIR, state: "done" } },
  });
  expect(added).toContain('"isError":true');
  expect(added).toContain("is set by the app");
  expect(app.saved).toEqual([]);
  const described = await app.tool("tools/call", {
    name: "describe",
    arguments: { kind: "Repair" },
  });
  expect(described).toContain("Set by the app, never given.");
  // The description says it too: given back, never asked for.
  const openapi = (await (await app.call("GET", "/api/v1/openapi.json"))?.json()) as {
    components: { schemas: { Repair: { properties: Row; required: string[] } } };
  };
  const { properties, required } = openapi.components.schemas.Repair;
  expect(properties.state).toMatchObject({ readOnly: true });
  expect(required).toEqual(["title", "mechanic", "price"]);
});

test("a key that changes only its own records is told nobody's name", async () => {
  const app = savingApp();
  for (const [key, status] of [
    ["key", 200],
    ["desk", 200],
    ["bench", 404],
  ] as const) {
    expect((await app.call("GET", "/api/v1/users?name=ma", undefined, key))?.status, key).toBe(
      status,
    );
    const listed = await app.tool("tools/list", {}, key);
    expect(listed.includes('"people"'), key).toBe(status === 200);
  }
});

// A mail's link to the copy of the document it was sent with (docs/design/record-documents.md §5).

type Cell = { table: string; name: string };
type Joined = Record<string, Row>;
type Test = (row: Joined) => boolean;
const table = (name: string) =>
  new Proxy({} as Record<string, unknown>, {
    get: (_, key) => (key === "$" ? name : { table: name, name: String(key) }),
  });
const cellOf = (row: Joined, of: unknown) => {
  const cell = of as Cell | null;
  return cell && typeof cell === "object" && "table" in cell ? row[cell.table]?.[cell.name] : of;
};
const compared =
  (fits: (a: never, b: never) => boolean) =>
  (a: unknown, b: unknown): Test =>
  (row) =>
    fits(cellOf(row, a) as never, cellOf(row, b) as never);
/** The conditions as drizzle-orm has them, here a test of a row. */
const conditions = {
  eq: compared((a, b) => a === b),
  gt: compared((a, b) => a > b),
  and:
    (...all: Test[]): Test =>
    (row) =>
      all.every((test) => test(row)),
  isNull:
    (cell: Cell): Test =>
    (row) =>
      cellOf(row, cell) == null,
};

/** A database of rows in memory, with the few calls that sending and opening a link make. */
function memory(rows: Record<string, Row[]>) {
  const from = (found: Joined[], columns: Record<string, Cell>) => ({
    innerJoin: (other: { $: string }, on: Test) =>
      from(
        found
          .flatMap((row) => (rows[other.$] ?? []).map((more) => ({ ...row, [other.$]: more })))
          .filter(on),
        columns,
      ),
    where: (test: Test) => from(found.filter(test), columns),
    get: () =>
      found.map((row) =>
        Object.fromEntries(Object.entries(columns).map(([k, cell]) => [k, cellOf(row, cell)])),
      )[0],
  });
  return {
    select: (columns: Record<string, Cell>) => ({
      from: (t: { $: string }) =>
        from(
          (rows[t.$] ?? []).map((row) => ({ [t.$]: row })),
          columns,
        ),
    }),
    insert: (t: { $: string }) => ({
      values: (values: Row) => {
        const kept = rows[t.$] ?? [];
        rows[t.$] = kept;
        const row = { id: kept.length + 1, ...values };
        const run = () => {
          kept.push(row);
          return { lastInsertRowid: row.id };
        };
        return {
          run,
          returning: () => ({
            all: () => {
              run();
              return [row];
            },
          }),
        };
      },
    }),
  };
}

const SENT = new Date("2026-03-02T09:00:00Z");
const DAY = 24 * 60 * 60_000;
beforeEach(() => {
  vi.useFakeTimers({ now: SENT });
});
afterEach(() => {
  vi.useRealTimers();
});

/** An invoice mailed by the generated app now, and its link opened as whoever has the mail would. */
async function mailed(viewDays: string) {
  const files = build(
    `smithable: 0.1
app: { name: Workshop }
models:
  Customer:
    fields: { name: string!, email: email! }
  Invoice:
    fields: { number: string!, customer: Customer!, status: { type: draft | sent, default: draft } }
actions:
  send: { on: Invoice, when: { status: draft }, set: { status: sent } }
outgoing:
  invoiceSent: { when: send, to: mail, recipient: customer.email${viewDays} }
pages:
  invoices: { crud: Invoice, actions: [send], document: { show: [number] } }
  customers: { crud: Customer }
  team: { users: manage }
`,
    "smithableAuth: 0.1\nsignIn: { providers: [google] }\ndefaultAccess: shared\nroles: { admin: {} }\n",
    'smithableContent: 0.1\noutgoing:\n  invoiceSent: { subject: "Invoice {number}", text: "See it: {view}" }\n',
  );
  const invoice = { id: 7, number: "2026-001", customerId: 1, status: "sent" };
  const rows: Record<string, Row[]> = {
    customers: [{ id: 1, name: "Maja", email: "maja@example.test" }],
    invoices: [invoice],
  };
  const db = memory(rows);
  const notFound = new Error("not found");
  const run = runner(files, {
    "@tanstack/react-router": { createFileRoute, notFound: () => notFound },
    "@tanstack/react-start": {
      // A server function, called as the page's loader calls it.
      createServerFn: () => ({
        validator: (read: (data: unknown) => unknown) => ({
          handler: (answer: (at: Row) => unknown) => async (at: Row) =>
            answer({ data: read(at.data) }),
        }),
      }),
    },
    "@tanstack/react-start/server": server,
    "drizzle-orm": conditions,
    "src/db": { db },
    "src/db/schema": new Proxy({}, { get: (_, name) => table(String(name)) }),
    "src/kit/audit.server": { audit: () => undefined },
    "src/kit/mail": { mailConfigured: () => false, mailAddress: () => undefined },
    "src/kit/Document": {},
    "src/generated/invoice": {},
    "src/generated/invoice.document.server": {
      readInvoiceDocument: () => ({ row: { id: 7, number: "2026-001" }, lines: [] }),
    },
  });
  const viewer = { id: "u1", role: "admin", name: "Olle", email: "olle@example.test" };
  const { outgoing } = run("src/generated/outgoing.server.ts") as {
    outgoing: (...change: unknown[]) => void;
  };
  outgoing(db, viewer, "Invoice", "send", invoice, { ...invoice, status: "draft" });
  const [mail, ...more] = rows.outgoingMail ?? [];
  expect(more).toEqual([]);
  expect(mail?.to).toBe("maja@example.test");
  const token = /\/d\/([\w-]{43})\s/.exec(`${mail?.text}\n`)?.[1];
  expect(token).toBeDefined();
  const { loader } = run("src/routes/d.$token.tsx").Route as {
    loader: (at: { params: { token?: string } }) => Promise<unknown>;
  };
  /** What the link shows at a time after the mail: the document's number, or "not found". */
  return async (after: number) => {
    vi.setSystemTime(SENT.getTime() + after);
    try {
      return ((await loader({ params: { token } })) as { found: { row: Row } }).found.row.number;
    } catch (error) {
      if (error === notFound) return "not found";
      throw error;
    }
  };
}

test.each([
  ["the days given", ", viewDays: 7", 7],
  ["a single day", ", viewDays: 1", 1],
  ["more than the days unsaid", ", viewDays: 90", 90],
  ["sixty days when nothing is said", "", 60],
])("a mailed link opens the sent copy for %s, and not after", async (_, viewDays, days) => {
  const open = await mailed(viewDays);
  expect(await open(0)).toBe("2026-001");
  expect(await open(days * DAY - 1000)).toBe("2026-001");
  expect(await open(days * DAY)).toBe("not found");
  expect(await open(days * DAY + 1000)).toBe("not found");
});
