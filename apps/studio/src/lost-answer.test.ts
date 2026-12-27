import { afterEach, expect, test, vi } from "vitest";
import { api, StudioRequestError } from "./api";

const PAGE = "<html><head><title>502 Bad Gateway</title></head><body>nginx</body></html>";
const html = { status: 502, headers: { "content-type": "text/html" } };

const lost: [string, () => Response][] = [
  [
    "no network",
    () => {
      throw new TypeError("Failed to fetch");
    },
  ],
  ["a proxy's page", () => new Response(PAGE, html)],
  ["an empty answer", () => new Response("", { status: 504 })],
  [
    "a proxy's sentence",
    () =>
      new Response("error code: 522", { status: 522, headers: { "content-type": "text/plain" } }),
  ],
  ["a failure without a reason", () => new Response("{}", { status: 500 })],
];

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const failure = async (asked: Promise<unknown>): Promise<Error> =>
  asked.then(
    () => expect.unreachable("it should have failed"),
    (error) => error,
  );

test.each(lost)(
  "%s is said in Studio's own words, for a read and for a change",
  async (_, answer) => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubGlobal("fetch", async () => answer());
    const read = await failure(api.logs());
    expect(read.message).toMatch(/^Studio could not .* try again\.$/);
    // Nothing was asked to change, so nothing is said of a change.
    expect((await failure(api.undoCheck("c1"))).message).toBe(read.message);
    for (const change of [
      api.operation("setLabel", {}),
      api.chooseTheme("fjord", "r1", "p"),
      api.choosePictureStyle("line", "r1", "p", "o", { quiet: true }),
    ])
      expect((await failure(change)).message).toBe(
        "No clear answer came from Studio, so the change may have been made. Look under Changes before you try again.",
      );
  },
);

test("the status of an answer that is not Studio's goes to the console", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.stubGlobal("fetch", async () => new Response(PAGE, html));
  await failure(api.logs());
  expect(warn).toHaveBeenCalledWith("/api/logs answered 502, not as Studio does.");
});

test("a refusal keeps its own words: Studio's, and the service's plain sentence", async () => {
  vi.stubGlobal("fetch", async () =>
    Response.json({ ok: false, output: "The app changed." }, { status: 409 }),
  );
  const refused = await failure(api.operation("setLabel", {}));
  expect(refused).toBeInstanceOf(StudioRequestError);
  expect(refused.message).toBe("The app changed.");
  const large = "The request is larger than 25 MB.";
  vi.stubGlobal(
    "fetch",
    async () => new Response(large, { status: 413, headers: { "content-type": "text/plain" } }),
  );
  expect((await failure(api.operation("setLabel", {}))).message).toBe(large);
});
