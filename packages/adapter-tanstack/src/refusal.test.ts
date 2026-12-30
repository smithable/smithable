import { expect, test } from "vitest";

// The kit's refusal.ts, as the generated apps get it (a path the build does not follow).
const path: string = "../templates/src/kit/refusal.ts";
const kit = (await import(path)) as {
  refusalText(
    error: unknown,
    fallback: string,
    on?: {
      label?: string;
      fields?: { name: string; label: string }[];
      timeZone?: string;
      changes?: boolean;
      [more: string]: unknown;
    },
  ): string;
  conflict(code: string): string;
  signInRefusal(
    error: { status: number; code?: string; message?: string },
    fallback: string,
  ): string;
};
const said = (message: string, on = {}) => kit.refusalText(new Error(message), "Try again.", on);

test("every surface says a refusal in words, never its code (T1010)", () => {
  const customer = { label: "Customer", fields: [{ name: "vatNumber", label: "VAT number" }] };
  expect(said("taken:vat_number", customer)).toBe("Another customer already has this vat number.");
  expect(said("taken:email")).toBe("Another record already has this email.");
  expect(said("in-use", customer)).toBe(
    "This customer is still used by other records. Change or delete those first.",
  );
  expect(said("no-right:Orders")).toMatch(/orders records are not yours/);
  expect(said("full")).toBe("No places left.");
  expect(said("no-value:Total")).toMatch(/Total/);
  expect(said("closed")).toBe("Booking for this has closed.");
  expect(said("cancel-closed")).toBe("It is too late to cancel here. Contact us to change it.");
  expect(said("change-closed")).toMatch(/too late to move or cancel/);
  expect(said("booked:3")).toMatch(/^3 are already taken/);
  expect(said("not-free:2026-11-20T09:00:00Z", { timeZone: "UTC" })).toMatch(/09:00|9:00/);
  for (const code of [
    "taken:email",
    "in-use",
    "no-value:Total",
    "booked:3",
    "cancel-closed",
    "change-closed",
  ])
    expect(said(code)).not.toContain(code);
  // Anything else is said as it came, and nothing at all as the surface's own fallback.
  expect(said("The order is already sent.")).toBe("The order is already sent.");
  expect(kit.refusalText("The order is already sent.", "Try again.")).toBe(
    "The order is already sent.",
  );
  expect(kit.refusalText("no-right:Orders", "Try again.")).toMatch(/orders records are not yours/);
  expect(kit.refusalText(undefined, "Try again.")).toBe("Try again.");
});

test("codes a component used to read itself are said here too (T5170)", () => {
  expect(said("sold-out:Fish soup")).toBe("Sold out: Fish soup");
  expect(said("restore-root-first:Order:Acme")).toMatch(/Restore .*order.*Acme.* first/i);
  expect(said("in-use:12", { label: "Order" })).toMatch(/^This order is still used/);
  expect(said("in-use:12", { titleOf: (id: number) => `No ${id}` })).toMatch(/No 12/);
  expect(said("full", { full: "The last one went." })).toBe("The last one went.");
});

test("a dropped connection is said in the app's words, not the browser's (T5170)", () => {
  expect(kit.refusalText(new TypeError("Failed to fetch"), "Try again.")).toBe("Try again.");
  // What changes something may have been done: the person looks first (T5503).
  expect(kit.refusalText(new TypeError("Failed to fetch"), "Try again.", { changes: true })).toBe(
    "No answer came, so it may have gone through. Look before you try again.",
  );
});

test("a refused delete offers the trash only where a trash would help", () => {
  const facts = {
    id: 1,
    title: "Acme",
    model: "Client",
    label: "Client",
    with: [{ model: "Invoice", label: "Invoice", plural: "Invoices", depth: 1, count: 2 }],
    loose: [],
    together: false,
  };
  const says = (missing: string[]) =>
    kit.conflict(`in-use:${JSON.stringify({ ...facts, missing })}`);
  expect(says([])).toBe('"Acme" is used by 2 invoices, so it cannot be deleted.');
  expect(says(["Invoices"])).toBe(
    '"Acme" is used by 2 invoices, so it cannot be deleted. Turn the trash on for invoices to delete them together.',
  );
});

