// biome-ignore lint/correctness/noNodejsModules: the test reads the fixture typecheck-app.sh generates.
import { readFileSync } from "node:fs";
import { type AuthIR, type SpecIR, validateAuth, validateSpec } from "@smithable/core";
import { describe, expect, test } from "vitest";
import { generateApp } from "./generate.js";

// Records on two pages, one for the desk and one for whoever made them: every link goes to the
// page its reader may open, whichever the spec names first. The app itself runs its own tests
// (src/custom/links.test.ts there).
const fixture = (file: string) =>
  readFileSync(new URL(`../../../scripts/fixtures/page-links/${file}`, import.meta.url), "utf8");
const SPEC = fixture("smithable.yml");
const OWN = "  myRequests:\n    crud: Request\n    mine: true\n";
const DESK = "  requests:\n    crud: Request\n    contact: owner\n";

function app(spec: string, access = fixture("smithable.auth.yml")) {
  const { ir, diagnostics } = validateSpec({ path: "smithable.yml", text: spec });
  expect(diagnostics).toEqual([]);
  const auth = validateAuth({ path: "smithable.auth.yml", text: access }, ir as SpecIR)
    .auth as AuthIR;
  const files = generateApp(ir as SpecIR, { smithableVersion: "0.0.0", auth });
  return (path: string) => files.find((f) => f.path === path)?.content ?? "";
}

describe.each([
  ["the maker's page first", SPEC],
  ["the desk's page first", SPEC.replace(OWN + DESK, DESK + OWN)],
])("%s", (_order, spec) => {
  const file = app(spec);

  test("both orders are what they say", () => {
    expect(spec.includes(OWN + DESK) || spec.includes(DESK + OWN)).toBe(true);
    expect(spec.includes(OWN + DESK)).toBe(_order.startsWith("the maker"));
  });

  test("the pages of a model are tried with everyone's records first", () => {
    expect(file("src/generated/pages.ts")).toContain(
      'Request: [["requests","/requests/"],["myRequests","/my-requests/"]],',
    );
  });

  test("a page both open asks which page is the viewer's", () => {
    for (const path of ["overview/index", "week/index", "halls/$id"]) {
      const page = file(`src/routes/${path}.tsx`);
      expect(page, path).toContain('pageFor("Request", viewer)');
      // No record's address on either page is written into it.
      expect(page, path).not.toMatch(/\/(my-)?requests\//);
    }
    expect(file("src/routes/overview/index.tsx")).toContain(
      "href={requestPage && `${requestPage}\\${id}`}",
    );
  });

  test("a new form goes back to the page it was opened from", () => {
    expect(file("src/routes/my-requests/$id.tsx")).toContain('_from: "myRequests"');
    expect(file("src/routes/requests/$id.tsx")).toContain('_from: "requests"');
    expect(file("src/routes/notes/new.tsx")).toContain('pageFor("Request", viewer, search._from)');
  });

  test("a booking's form is the one the viewer may open", () => {
    expect(file("src/generated/visit.ts")).toContain("form: at && `${at}new?hall=${id}`,");
    expect(file("src/routes/halls/$id.tsx")).not.toMatch(/form=\{/);
  });

  test("a mail links to the page of the role it goes to", () => {
    const mails = file("src/generated/outgoing.server.ts");
    const entry = (name: string) =>
      mails.slice(mails.indexOf(`    name: "${name}"`)).split("\n  },")[0] as string;
    expect(mails).toContain("link: `/requests/${r.id}`");
    // The desk's page is what every link is unless its entry says other pages.
    expect(entry("newRequest")).not.toContain("pages:");
    for (const name of ["receipt", "changed"])
      expect(entry(name)).toContain(
        'pages: {"admin":"/my-requests/","desk":"/requests/","guest":"/my-requests/"}',
      );
    expect(mails).toMatch(/"auditList": \{.*, at: null \}/);
    expect(mails).not.toMatch(/"deskList": \{.*at:/);
  });

  test("an article's Edit link is on the page its editor may open", () => {
    const article = file("src/routes/news/$address.tsx");
    expect(article).toMatch(/import \{[^}]*\bpageFor\b[^}]*\} from "#\/generated\/pages"/);
    expect(article).toContain('(pageFor("Post", viewer))');
  });

  test("the reviewers of a file open its record on their page", () => {
    // One of their roles opens no page of the records, so the review page asks for each.
    const review = file("src/generated/review.server.ts");
    expect(review).toContain('(pageFor("Request", viewer))');
    expect(review).toContain('import { pageFor } from "#/generated/pages";');
  });
});

test("an app whose readers all open the same page has nothing to ask", () => {
  const file = app(
    SPEC.replace(OWN, "")
      .replace("  myVisits: { crud: Visit, mine: true }\n", "")
      .replace("  myPosts: { crud: Post, mine: true }\n", ""),
    fixture("smithable.auth.yml")
      .replace("myRequests, myVisits", "requests, visits")
      .replace("auditor: { pages: [", "auditor: { pages: [requests, visits, notes, posts, ")
      .replace("news, myPosts", "news, posts")
      .replace("cashier: { pages: [", "cashier: { pages: [requests, visits, notes, posts, "),
  );
  expect(file("src/generated/pages.ts")).toContain("pageAccess");
  expect(file("src/generated/pages.ts")).not.toContain("pageFor");
  expect(file("src/generated/outgoing.server.ts")).not.toMatch(/byPage|pages:/);
  expect(file("src/routes/halls/$id.tsx")).toContain('to: "/requests/$id"');
  expect(file("src/generated/review.server.ts")).toContain("href: (id) => `/requests/${id}`,");
});
