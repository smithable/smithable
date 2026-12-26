import { expect, test, vi } from "vitest";
import { TEMPLATES } from "./templates.gen.js";

// An app in Swedish: the kit's words are that language's.
vi.mock("../templates/src/kit/words", () => {
  // A path the build does not follow.
  const swedish: string = "../templates/src/kit/words/sv.ts";
  return import(swedish);
});
vi.mock("@tanstack/react-start/server", () => ({ getRequestIP: () => "203.0.113.1" }));

// The route's own refusals (T5693): the limit is known by its class, and every sentence is the app's.
const paths = ["../templates/src/kit/limit.ts", "../templates/src/kit/words/sv.ts"] as const;
const { TooMany, writeAllowed } = (await import(paths[0])) as Record<string, unknown>;
const { w } = (await import(paths[1])) as {
  w: Record<string, string> & { changes: string; tooMany: (what: string) => string };
};

class BadPicture extends Error {}
class BadFile extends Error {}
type Post = (context: { request: Request; params: object }) => Promise<Response>;

function route(kind: "picture" | "file", viewer: { id: string } | null, store: () => unknown) {
  const code = TEMPLATES["src/routes/files/$model.$field.ts"] as string;
  const names = {
    createFileRoute: () => (options: unknown) => options,
    UPLOADS: {
      Listing: { photo: { kind, access: { create: "in", write: {} }, data: { uses: 0 } } },
    },
    allows: (rule: unknown, who: { id: string } | null) =>
      rule === "in" && who !== null && who.id !== "outsider",
    BodyLimit: class extends Error {},
    bodySize: () => 1,
    boundedBody: async () => new Uint8Array(1),
    TooMany,
    writeAllowed,
    log: { error() {} },
    storeUpload: (...args: unknown[]) => (args[4] as () => unknown)(),
    reserveUpload: async () => ({}),
    release() {},
    scanned: async () => {},
    saveFile: store,
    savePicture: store,
    BadFile,
    BadPicture,
    FILE_MAX_BYTES: 1,
    PICTURE_MAX_BYTES: 1,
    w,
    currentViewer: async () => viewer,
  };
  const body = code
    .slice(code.indexOf("export const Route"))
    .replace("export const Route =", "return")
    // The body's one type.
    .replace("let held: UploadReservation | undefined;", "let held;");
  const made = new Function(...Object.keys(names), body)(...Object.values(names)) as {
    server: { handlers: { POST: Post } };
  };
  return async () => {
    const response = await made.server.handlers.POST({
      request: new Request("https://app.test/files/Listing/photo", { method: "POST" }),
      params: { model: "Listing", field: "photo" },
    });
    return [response.status, await response.text()];
  };
}

test("an upload past the limit is told to wait, in the app's words", async () => {
  const post = route("picture", { id: "busy" }, () => ({ file: "a.webp" }));
  for (let n = 0; n < 60; n++) expect((await post())[0]).toBe(200);
  expect(await post()).toEqual([400, w.tooMany(w.changes)]);
});

test("a fault, a refused file and a refused caller are answered in the app's words", async () => {
  const fault = () => {
    // Worded like the limit, and still a fault: the limit is known by its class.
    throw new Error("Too many open files");
  };
  expect(await route("picture", { id: "a" }, fault)()).toEqual([500, w.pictureNotAdded]);
  expect(await route("file", { id: "b" }, fault)()).toEqual([500, w.fileNotAdded]);
  const bad = () => {
    throw new BadFile(w.fileKinds);
  };
  expect(await route("file", { id: "c" }, bad)()).toEqual([400, w.fileKinds]);
  expect(await route("file", null, fault)()).toEqual([401, w.signInFirst]);
  expect(await route("file", { id: "outsider" }, fault)()).toEqual([403, w.notAllowed]);
  // No sentence of the route's own: the one text written out is for an address with no such field.
  const written =
    TEMPLATES["src/routes/files/$model.$field.ts"]?.match(/new Response\(\s*"[^"]*"/g);
  expect(written).toEqual(['new Response("Not found"']);
});
