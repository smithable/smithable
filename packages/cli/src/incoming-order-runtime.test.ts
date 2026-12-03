import { createHash, timingSafeEqual } from "node:crypto";
import { stripTypeScriptTypes } from "node:module";
import { setImmediate } from "node:timers/promises";
import { generateApp } from "@smithable/adapter-tanstack";
import { validateAuth, validateSpec } from "@smithable/core";
import { expect, test } from "vitest";

test("a repeat cannot acknowledge a still-pending incoming job as completed", async () => {
  const { ir } = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Tasks }
models:
  Task:
    fields: { title: string! }
incoming:
  syncTask: { custom: true, id: "{event.id}" }
`,
  });
  const { auth } = validateAuth({
    path: "smithable.auth.yml",
    text: "smithableAuth: 0.1\nsignIn: none\n",
  });
  if (!ir || !auth) throw new Error("Invalid incoming fixture");
  const route = generateApp(ir, { smithableVersion: "0.0.0", auth }).find(
    (file) => file.path === "src/routes/incoming/syncTask.ts",
  );
  if (!route) throw new Error("Missing incoming fixture route");
  const running = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<void>();
  const seen = new Set<string>();
  let calls = 0;
  let completed = false;
  const bindings = {
    createHash,
    timingSafeEqual,
    createFileRoute: () => (config: unknown) => config,
    boundedBody: async (request: Request) => new Uint8Array(await request.arrayBuffer()),
    process: { env: { INCOMING_SYNCTASK_SECRET: "fixture" } },
    incomingSeen: { name: "name", key: "key", at: "at" },
    eq: () => true,
    lt: () => false,
    and: () => true,
    db: {
      delete: () => ({ where: () => ({ run: () => ({ changes: 0 }) }) }),
      insert: () => ({
        values: ({ key }: { key: string }) => ({
          onConflictDoUpdate: () => ({
            run: () => {
              if (seen.has(key)) return { changes: 0 };
              seen.add(key);
              return { changes: 1 };
            },
          }),
        }),
      }),
    },
    handle: async () => {
      if (++calls !== 1) throw new Error("The same job ran twice");
      running.resolve();
      await finish.promise;
      completed = true;
    },
  };
  const source = route.content.replace(/^import[\s\S]*?;\n/gm, "").replace(/^export /gm, "");
  const post = new Function(
    ...Object.keys(bindings),
    `${stripTypeScriptTypes(source)}\nreturn Route.server.handlers.POST;`,
  )(...Object.values(bindings)) as (args: { request: Request }) => Promise<Response>;
  const send = () =>
    post({
      request: new Request("http://fixture.invalid/incoming/syncTask", {
        method: "POST",
        body: JSON.stringify({ event: { id: "task-sync" } }),
        headers: { authorization: "Bearer fixture" },
      }),
    });
  const first = send();
  let earlySuccess = false;
  let repeat: Promise<Response> | undefined;
  try {
    expect(
      await Promise.race([running.promise.then(() => "started"), first.then(() => "answered")]),
    ).toBe("started");
    repeat = send().then((response) => {
      if (!completed && response.status === 200) earlySuccess = true;
      return response;
    });
    await setImmediate();
  } finally {
    finish.resolve();
    await Promise.all([first, repeat]);
  }
  expect((await first).status).toBe(200);
  expect(calls).toBe(1);
  expect(earlySuccess).toBe(false);
});
