import { expect, test } from "vitest";

// The kit's uploads.ts, as the generated apps get it (a path the build does not follow).
const path: string = "../templates/src/kit/uploads.ts";
const kit = (await import(path)) as {
  webpSize(bytes: Uint8Array): { width: number; height: number } | undefined;
  pictureTag(picture: { file: string }): string;
  fileKind(
    bytes: Uint8Array,
    name: string,
    sound?: boolean,
  ): { ext: string; type: string } | undefined;
  fileHeaders(stored: { file: string; name: string; type: string }): Record<string, string>;
  savePicture(model: string, bytes: Uint8Array, alt: string, ours?: boolean): unknown;
  roomFor(bytes: number): unknown;
  release(held: unknown): void;
  cacheControl(request: Request, tag: string, everyone: boolean, shared: boolean): string;
};

/** A ZIP archive of stored entries (no compression), with its central directory and end record. */
function zipOf(entries: [string, string][]): Uint8Array {
  const out: number[] = [];
  const u16 = (n: number) => [n & 255, (n >> 8) & 255];
  const u32 = (n: number) => [...u16(n & 0xffff), ...u16(n >>> 16)];
  const chars = (t: string) => [...t].map((c) => c.charCodeAt(0));
  const central: number[] = [];
  for (const [name, content] of entries) {
    const offset = out.length;
    const sizes = [...u32(0), ...u32(content.length), ...u32(content.length)];
    out.push(...chars("PK\x03\x04"), ...u16(20), ...u16(0), ...u16(0), ...u16(0), ...u16(0));
    out.push(...sizes, ...u16(name.length), ...u16(0), ...chars(name), ...chars(content));
    central.push(...chars("PK\x01\x02"), ...u16(20), ...u16(20), ...u16(0), ...u16(0));
    central.push(...u16(0), ...u16(0), ...sizes, ...u16(name.length), ...u16(0), ...u16(0));
    central.push(...u16(0), ...u16(0), ...u32(0), ...u32(offset), ...chars(name));
  }
  const start = out.length;
  out.push(...central, ...chars("PK\x05\x06"), ...u16(0), ...u16(0));
  out.push(...u16(entries.length), ...u16(entries.length), ...u32(central.length), ...u32(start));
  out.push(...u16(0));
  return new Uint8Array(out);
}

/** A WebP file's header: RIFF, then one chunk of the given kind with its bytes. */
function webp(kind: string, payload: number[]): Uint8Array {
  const chunk = [...kind].map((c) => c.charCodeAt(0));
  const size = (n: number) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >> 24) & 255];
  return new Uint8Array([
    ...[..."RIFF"].map((c) => c.charCodeAt(0)),
    ...size(4 + 8 + payload.length),
    ...[..."WEBP"].map((c) => c.charCodeAt(0)),
    ...chunk,
    ...size(payload.length),
    ...payload,
  ]);
}