test("a failed check of the values is said by field, in words", () => {
  const issue = (path: unknown[], received: string, more = {}) => ({
    code: "invalid_type",
    path,
    message: `Invalid input: expected number, received ${received}`,
    ...more,
  });
  const fields = [
    { name: "quantity", label: "Quantity", kind: "int" },
    { name: "price", label: "Price", kind: "money" },
    { name: "title", label: "Title", kind: "string" },
  ];
  const problems = JSON.stringify([
    issue(["values", "quantity"], "null"),
    issue(["values", "price"], "NaN"),
    { code: "too_big", path: ["values", "title"], message: "At most 200 characters" },
  ]);
  expect(said(problems, { fields })).toBe(
    "Quantity: Required; Price: Enter a number; Title: At most 200 characters",
  );
  // A field the surface does not show, and a thread's text, which has none.
  expect(said(JSON.stringify([issue(["values", "paidOn"], "undefined")]))).toBe(
    "Paid on: Required",
  );
  // Not such a list: said as it came.
  expect(said("[draft] is not sent")).toBe("[draft] is not sent");
});

test.each(["en", "sv"])(
  "in %s, a refusal that named no way on says what to do",
  async (language) => {
    const words: string = `../templates/src/kit/words/${language}.ts`;
    const w = ((await import(words)) as { w: Record<string, unknown> }).w;
    for (const key of ["cannotBeDoneNow", "couldNotSendCode", "fileNotAdded", "pictureRefused"])
      expect(w[key], key).toMatch(/again|försök igen|ladda om/i);
  },
);

test.each(["en", "sv"])("in %s, each refusal of a sign-in has its words", async (language) => {
  const words: string = `../templates/src/kit/words/${language}.ts`;
  const { w } = (await import(words)) as { w: { signInRefused: Record<string, string> } };
  expect(Object.keys(w.signInRefused).sort()).toEqual([
    "INVALID_EMAIL",
    "INVALID_OTP",
    "OTP_EXPIRED",
    "TOO_MANY_ATTEMPTS",
  ]);
  for (const text of Object.values(w.signInRefused)) expect(text).toMatch(/^\p{Lu}.*\.$/su);
});

test("a refused sign-in is said by the library's code, never in its words", () => {
  const refused = (error: { status: number; code?: string; message?: string }) =>
    kit.signInRefusal(error, "Could not sign in.");
  const library = { status: 400, message: "Invalid OTP" };
  expect(refused({ ...library, code: "INVALID_OTP" })).toBe(
    "That code is not right. Check it, or ask for a new one.",
  );
  expect(refused({ ...library, code: "OTP_EXPIRED" })).toMatch(/too old/);
  expect(refused({ ...library, status: 403, code: "TOO_MANY_ATTEMPTS" })).toMatch(/too many times/);
  expect(refused({ ...library, code: "INVALID_EMAIL" })).toBe("Enter a valid email address.");
  expect(refused({ status: 429, message: "Too many requests." })).toMatch(
    /^Too many sign-in codes/,
  );
  // The app's own refusal has no code, and is in its words already.
  expect(refused({ status: 403, message: "Only invited people." })).toBe("Only invited people.");
  // Anything else says nothing of the library: a code without words, one that is no key of its own, none.
  for (const code of ["INVALID_ORIGIN", "toString", undefined])
    expect(refused({ ...library, code })).toBe("Could not sign in.");
  expect(refused({ ...library, status: 403, code: "INVALID_ORIGIN" })).toBe("Could not sign in.");
  expect(refused({ status: 500 })).toBe("Could not sign in.");
});

test("an action whose condition no longer fits says the record may have changed", () => {
  expect(said("This cannot be done now.")).toBe(
    "This cannot be done now: the record may have changed. Load the page again to see it as it is.",
  );
});
