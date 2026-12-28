import { expect, test } from "vitest";

// The kit's access.ts, as the generated apps get it (a path the build does not follow).
const path: string = "../templates/src/kit/access.ts";
type Viewer = { id: string; name: string; email: string; role: string; system?: boolean };
type Rule = {
  public: boolean;
  roles: string[];
  owner: boolean;
  where?: Record<string, string>;
  person?: true;
};
const kit = (await import(path)) as {
  allows(rule: Rule, viewer: Viewer | null, ownerId?: string | null): boolean;
  check(rule: Rule, viewer: Viewer | null, ownerId?: string | null): void;
  AccessDenied: new (signedIn: boolean) => Error;
  unlessRefused(error: unknown): undefined;
};

const member: Viewer = { id: "u1", name: "Maja", email: "maja@example.com", role: "member" };
const key: Viewer = { id: "key:k1", name: "Key", email: "", role: "member" };

test("a rule public only where a condition holds lets no visitor in by itself (T803)", () => {
  const published: Rule = { public: true, roles: [], owner: true, where: { status: "published" } };
  expect(kit.allows(published, null)).toBe(false);
  expect(kit.allows({ ...published, where: undefined }, null)).toBe(true);
  // The record's owner still reads their own, conditional or not.
  expect(kit.allows(published, member, "u1")).toBe(true);
});

test("a key is never a record's owner (T803)", () => {
  const own: Rule = { public: false, roles: [], owner: true };
  expect(kit.allows(own, key, "key:k1")).toBe(false);
  expect(kit.allows(own, member, "u1")).toBe(true);
});

test("what a person must do refuses a key by any role, in those words; the app itself is let through", () => {
  const rule: Rule = { public: false, roles: ["member"], owner: true, person: true };
  expect(kit.allows(rule, member)).toBe(true);
  expect(kit.allows(rule, key)).toBe(false);
  expect(kit.allows({ ...rule, person: undefined }, key)).toBe(true);
  expect(kit.allows(rule, { ...key, id: "app", system: true })).toBe(true);
  expect(() => kit.check(rule, key)).toThrow("A person must do this");
  // Someone without the role hears the ordinary refusal.
  expect(() => kit.check(rule, { ...member, role: "guest" })).toThrow("You are not allowed");
});

test("only a refusal leaves a section out, also once it has crossed from the server; any other error stands (T4653)", () => {
  const refusal = new kit.AccessDenied(false);
  expect(kit.unlessRefused(refusal)).toBeUndefined();
  expect(kit.unlessRefused(new Error(refusal.message))).toBeUndefined();
  const broken = new Error("no such table: projects");
  expect(() => kit.unlessRefused(broken)).toThrow(broken);
});
