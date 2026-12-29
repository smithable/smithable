// A setup change through Studio's own Apply: the hosted service's alone, and no change of the owner's.
import { writeFileSync } from "node:fs";
import type { IncomingHttpHeaders } from "node:http";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { ensureRepository, git } from "./git.js";
import { holdSecrets, releaseSecretsForTests } from "./secrets.js";
import type { Exchange, StudioContext } from "./studio-context.js";
import { SETUP_TOKEN_HEADER, setupTokenFor } from "./studio-op-checks.js";
import { opRoute } from "./studio-routes-op.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";
import { undoLatest } from "./undo.js";

vi.mock("./generate.js", () => ({ generate: vi.fn(async () => 0) }));

const TOKEN = "studio-token";
const PROOF = { [SETUP_TOKEN_HEADER]: setupTokenFor(TOKEN) };
const ZONE = { name: "setApp", args: { timezone: "Europe/Mariehamn" } };
let dir = "";
const git1 = (...args: string[]) => git(dir, args).out;

beforeEach(() => {
  dir = tempDir("smithable-op-route-");
  writeFileSync(
    join(dir, "smithable.yml"),
    "smithable: 0.1\napp: { name: Shop }\nmodels:\n  Customer: { fields: { name: string! } }\npages:\n  customers: { crud: Customer }\n",
  );
  writeFileSync(join(dir, "smithable.auth.yml"), "smithableAuth: 0.1\nsignIn: none\n");
  ensureRepository(dir);
  holdSecrets({ SMITHABLE_STUDIO_TOKEN: TOKEN });
});
afterEach(releaseSecretsForTests);

async function op(data: Record<string, unknown>, headers: IncomingHttpHeaders = {}) {
  let answer: Record<string, unknown> = {};
  let status = 200;
  const ctx = {
    dir,
    lookProject: "this",
    pictureOffers: new Map(),
    inkWash: { read: () => undefined, clear: () => {} },
    installed: () => "",
    timeChange: () => ({}),
    capture: async (work: (io: object) => Promise<number>) => {
      const io = captureIo();
      const code = await work(io);
      return { ok: code === 0, output: io.stdout + io.stderr };
    },
    restored: vi.fn(),
    changed: vi.fn(),
    offerReport: () => undefined,
  } as unknown as StudioContext;
  const x = {
    req: { method: "POST", headers },
    url: new URL("http://studio/api/op"),
    json: (value: Record<string, unknown>, code = 200) => {
      answer = value;
      status = code;
      return true;
    },
    body: async () => data,
  } as unknown as Exchange;
  expect(await opRoute(ctx, x)).toBe(true);
  return { answer, status };
}

test("the service's setup change is made, and undo passes over it", async () => {
  const start = git1("rev-parse", "HEAD");
  const { answer } = await op({ setup: ZONE }, PROOF);
  expect(answer, String(answer.output)).toMatchObject({ ok: true, setup: true });
  expect(git1("rev-parse", "HEAD^")).toBe(start);
  expect(git1("show", "HEAD:smithable.yml")).toContain("Europe/Mariehamn");
  expect(git1("log", "-1", "--format=%B")).toMatch(/^Smithable-Setup: /m);
  const made = git1("rev-parse", "HEAD");
  await undoLatest(dir, captureIo());
  expect(git1("rev-parse", "HEAD")).toBe(made);
});

test("the same change without the word is the owner's own, whatever its headers", async () => {
  expect((await op(ZONE, PROOF)).answer).toMatchObject({ ok: true });
  expect(git1("log", "-1", "--format=%B")).not.toContain("Smithable-Setup");
});

test("nobody else can ask for one: Studio's token itself is on a person's requests too", async () => {
  const start = git1("rev-parse", "HEAD");
  for (const headers of [
    {},
    { "x-smithable-studio-token": TOKEN },
    { [SETUP_TOKEN_HEADER]: TOKEN },
    { [SETUP_TOKEN_HEADER]: setupTokenFor("another") },
  ])
    for (const setup of [ZONE, {}, true, false, "yes"])
      expect((await op({ ...ZONE, setup }, headers)).status).toBe(403);
  // On a person's own machine there is no token, and so no service.
  releaseSecretsForTests();
  expect((await op({ setup: ZONE }, PROOF)).status).toBe(403);
  expect(git1("rev-parse", "HEAD")).toBe(start);
});

