import { afterAll, expect, test } from "vitest";

// Stored files sent in parts (docs/design/sound.md §5), by the kit's own code as the generated apps
// get it, storing into a folder of the test's own (the kit reads DATA_DIR when it loads).
process.env.DATA_DIR = `${process.env.TMPDIR ?? "/tmp"}/file-parts-${crypto.randomUUID()}`;

type Stored = { file: string; name: string; type: string; size: number };
const path: string = "../templates/src/kit/uploads.ts";
const kit = (await import(path)) as {
  saveFile(model: string, bytes: Uint8Array, name: string): Stored;
  deleteFile(stored: Stored, stillUsed: boolean): void;
  fileTag(stored: Stored): string;
  uploadResponse(
    request: Request,
    kind: "picture" | "file",
    stored: unknown,
    everyone: boolean,
    windowed?: boolean,
  ): Response;
};
const text = "0123456789abcdefghij";
const stored = kit.saveFile("note", new TextEncoder().encode(text), "notes.txt");
const tag = kit.fileTag(stored);
afterAll(() => kit.deleteFile(stored, false));

const address = "https://shop.example/files/note/1/paper";
const ask = (headers: Record<string, string>, method = "GET") =>
  kit.uploadResponse(new Request(address, { method, headers }), "file", stored, false);

test.each([
  ["bytes=0-3", "0123", "bytes 0-3/20"],
  ["bytes=5-9", "56789", "bytes 5-9/20"],
  ["bytes=19-19", "j", "bytes 19-19/20"],
  ["bytes=15-", "fghij", "bytes 15-19/20"],
  ["bytes=-4", "ghij", "bytes 16-19/20"],
  // More than there is: up to the end, or all of it.
  ["bytes=18-900", "ij", "bytes 18-19/20"],
  ["bytes=-900", text, "bytes 0-19/20"],
])("a part of a file: %s", async (range, sent, said) => {
  const part = ask({ range });
  expect(part.status).toBe(206);
  expect(part.headers.get("content-range")).toBe(said);
  expect(part.headers.get("content-length")).toBe(String(sent.length));
  expect(await part.text()).toBe(sent);
  // Sent as the whole is: as a download, sandboxed, never sniffed, asked again each time.
  const whole = ask({});
  for (const name of [
    "content-type",
    "content-disposition",
    "content-security-policy",
    "x-content-type-options",
    "cache-control",
    "etag",
  ])
    expect(part.headers.get(name), name).toBe(whole.headers.get(name));
});

test("no range, several, or one that cannot be read: the whole file", async () => {
  for (const range of ["", "bytes=0-1,4-5", "bytes=9-3", "bytes=-", "bytes=a-b", "lines=0-1"]) {
    const whole = ask(range ? { range } : {});
    expect(whole.status, range).toBe(200);
    expect(whole.headers.get("content-range"), range).toBeNull();
    expect(whole.headers.get("accept-ranges"), range).toBe("bytes");
    expect(await whole.text(), range).toBe(text);
  }
});

test("bytes the file does not have are refused with its size", async () => {
  for (const range of ["bytes=20-", "bytes=20-25", "bytes=-0", `bytes=${"9".repeat(400)}-`]) {
    const none = ask({ range });
    expect(none.status, range).toBe(416);
    expect(none.headers.get("content-range"), range).toBe("bytes */20");
    expect(none.headers.get("cache-control"), range).toBe("private, no-store");
    expect(await none.text(), range).not.toContain("0123");
  }
});

test("a part of another version is never sent: the whole new file is", async () => {
  expect(ask({ range: "bytes=0-3", "if-range": tag }).status).toBe(206);
  for (const old of [`"${"f".repeat(24)}"`, `W/${tag}`, "Wed, 21 Oct 2026 07:28:00 GMT"]) {
    const whole = ask({ range: "bytes=4-", "if-range": old });
    expect(whole.status, old).toBe(200);
    expect(await whole.text(), old).toBe(text);
  }
  // Not changed since the browser last had it: said shortly, range or not.
  expect(ask({ range: "bytes=0-3", "if-none-match": tag }).status).toBe(304);
});

test("HEAD says the length and sends nothing", async () => {
  const head = ask({ range: "bytes=0-3" }, "HEAD");
  expect(head.status).toBe(200);
  expect(head.headers.get("content-length")).toBe("20");
  expect(await head.text()).toBe("");
});

test("a part of a file the viewer may not see, or that is gone, is refused as the whole is", async () => {
  const gone = { ...stored, file: `note/${"0".repeat(24)}.txt` };
  const outside = { ...stored, file: "../db/app.db" };
  // What the record gives a viewer who may not read it is nothing (null).
  for (const value of [null, undefined, gone, outside])
    for (const windowed of [false, true])
      for (const range of ["bytes=0-3", "bytes=900-"]) {
        const at = (headers: Record<string, string>) =>
          kit.uploadResponse(new Request(address, { headers }), "file", value, false, windowed);
        const [part, whole] = [at({ range }), at({})];
        expect(part.status).toBe(404);
        expect([...part.headers]).toEqual([...whole.headers]);
        expect(await part.text()).toBe(await whole.text());
      }
});

test("a part of a record shown only between two times is kept by nobody", () => {
  const part = kit.uploadResponse(
    new Request(address, { headers: { range: "bytes=0-3" } }),
    "file",
    stored,
    true,
    true,
  );
  expect(part.status).toBe(206);
  expect(part.headers.get("cache-control")).toBe("private, no-store");
});
