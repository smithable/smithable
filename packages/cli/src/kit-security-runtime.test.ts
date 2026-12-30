import { afterEach, expect, test, vi } from "vitest";

// The kit's security.ts, as the generated apps get it (a path the build does not follow).
const path: string = "../../adapter-tanstack/templates/src/kit/security.ts";
const kit = (await import(path)) as {
  pageHeaders(
    nonce: string | undefined,
    allow?: { script?: string[]; connect?: string[]; img?: string[] },
  ): Record<string, string>;
};
afterEach(() => {
  vi.unstubAllEnvs();
});

/** The policy's rules by name. */
function policy(...given: Parameters<typeof kit.pageHeaders>) {
  const text = kit.pageHeaders(...given)["Content-Security-Policy"] ?? "";
  return Object.fromEntries(
    text.split("; ").map((rule) => [rule.split(" ")[0], rule.split(" ").slice(1).join(" ")]),
  );
}

test("a page of the app in production runs the app's own scripts and those with its nonce", () => {
  vi.stubEnv("PROD", true);
  expect(policy("abc")).toEqual({
    "default-src": "'self'",
    "script-src": "'self' 'nonce-abc'",
    "style-src": "'self' 'nonce-abc'",
    "style-src-attr": "'unsafe-inline'",
    "img-src": "'self' data:",
    "font-src": "'self'",
    "connect-src": "'self'",
    "worker-src": "'self'",
    "object-src": "'none'",
    "base-uri": "'self'",
    "form-action": "'self'",
    "frame-ancestors": "'none'",
  });
});

test("a counter's addresses are added where they are allowed, and nowhere else", () => {
  vi.stubEnv("PROD", true);
  const plain = policy("abc");
  const allow = {
    script: ["https://count.example"],
    connect: ["https://a.example", "https://b.example"],
    img: ["https://pixel.example"],
  };
  expect(policy("abc", allow)).toEqual({
    ...plain,
    "script-src": "'self' 'nonce-abc' https://count.example",
    "connect-src": "'self' https://a.example https://b.example",
    "img-src": "'self' data: https://pixel.example",
  });
  expect(policy("abc", { script: [], connect: [], img: [] })).toEqual(plain);
});

test("there is no policy in development, nor for a page without a nonce", () => {
  vi.stubEnv("PROD", true);
  expect(kit.pageHeaders(undefined)).toEqual({});
  vi.stubEnv("PROD", false);
  expect(kit.pageHeaders("abc")).toEqual({});
});