test("only what sets a project up may be asked for so", async () => {
  const start = git1("rev-parse", "HEAD");
  const field = { model: "Customer", field: "phone", type: "phone" };
  expect((await op({ setup: { name: "addField", args: field } }, PROOF)).status).toBe(400);
  const batch = { operations: [{ op: "setApp", args: ZONE.args }] };
  expect((await op({ setup: { name: "batch", args: batch } }, PROOF)).status).toBe(400);
  expect(git1("rev-parse", "HEAD")).toBe(start);
});

test("the footer's line may be turned on as a setup change, and undo passes over it", async () => {
  const start = git1("rev-parse", "HEAD");
  const { answer } = await op(
    { setup: { name: "setBuiltWith", args: { value: "on" } }, confirm: true },
    PROOF,
  );
  expect(answer, String(answer.output)).toMatchObject({ ok: true, setup: true });
  expect(git1("rev-parse", "HEAD^")).toBe(start);
  expect(git1("show", "HEAD:smithable.ux.yml")).toContain("builtWith: true");
  expect(git1("log", "-1", "--format=%B")).toMatch(/^Smithable-Setup: /m);
  const made = git1("rev-parse", "HEAD");
  await undoLatest(dir, captureIo());
  expect(git1("rev-parse", "HEAD")).toBe(made);
});

test("a setup change never takes the footer's line off, nor brings anything beside it", async () => {
  const start = git1("rev-parse", "HEAD");
  for (const args of [{ value: "off" }, undefined, {}, { value: "on", more: 1 }, { value: true }])
    expect(
      (await op({ setup: { name: "setBuiltWith", args } }, PROOF)).status,
      JSON.stringify(args),
    ).toBe(400);
  const beside = { setup: { name: "setBuiltWith", args: { value: "on" } }, args: {} };
  expect((await op(beside, PROOF)).status).toBe(400);
  expect(git1("rev-parse", "HEAD")).toBe(start);
});

test("a setup request names its change inside the word, and holds nothing beside it", async () => {
  const start = git1("rev-parse", "HEAD");
  const picture = { path: "public/a.png", data: "" };
  for (const asks of [
    { ...ZONE, setup: ZONE },
    { ...ZONE, setup: null },
    { "": 1, ...ZONE, setup: ZONE },
    { setup: ZONE, args: {} },
    { setup: { name: { toString: null } } },
    { setup: ZONE, file: picture },
    { setup: ZONE, pictureOffer: "1" },
    { setup: null },
    { setup: "setApp" },
    { setup: [ZONE] },
    { setup: { ...ZONE, name: ["setApp"] } },
  ])
    expect((await op(asks, PROOF)).status, JSON.stringify(asks)).toBe(400);
  expect(git1("rev-parse", "HEAD")).toBe(start);
});

test("a Studio that does not know the word finds no change in the same request", async () => {
  const start = git1("rev-parse", "HEAD");
  // As such a one reads it: the name and the arguments beside `setup`, and there are none.
  const { answer, status } = await op({});
  // What the service tells such a one by: an ordinary answer, no refusal.
  expect(status).toBe(200);
  expect(answer.ok).toBe(false);
  expect(answer).not.toHaveProperty("setup");
  expect(git1("rev-parse", "HEAD")).toBe(start);
});

test("the administrator is set as the service asks for it, with nothing to confirm", async () => {
  writeFileSync(
    join(dir, "smithable.auth.yml"),
    "smithableAuth: 0.1\nsignIn: { providers: [email] }\ndefaultAccess: private\nadmins: [first@example.com]\n",
  );
  git1("commit", "-qam", "sign-in");
  const setup = { name: "setAdmins", args: { admins: ["owner@example.com"] } };
  const { answer } = await op({ setup, confirm: true }, PROOF);
  expect(answer, String(answer.output)).toMatchObject({ ok: true, setup: true });
  expect(git1("show", "HEAD:smithable.auth.yml")).toContain("owner@example.com");
  expect(git1("log", "-1", "--format=%B")).toMatch(/^Smithable-Setup: /m);
});

test("a refusal comes with its hint, and with plain words beside what the tool printed", async () => {
  const { answer } = await op({ name: "removePage", args: { page: "customer" } });
  expect(answer).toMatchObject({
    ok: false,
    output: 'There is no page named "customer".\n    hint: Did you mean "customers"?\n',
    plain: "There is no page called “Customer”. Did you mean “Customers”?",
  });
  // Refused for the file it would make: the errors' own plain words.
  const search = await op({ name: "setSearch", args: { page: "customers", fields: ["nam"] } });
  expect(search.answer).toMatchObject({
    ok: false,
    plain: "“Customer” has no field called “Nam”. Did you mean “Name”?",
  });
});
