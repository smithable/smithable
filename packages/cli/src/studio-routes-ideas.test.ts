// Smith's ideas over Studio's route: asked for, unasked, shown again, and what is kept of them.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Idea } from "@smithable/index";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Exchange, StudioContext } from "./studio-context.js";
import { ideaRoutes, rememberIdeaIn } from "./studio-routes-ideas.js";

const SPEC = `smithable: 0.1
app: { name: Yoga }
models:
  Session:
    fields: { title: string!, day: date! }
  Teacher:
    fields: { name: string!, photo: picture }
pages:
  sessions: { crud: Session }
  teachers: { crud: Teacher }
`;
const AUTH = `smithableAuth: 0.1
signIn: { providers: [email] }
defaultAccess: private
public: { pages: [teachers], read: [Teacher] }
`;
let dir: string;
const kept = () => join(dir, "data/.smithable/ideas.json");

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-26T09:00:00Z") });
  dir = mkdtempSync(join(tmpdir(), "smithable-ideas-"));
  writeFileSync(join(dir, "smithable.yml"), SPEC);
  writeFileSync(join(dir, "smithable.auth.yml"), AUTH);
});
afterEach(() => {
  vi.useRealTimers();
  rmSync(dir, { recursive: true, force: true });
});

const later = (days: number) => vi.setSystemTime(Date.now() + days * 86_400_000);
type Answer = { idea?: Idea; passed?: true; none?: string; ok?: boolean };
async function call(data: Record<string, unknown>): Promise<Answer> {
  let answer: unknown;
  const x = {
    req: { method: "POST" },
    url: new URL("http://studio/api/ideas"),
    json: (given: unknown) => {
      answer = given;
      return true;
    },
    body: async () => data,
  } as unknown as Exchange;
  expect(await ideaRoutes({ dir } as StudioContext, x)).toBe(true);
  return answer as Answer;
}

test("asked for: one at a time until there are no more, what was put away last and said so", async () => {
  const first = await call({ do: "ask", seen: [] });
  expect(first.idea?.offer).toBe("a calendar of the sessions");
  expect(first.passed).toBeUndefined();
  await call({ do: "passed", id: "calendar" });
  const seen: string[] = [];
  let last: Answer = {};
  for (;;) {
    const next = await call({ do: "ask", seen });
    if (!next.idea) {
      expect(next.none).toBe("no more");
      break;
    }
    seen.push(next.idea.id);
    last = next;
  }
  expect(seen).toEqual(["saved", "window", "calendar"]);
  expect(last.passed).toBe(true);
});

test("unasked: once a week, each once, at once after one is added", async () => {
  expect((await call({ do: "offer" })).idea?.id).toBe("calendar");
  await call({ do: "offered", id: "calendar" });
  expect((await call({ do: "offer" })).none).toBe("not now");
  later(6);
  expect((await call({ do: "offer" })).none).toBe("not now");
  later(1);
  expect((await call({ do: "offer" })).idea?.id).toBe("saved");
  await call({ do: "offered", id: "saved" });
  await call({ do: "added", id: "saved" });
  expect((await call({ do: "offer" })).idea?.id).toBe("window");
});

test("two put away in a row end the unasked ones, and asking brings them back", async () => {
  await call({ do: "passed", id: "calendar" });
  await call({ do: "passed", id: "saved" });
  later(60);
  expect((await call({ do: "offer" })).none).toBe("not now");
  expect((await call({ do: "ask", seen: [] })).idea?.id).toBe("window");
  expect((await call({ do: "offer" })).idea?.id).toBe("window");
});

test("a week of rest after feedback, and none is ever unasked with errors in the spec", async () => {
  rememberIdeaIn(dir, { did: "feedback" });
  expect((await call({ do: "offer" })).none).toBe("not now");
  later(7);
  expect((await call({ do: "offer" })).idea?.id).toBe("calendar");
  writeFileSync(join(dir, "smithable.yml"), SPEC.replace("day: date!", "day: dat!"));
  expect((await call({ do: "offer" })).none).toBe("not now");
  // Asked for, the errors come first, and that is said.
  expect((await call({ do: "ask", seen: [] })).none).toBe("errors");
});

test("shown again, it is worked out on the app as it is now", async () => {
  expect((await call({ do: "show", id: "calendar" })).idea?.changes).toHaveLength(1);
  writeFileSync(
    join(dir, "smithable.yml"),
    `${SPEC}  week: { calendar: { model: Session, starts: day } }\n`,
  );
  expect(await call({ do: "show", id: "calendar" })).toEqual({ none: "has it" });
});

test("a guest of a sandbox gets no idea, asked for or not", async () => {
  mkdirSync(join(dir, "data/.smithable"), { recursive: true });
  writeFileSync(
    join(dir, "data/.smithable/beta.json"),
    JSON.stringify({ until: "2026-12-26T10:00:00Z" }),
  );
  for (const what of ["ask", "offer"]) expect((await call({ do: what })).none).toBe("guest");
  expect(existsSync(kept())).toBe(false);
});

test("what is kept is ids and times, and a broken file is an app that has met none", async () => {
  await call({ do: "offered", id: "calendar" });
  expect(JSON.parse(readFileSync(kept(), "utf8"))).toEqual({
    offered: ["calendar"],
    added: [],
    passed: [],
    passes: 0,
    last: "2026-12-26T09:00:00.000Z",
  });
  writeFileSync(kept(), "{");
  expect((await call({ do: "offer" })).idea?.id).toBe("calendar");
  expect((await call({ do: "added", id: "no such" })).ok).toBe(false);
});

test("a project whose folder was moved is not made again", () => {
  rmSync(dir, { recursive: true });
  rememberIdeaIn(dir, { did: "feedback" });
  expect(existsSync(dir)).toBe(false);
});
