import { beforeEach, expect, test, vi } from "vitest";

const setResponseStatus = vi.hoisted(() => vi.fn());
vi.mock("@tanstack/react-router", () => ({ redirect: (to: object) => ({ redirect: to }) }));
// On the server, where the page is rendered: the server's half is what runs.
vi.mock("@tanstack/react-start", () => ({
  createIsomorphicFn: () => ({ server: (run: unknown) => run }),
}));
vi.mock("@tanstack/react-start/server", () => ({ setResponseStatus }));

// The kit's page-guard.ts with its access.ts, as the generated apps get them (a path the build does
// not follow).
const path: string = "../../adapter-tanstack/templates/src/kit/page-guard.ts";
type Rule = { public: boolean; roles: string[]; owner: boolean };
type Viewer = { id: string; name: string; email: string; role: string };
const kit = (await import(path)) as {
  guardPage(rule: Rule, viewer: Viewer | null, href: string, closed?: "closed"): void;
};

const staff: Rule = { public: false, roles: ["staff"], owner: false };
const anyone: Rule = { public: true, roles: [], owner: false };
const person = (role: string): Viewer => ({ id: "u1", name: "Maja", email: "m@example.com", role });
beforeEach(() => {
  setResponseStatus.mockClear();
});

/** What the guard threw; undefined when it let the viewer through. */
function stopped(...given: Parameters<typeof kit.guardPage>): unknown {
  try {
    kit.guardPage(...given);
  } catch (thrown) {
    return thrown;
  }
  return undefined;
}

test("a page opens for those its rule names, and for everyone when it is public", () => {
  expect(stopped(staff, person("staff"), "/orders")).toBeUndefined();
  expect(stopped(anyone, person("member"), "/")).toBeUndefined();
  expect(stopped(anyone, null, "/")).toBeUndefined();
  expect(setResponseStatus).not.toHaveBeenCalled();
});

test("a visitor is sent to sign in, and from there back to the page they asked for", () => {
  expect(stopped(staff, null, "/orders?status=open&page=2")).toEqual({
    redirect: { href: "/sign-in?redirect=%2Forders%3Fstatus%3Dopen%26page%3D2" },
  });
  expect(setResponseStatus).not.toHaveBeenCalled();
});

test("a signed-in person without the role is refused with 403, not sent to sign in", () => {
  expect(stopped(staff, person("member"), "/orders")).toMatchObject({
    name: "AccessDenied",
    status: 403,
  });
  expect(setResponseStatus.mock.calls).toEqual([[403]]);
});

test("a public page that can show a visitor no record refuses them with 401", () => {
  expect(stopped(anyone, null, "/orders", "closed")).toMatchObject({
    name: "AccessDenied",
    status: 401,
  });
  expect(setResponseStatus.mock.calls).toEqual([[401]]);
  // It is closed to visitors only.
  expect(stopped(anyone, person("member"), "/orders", "closed")).toBeUndefined();
});
