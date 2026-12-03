import { stripTypeScriptTypes } from "node:module";
import { generateApp } from "@smithable/adapter-tanstack";
import { FILES_MAX, validateAuth, validateSpec } from "@smithable/core";
import { expect, test } from "vitest";

const { ir } = validateSpec({
  path: "smithable.yml",
  text: `smithable: 0.1
app: { name: Tasks }
models:
  Task:
    fields: { title: string!, attachments: files }
pages:
  tasks: { crud: Task }
  team: { users: manage }
`,
});
if (!ir) throw new Error("The attachment fixture spec is invalid");

const { auth } = validateAuth(
  {
    path: "smithable.auth.yml",
    text: `smithableAuth: 0.1
signIn: { providers: [email] }
defaultAccess: shared
api: { models: all }
`,
  },
  ir,
);
if (!auth) throw new Error("The attachment fixture auth is invalid");

const route = generateApp(ir, { smithableVersion: "0.0.0", auth }).find(
  (file) => file.path === "src/routes/api/v1/tasks/$id.$field.ts",
);
if (!route) throw new Error("The generated attachment route is missing");

test.each([0, FILES_MAX - 1])(
  "concurrent appends preserve each accepted file with %i attachments already on the task",
  async (count) => {
    const initial = Array.from({ length: count }, (_, i) => ({ file: `existing-${i}.txt` }));
    let attachments = [...initial];
    const bothScanned = Promise.withResolvers<void>();
    let scans = 0;
    class BadInput extends Error {}
    const taskData = {
      async get() {
        return { id: 1, attachments: [...attachments] };
      },
      async update(_viewer: unknown, _id: number, values: { attachments: typeof attachments }) {
        attachments = [...values.attachments];
      },
      uses(file: string) {
        return attachments.some((item) => item.file === file);
      },
    };
    const bindings = {
      createFileRoute: () => (config: unknown) => config,
      fileCall: (_request: Request, run: (viewer: unknown) => Promise<unknown>) =>
        run({ id: "fixture" }),
      taskAccess: { write: {} },
      taskData,
      check: () => {},
      BadInput,
      FILE_MAX_BYTES: 100,
      PICTURE_MAX_BYTES: 100,
      bodySize: () => 1,
      bytesOf: async () => new Uint8Array(1),
      reserveUpload: async () => ({}),
      scanned: async () => {
        if (++scans === 2) bothScanned.resolve();
        await bothScanned.promise;
      },
      saveFile: (_model: string, _bytes: Uint8Array, name: string) => ({ file: name }),
      storeUpload: (
        _viewer: string,
        _model: string,
        _field: string,
        _uses: unknown,
        store: () => { file: string },
      ) => ({ ...store(), receipt: "fixture" }),
      release: () => {},
      deleteFile: () => {},
    };
    const source = route.content.replace(/^import[\s\S]*?;\n/gm, "").replace(/^export /gm, "");
    const { PUT } = new Function(
      ...Object.keys(bindings),
      `${stripTypeScriptTypes(source)}\nreturn Route.server.handlers;`,
    )(...Object.values(bindings)) as {
      PUT(args: {
        request: Request;
        params: { id: string; field: string };
      }): Promise<{ file: string }>;
    };
    const outcomes = await Promise.allSettled(
      ["first.txt", "second.txt"].map((file) =>
        PUT({
          request: new Request("http://fixture.invalid/api/v1/tasks/1/attachments", {
            method: "PUT",
            headers: { "x-file-name": file },
          }),
          params: { id: "1", field: "attachments" },
        }),
      ),
    );
    expect(scans).toBe(2);
    const accepted = outcomes.flatMap((outcome) => {
      if (outcome.status === "fulfilled") return [outcome.value.file];
      expect(outcome.reason).toBeInstanceOf(BadInput);
      return [];
    });
    expect(accepted).toHaveLength(Math.min(2, FILES_MAX - count));
    expect(attachments.map((item) => item.file).sort()).toEqual(
      [...initial.map((item) => item.file), ...accepted].sort(),
    );
  },
);
