import { expect, test } from "vitest";
import {
  inkWashVersionRefusal,
  type OpRequest,
  opRefusal,
  projectRefusal,
} from "./studio-op-checks.js";

const request = (over: Partial<OpRequest> = {}): OpRequest => ({
  name: "setText",
  args: {},
  lookProject: undefined,
  expectedRevision: undefined,
  pictureOffer: undefined,
  inkWashOffer: undefined,
  ...over,
});
const at = { lookProject: "p1", now: 1000 };
const inkWash = request({
  name: "setPictureStyle",
  args: { style: "ink-wash", recolour: true },
  lookProject: "p1",
  expectedRevision: "r1",
  inkWashOffer: "o1",
});
const styled = request({
  name: "setPictureStyle",
  lookProject: "p1",
  expectedRevision: "r1",
  pictureOffer: "o1",
});
const offered = { project: "p1", expires: 2000 };

test("an operation with no look envelope goes on", () => {
  expect(projectRefusal(request(), "p1")).toBeUndefined();
  expect(opRefusal(request(), at)).toBeUndefined();
});

test("an Apply for another project than the one open is refused", () => {
  expect(projectRefusal(request({ lookProject: "p0" }), "p1")).toEqual({
    status: 409,
    output: "The project changed. Keep this draft or reopen the current project before Apply.",
  });
  expect(projectRefusal(request({ lookProject: "p1" }), "p1")).toBeUndefined();
});

test("an Ink wash offer goes only with its own choice, and only while prepared for this revision", () => {
  const prepared = { ...at, preparedInkWash: { revision: "r1" } };
  expect(opRefusal(inkWash, prepared)).toBeUndefined();
  const wrong = { status: 400, output: "This request cannot apply an Ink wash offer." };
  expect(opRefusal({ ...inkWash, name: "applyTheme" }, prepared)).toEqual(wrong);
  expect(opRefusal({ ...inkWash, args: { style: "ink-wash" } }, prepared)).toEqual(wrong);
  expect(opRefusal({ ...inkWash, args: { style: "flat", recolour: true } }, prepared)).toEqual(
    wrong,
  );
  expect(opRefusal({ ...inkWash, pictureOffer: "o2" }, prepared)).toEqual(wrong);
  const gone = { status: 409, output: "These pictures are no longer ready. Reopen the offer." };
  expect(opRefusal(inkWash, at)).toEqual(gone);
  expect(opRefusal({ ...inkWash, expectedRevision: "r0" }, prepared)).toEqual(gone);
  expect(opRefusal({ ...inkWash, lookProject: undefined }, prepared)).toEqual(gone);
});

test("a picture style offer holds for its project until it expires, with a revision", () => {
  expect(opRefusal(styled, { ...at, offeredPictures: offered })).toBeUndefined();
  const ended = {
    status: 409,
    output: "These picture choices expired or the app changed. Reopen Look.",
  };
  expect(opRefusal(styled, at)).toEqual(ended);
  expect(opRefusal(styled, { ...at, offeredPictures: { ...offered, expires: 999 } })).toEqual(
    ended,
  );
  expect(opRefusal(styled, { ...at, offeredPictures: { ...offered, project: "p0" } })).toEqual(
    ended,
  );
  expect(opRefusal({ ...styled, name: "setLogo" }, { ...at, offeredPictures: offered })).toEqual(
    ended,
  );
  expect(
    opRefusal({ ...styled, expectedRevision: undefined }, { ...at, offeredPictures: offered }),
  ).toEqual(ended);
  expect(
    opRefusal({ ...styled, lookProject: undefined }, { ...at, offeredPictures: offered }),
  ).toEqual(ended);
});

test("a theme Apply needs the revision its draft was opened on", () => {
  expect(opRefusal(request({ name: "applyTheme" }), at)).toEqual({
    status: 400,
    output: "Apply needs the source revision its draft was opened on.",
  });
  expect(opRefusal(request({ name: "applyTheme", expectedRevision: "r1" }), at)).toBeUndefined();
});

test("removing a saved look needs the source revision and project that were confirmed", () => {
  const remove = request({ name: "removeLookOverride", lookProject: "p1" });
  expect(opRefusal(remove, at)?.status).toBe(400);
  expect(opRefusal({ ...remove, expectedRevision: "r1", lookProject: undefined }, at)?.status).toBe(
    400,
  );
  expect(opRefusal({ ...remove, expectedRevision: "r1" }, at)).toBeUndefined();
});

test("an Ink wash offer holds only for the library version it was prepared on", () => {
  const prepared = { version: { version: "v1" } };
  expect(inkWashVersionRefusal(inkWash, "p1", prepared, { version: "v1" })).toBeUndefined();
  expect(inkWashVersionRefusal(inkWash, "p1", prepared, "unreachable")).toEqual({
    status: 503,
    output: "The picture library could not be checked. Try again.",
  });
  const stale = {
    status: 409,
    output: "These pictures are no longer ready. Reopen the offer.",
    clearOffer: true,
  };
  expect(inkWashVersionRefusal(inkWash, "p1", prepared, { version: "v2" })).toEqual(stale);
  // The project was replaced while the library was asked.
  expect(inkWashVersionRefusal(inkWash, "p2", prepared, { version: "v1" })).toEqual(stale);
});
