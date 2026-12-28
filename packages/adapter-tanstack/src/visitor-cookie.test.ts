import { expect, test } from "vitest";
import { TEMPLATES } from "./templates.gen.js";

// A demo's visitor cookie (templates/server.mjs): __Host- over https, and only an id the server
// signed names a visitor. The functions are taken from the template as it ships.
const server = TEMPLATES["server.mjs"] ?? "";
// The test runs in Node; the engine itself imports nothing of it.
const { createHmac, randomBytes, randomUUID, timingSafeEqual } =
  process.getBuiltinModule("node:crypto");
const code = server.slice(
  server.indexOf("const VISITOR_KEY"),
  server.indexOf("\n}\n", server.indexOf("function visitorOf")) + 3,
);
const { visitorOf, signedVisitor, visitorCookie } = new Function(
  "createHmac",
  "randomBytes",
  "randomUUID",
  "timingSafeEqual",
  "process",
  "overHttps",
  `${code}\nreturn { visitorOf, signedVisitor, visitorCookie };`,
)(createHmac, randomBytes, randomUUID, timingSafeEqual, { env: {} }, () => true);
const asking = (cookie: string) => new Request("https://demo.example/", { headers: { cookie } });

test("over https the cookie is __Host-, over http the plain name", () => {
  expect(visitorCookie(true)).toBe("__Host-demo_visitor");
  expect(visitorCookie(false)).toBe("demo_visitor");
});

test("a signed id names its visitor; an id the server never gave, or the plain name over https, is a new one", () => {
  const id = randomUUID();
  expect(visitorOf(asking(`__Host-demo_visitor=${signedVisitor(id)}`), true)).toEqual({
    id,
    fresh: false,
  });
  expect(visitorOf(asking(`__Host-demo_visitor=${id}.forged`), true).fresh).toBe(true);
  expect(visitorOf(asking(`__Host-demo_visitor=${id}`), true).fresh).toBe(true);
  expect(visitorOf(asking(`demo_visitor=${signedVisitor(id)}`), true).fresh).toBe(true);
  expect(visitorOf(asking(`demo_visitor=${signedVisitor(id)}`), false)).toEqual({
    id,
    fresh: false,
  });
});