test("a WebP's size comes from its header, lossy, lossless or extended", () => {
  // Lossless: 14 bits width-1, 14 bits height-1, after a signature byte.
  const bits = 639 | (479 << 14);
  const lossless = webp("VP8L", [
    0x2f,
    bits & 255,
    (bits >> 8) & 255,
    (bits >> 16) & 255,
    (bits >> 24) & 255,
    0,
    0,
    0,
    0,
    0,
  ]);
  expect(kit.webpSize(lossless)).toEqual({ width: 640, height: 480 });
  // Lossy: the key frame's width and height at bytes 26 and 28, 14 bits each.
  const lossy = webp("VP8 ", [
    0,
    0,
    0,
    0x9d,
    0x01,
    0x2a,
    800 & 255,
    800 >> 8,
    600 & 255,
    600 >> 8,
    0,
    0,
    0,
    0,
    0,
    0,
  ]);
  expect(kit.webpSize(lossy)).toEqual({ width: 800, height: 600 });
  // Extended: 24-bit width-1 and height-1 after four flag bytes and three reserved bytes.
  const extended = webp("VP8X", [0, 0, 0, 0, 0xff, 0x03, 0, 0xff, 0x01, 0, 0, 0, 0, 0, 0, 0]);
  expect(kit.webpSize(extended)).toEqual({ width: 1024, height: 512 });
  expect(kit.webpSize(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBeUndefined();
  expect(kit.webpSize(webp("ALPH", new Array(20).fill(0)))).toBeUndefined();
});

test("a picture sent wider or taller than the browser makes them is refused by the server (the review, 2026-10-30)", () => {
  // Extended headers: 24-bit width-1 and height-1; a small file, a huge image.
  const sized = (width: number, height: number) =>
    webp("VP8X", [
      0,
      0,
      0,
      0,
      (width - 1) & 255,
      ((width - 1) >> 8) & 255,
      ((width - 1) >> 16) & 255,
      (height - 1) & 255,
      ((height - 1) >> 8) & 255,
      ((height - 1) >> 16) & 255,
      0,
      0,
      0,
      0,
      0,
      0,
    ]);
  expect(() => kit.savePicture("post", sized(1601, 900), "")).toThrow(/1600 pixels/);
  expect(() => kit.savePicture("post", sized(900, 16000), "")).toThrow(/1600 pixels/);
  // Not a picture at all: the kinds it takes.
  expect(() => kit.savePicture("post", new Uint8Array([1, 2, 3]), "")).toThrow(/JPEG, PNG/);
});

test("a picture's tag is the content hash in its file name", () => {
  expect(kit.pictureTag({ file: "post/0123456789abcdef01234567.webp" })).toBe(
    '"0123456789abcdef01234567"',
  );
});

const bytes = (text: string) => new Uint8Array([...text].map((c) => c.charCodeAt(0)));

test("a document's kind is read from its own first bytes, not only its name", () => {
  expect(kit.fileKind(bytes("%PDF-1.7\n…"), "Contract.PDF")?.type).toBe("application/pdf");
  // A name alone does not make a PDF, nor a picture renamed to one.
  expect(kit.fileKind(bytes("just text"), "contract.pdf")).toBeUndefined();
  expect(kit.fileKind(bytes("\x89PNG\r\n\x1a\n…"), "contract.pdf")).toBeUndefined();
  expect(kit.fileKind(bytes("MZ…"), "tool.exe")).toBeUndefined();
  // Text is text when it reads as UTF-8 without the NUL bytes of a binary file.
  expect(kit.fileKind(bytes("a,b\n1,2\n"), "rows.csv")?.ext).toBe("csv");
  expect(kit.fileKind(new Uint8Array([97, 0, 98]), "rows.csv")).toBeUndefined();
  // An Office file is a ZIP with a [Content_Types].xml entry; the name as content is not one.
  expect(kit.fileKind(zipOf([["[Content_Types].xml", "<Types/>"]]), "cv.docx")?.ext).toBe("docx");
  expect(kit.fileKind(zipOf([["a.txt", "[Content_Types].xml"]]), "cv.docx")).toBeUndefined();
  expect(kit.fileKind(bytes("PK\x03\x04…[Content_Types].xml…"), "cv.docx")).toBeUndefined();
  // An OpenDocument file's first entry is "mimetype", holding its type.
  const odt = "application/vnd.oasis.opendocument.text";
  expect(
    kit.fileKind(
      zipOf([
        ["mimetype", odt],
        ["content.xml", "<x/>"],
      ]),
      "a.odt",
    )?.ext,
  ).toBe("odt");
  expect(
    kit.fileKind(
      zipOf([
        ["content.xml", odt],
        ["mimetype", odt],
      ]),
      "a.odt",
    ),
  ).toBeUndefined();
  expect(kit.fileKind(bytes("\xff\xd8\xff…"), "receipt.jpeg")?.ext).toBe("jpg");
});

test("a PDF opens in the browser, a document downloads, and neither can run anything", () => {
  const pdf = kit.fileHeaders({
    file: "invoice/0123456789abcdef01234567.pdf",
    name: "Contract 2026.pdf",
    type: "application/pdf",
  });
  expect(pdf["Content-Disposition"]).toBe("inline; filename*=UTF-8''Contract%202026.pdf");
  expect(pdf["Content-Security-Policy"]).toBe("sandbox");
  expect(pdf["X-Content-Type-Options"]).toBe("nosniff");
  const docx = kit.fileHeaders({
    file: "person/0123456789abcdef01234567.docx",
    name: "cv.docx",
    type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  });
  expect(docx["Content-Disposition"]).toMatch(/^attachment;/);
  // The type a record keeps came from a browser: the file is sent with its extension's type.
  const claimed = kit.fileHeaders({
    file: "person/0123456789abcdef01234567.txt",
    name: "notes.txt",
    type: "text/html",
  });
  expect(claimed["Content-Type"]).toBe("text/plain; charset=utf-8");
  expect(claimed["Content-Disposition"]).toMatch(/^attachment;/);
});

test("room held for an upload stops a second one, and an upload refused gives it back (the review, 2026-10-30)", () => {
  const before = process.env.UPLOADS_MAX_BYTES;
  process.env.UPLOADS_MAX_BYTES = "100";
  try {
    const first = kit.roomFor(60);
    expect(first).toBeTruthy();
    // Two at once: the second does not fit beside what the first holds.
    expect(kit.roomFor(60)).toBeUndefined();
    // The first was refused (a wrong kind, a scan): its room comes back.
    kit.release(first);
    const second = kit.roomFor(60);
    expect(second).toBeTruthy();
    kit.release(second);
  } finally {
    if (before === undefined) delete process.env.UPLOADS_MAX_BYTES;
    else process.env.UPLOADS_MAX_BYTES = before;
  }
});

test("a storage limit written with a unit lets nothing in rather than switching the limit off (T812)", () => {
  const before = process.env.UPLOADS_MAX_BYTES;
  try {
    for (const written of ["500MB", "9".repeat(400)]) {
      process.env.UPLOADS_MAX_BYTES = written;
      expect(kit.roomFor(1), written).toBeUndefined();
    }
    // A number written another way is still one.
    process.env.UPLOADS_MAX_BYTES = "1e6";
    const fits = kit.roomFor(1);
    expect(fits).toBeTruthy();
    kit.release(fits);
    process.env.UPLOADS_MAX_BYTES = "";
    const free = kit.roomFor(1);
    expect(free).toBeTruthy();
    kit.release(free);
  } finally {
    if (before === undefined) delete process.env.UPLOADS_MAX_BYTES;
    else process.env.UPLOADS_MAX_BYTES = before;
  }
});

test("a file is kept for a day only when anyone may read it, by its content's tag, outside a demo visitor's own (T812)", () => {
  const tag = kit.pictureTag({ file: "post/0123456789abcdef01234567.webp" });
  const at = (query: string) => new Request(`https://shop.example/files/post/1/picture${query}`);
  expect(kit.cacheControl(at("?v=0123456789abcdef01234567"), tag, true, true)).toBe(
    "public, max-age=86400, immutable",
  );
  // No tag, a stale one, a model not everyone reads, a demo visitor's own: asked again each time.
  expect(kit.cacheControl(at(""), tag, true, true)).toBe("private, no-cache");
  expect(kit.cacheControl(at("?v=ffffffffffffffffffffffff"), tag, true, true)).toBe(
    "private, no-cache",
  );
  expect(kit.cacheControl(at("?v=0123456789abcdef01234567"), tag, false, true)).toBe(
    "private, no-cache",
  );
  expect(kit.cacheControl(at("?v=0123456789abcdef01234567"), tag, true, false)).toBe(
    "private, no-cache",
  );
});

test("an address carries its content's tag as the cache asks for it (T812)", async () => {
  const address = (await import("../templates/src/kit/file-address.ts" as string)) as {
    versioned(address: string, stored: { file?: string } | null | undefined): string;
  };
  const stored = { file: "post/0123456789abcdef01234567.webp" };
  expect(address.versioned("/files/post/1/picture", stored)).toBe(
    "/files/post/1/picture?v=0123456789abcdef01234567",
  );
  expect(`"${address.versioned("/files/post/1/picture", stored).split("?v=")[1]}"`).toBe(
    kit.pictureTag(stored),
  );
  expect(address.versioned("/files/post/1/picture", null)).toBe("/files/post/1/picture");
});

const latin = (text: string) => Uint8Array.from(text, (c) => c.charCodeAt(0));
// The first bytes of real sounds: a frame (MPEG-1 Layer III, 64 kbit/s, 44.1 kHz), a tag before it.
const FRAME = "\xff\xfb\x50\xc4";
const tagged = (foot: number) =>
  `ID3\x04\0${String.fromCharCode(foot)}\0\0\x01\x02${"t".repeat(130)}${foot ? "3DI\x04\0\x10\0\0\x01\x02" : ""}`;
const box = (brands: string) =>
  `\0\0\0${String.fromCharCode(16 + brands.length - 4)}ftyp${brands.slice(0, 4)}\0\0\x02\0${brands.slice(4)}`;
const page = (starts: string, flag = 2) =>
  `OggS\0${String.fromCharCode(flag)}${"\0".repeat(20)}\x01\x1e${starts}`;

test.each([
  ["mp3 without a tag", FRAME, "a.mp3", "mp3", "audio/mpeg"],
  ["mp3 after a tag", tagged(0) + FRAME, "A.MP3", "mp3", "audio/mpeg"],
  [
    "mp3 after a tag with a foot, and another",
    tagged(16) + tagged(0) + FRAME,
    "a.mp3",
    "mp3",
    "audio/mpeg",
  ],
  ["m4a by its main brand", box("M4A isom"), "a.m4a", "m4a", "audio/mp4"],
  ["m4a by another of its brands", box("mp42isomM4A "), "a.m4a", "m4a", "audio/mp4"],
  ["ogg with vorbis", page("\x01vorbis"), "a.ogg", "ogg", "audio/ogg"],
  ["ogg by its other name", page("\x01vorbis"), "a.oga", "ogg", "audio/ogg"],
  ["opus", page("OpusHead"), "a.opus", "ogg", "audio/ogg"],
])("a sound's kind by its first bytes: %s (T5064)", (_what, text, name, ext, type) => {
  expect(kit.fileKind(latin(text), name, true)).toEqual({ ext, type });
  // A document's field takes no sound.
  expect(kit.fileKind(latin(text), name)).toBeUndefined();
});

test.each([
  ["a page behind a tag", `${tagged(0)}<html><script>`, "a.mp3"],
  ["a tag and nothing after it", tagged(0), "a.mp3"],
  ["a tag longer than the file", "ID3\x04\0\0\x7f\x7f\x7f\x7f", "a.mp3"],
  ["a tag cut short", "ID3\x04", "a.mp3"],
  ["AAC", "\xff\xf1\x50\x80", "a.mp3"],
  ["a layer II frame", "\xff\xfd\x50\xc4", "a.mp3"],
  ["a version that is not one", "\xff\xeb\x50\xc4", "a.mp3"],
  ["no bit rate", "\xff\xfb\x00\xc4", "a.mp3"],
  ["a bit rate that is not one", "\xff\xfb\xf0\xc4", "a.mp3"],
  ["a sample rate that is not one", "\xff\xfb\x5c\xc4", "a.mp3"],
  ["a film", box("isomiso2avc1mp41"), "a.mp3"],
  ["a film without the brand", box("isomiso2avc1mp41"), "a.m4a"],
  ["the brand after the first box", `${box("isommp41")}M4A `, "a.m4a"],
  ["the brand as the version", "\0\0\0\x14ftypisomM4A mp41", "a.m4a"],
  ["a first box longer than the file", "\0\0\x01\0ftypisom\0\0\0\0M4A ", "a.m4a"],
  ["ogg with a film", page("\x80theora"), "a.ogg"],
  ["ogg from its middle", page("\x01vorbis", 0), "a.ogg"],
  ["wav", "RIFF\x24\0\0\0WAVEfmt ", "a.wav"],
  ["wav by another name", "RIFF\x24\0\0\0WAVEfmt ", "a.mp3"],
  ["text", "just text", "a.mp3"],
  ["another kind's name", FRAME, "a.ogg"],
  ["a document", "%PDF-1.7\n…", "a.pdf"],
  ["no name", FRAME, ""],
  ["a name every object has", FRAME, "a.constructor"],
])("no sound: %s (T5064)", (_what, text, name) => {
  expect(kit.fileKind(latin(text), name, true)).toBeUndefined();
});

test("a sound is sent as every download is, by its stored file and not by what its record says (T5064)", () => {
  const headers = kit.fileHeaders({
    file: "stop/0123456789abcdef01234567.mp3",
    name: "voice.mp3",
    type: "text/html",
  });
  expect(headers).toEqual({
    "Content-Type": "audio/mpeg",
    "Content-Disposition": "attachment; filename*=UTF-8''voice.mp3",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "sandbox",
  });
});
