import { afterEach, beforeEach, expect, test, vi } from "vitest";

const m = vi.hoisted(() => ({
  people: [] as object[],
  waiting: [] as object[],
  queueReview: vi.fn(),
  error: vi.fn(),
}));
vi.mock("drizzle-orm", () => ({ and: () => {}, eq: () => {}, inArray: () => {} }));
vi.mock("#/db/schema", () => ({ user: { people: true }, fileReviews: {} }));
vi.mock("#/db", () => ({
  db: {
    select: () => ({
      from: (table: { people?: boolean }) => ({
        where: () => ({ all: () => (table.people ? m.people : m.waiting) }),
      }),
    }),
  },
}));
vi.mock("#/generated/review", () => ({
  REVIEW_PAGE: "/moderation",
  REVIEWER_ROLES: { Listing: ["admin"] },
}));
const kit = "../../adapter-tanstack/templates/src/kit";
vi.mock("../../adapter-tanstack/templates/src/kit/outgoing.server", () => ({
  queueReview: m.queueReview,
}));
vi.mock("../../adapter-tanstack/templates/src/kit/log.server", () => ({ log: { error: m.error } }));
vi.mock("../../adapter-tanstack/templates/src/kit/words", () => ({
  w: {
    reviewMailSubject: (n: number, app: string) => `${n} in ${app}`,
    reviewMailText: (n: number, link: string) => `${n} at ${link}`,
  },
}));

const MINUTE = 60_000;
let tell: (app: string, model: string, now: number) => void;
beforeEach(async () => {
  vi.resetModules();
  vi.stubEnv("BETTER_AUTH_URL", "https://market.example");
  m.people = [
    { id: "a", email: "ada@market.example", role: "admin" },
    { id: "b", email: "bo@market.example", role: "admin" },
  ];
  m.waiting = [{ id: 1 }];
  m.queueReview.mockReset();
  m.error.mockReset();
  const path: string = `${kit}/review-mail.server.ts`;
  tell = ((await import(path)) as { tellReviewers: typeof tell }).tellReviewers;
});
afterEach(() => vi.unstubAllEnvs());
const told = () => m.queueReview.mock.calls.map(([mail]) => (mail as { to: string }).to);

test("each reviewer's mail goes to the outbox, once in fifteen minutes", () => {
  const now = Date.now();
  tell("Market", "Listing", now);
  expect(m.queueReview.mock.calls[0]).toEqual([
    {
      to: "ada@market.example",
      subject: "1 in Market",
      text: "1 at https://market.example/moderation",
    },
  ]);
  tell("Market", "Listing", now + 14 * MINUTE);
  expect(told()).toEqual(["ada@market.example", "bo@market.example"]);
  tell("Market", "Listing", now + 15 * MINUTE);
  expect(told()).toHaveLength(4);
});

test("a reviewer whose mail could not be queued is told at the next file, and the others are told", () => {
  const now = Date.now();
  m.queueReview.mockImplementationOnce(() => {
    throw new Error("database is locked");
  });
  tell("Market", "Listing", now);
  expect(m.error).toHaveBeenCalledTimes(1);
  expect(told()).toEqual(["ada@market.example", "bo@market.example"]);
  tell("Market", "Listing", now + MINUTE);
  expect(told().slice(2)).toEqual(["ada@market.example"]);
});
