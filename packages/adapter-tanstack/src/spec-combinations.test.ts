import { emptyContent, type SpecIR, validateAuth, validateSpec } from "@smithable/core";
import { describe, expect, test } from "vitest";
import { generateApp } from "./generate.js";

// Combinations a spec may write that validated and then generated code that did not type-check
// (T2727): an owner that is a required address, a calendar filtering by a reference its model's own
// list does not, a review of a field of files, a number counting up per owner where the owner may be
// nobody, and a schedule without days off. Each fixed in what is generated.
const spec = `smithable: 0.1
app: { name: Workshop, timezone: Europe/Mariehamn }
models:
  Employee:
    fields:
      name: string!
  Session:
    fields:
      title: string!
      startsAt: datetime!
      durationMinutes: { type: int!, default: 60 }
      mentor: Employee
  Repair:
    review: [attachments]
    ownedBy: memberEmail
    fields:
      item: string!
      memberEmail: email!
      attachments: files
      number: { type: int!, sequence: true }
  Bench:
    fields:
      name: string!
    schedule:
      hours: { mon-fri: "09:00-17:00" }
      breaks: "12:00-12:30"
      gap: 10
  Booking:
    fields:
      bench: Bench!
      startsAt: datetime!
      minutes: { type: int!, default: 30 }
      status: { type: booked | cancelled, default: booked }
    occupies:
      resource: bench
      starts: startsAt
      duration: minutes
      while: { status: [booked] }
      cancelUntil: 12h
pages:
  sessions:
    crud: Session
  calendar:
    calendar: { model: Session, starts: startsAt, duration: durationMinutes, title: title }
    filters: [mentor]
  repairs:
    crud: Repair
  uploadReview:
    review: [Repair]
`;
const authText = `smithableAuth: 0.1
signIn: { providers: [email], selfSignUp: true }
defaultAccess: private
roles:
  admin: all
  staff: { pages: all, read: all, create: all, write: all, review: [Repair] }
  member:
    pages: [sessions, calendar, repairs]
    read: [Session, Employee]
    create: [Repair]
defaultRole: member
`;

function generate() {
  const roles = validateAuth({ path: "smithable.auth.yml", text: authText }).auth?.roles.map(
    (r) => r.name,
  );
  const checked = validateSpec({ path: "smithable.yml", text: spec }, roles ? { roles } : {});
  if (!checked.ir)
    throw new Error(checked.diagnostics.map((d) => `${d.code}: ${d.message}`).join("\n"));
  const ir = checked.ir as SpecIR;
  const auth = validateAuth({ path: "smithable.auth.yml", text: authText }, ir).auth;
  if (!auth) throw new Error("the auth file did not validate");
  const files = generateApp(ir, { smithableVersion: "0.0.0", auth, content: emptyContent() });
  return (path: string) => files.find((f) => f.path === path)?.content ?? "";
}

describe("spec combinations that validated but did not type-check (T2727)", () => {
  const file = generate();

  test("a required address owner has one key in the schema: its check, made optional", () => {
    const schema = file("src/generated/repair.schema.ts");
    expect(schema.match(/^ {2}memberEmail:/gm)).toHaveLength(1);
    expect(schema).toContain("  memberEmail: z.email(w.enterValidEmail).optional(),");
  });

  test("the development door reads the owning address as a string", () => {
    const door = file("src/generated/dev-door.server.ts");
    expect(door).toContain(
      "addressOwner((row as Record<string, string | null>).memberEmail, viewer)",
    );
    expect(door).not.toContain("addressOwner(row.memberEmail");
  });

  test("a form's options carry the address owner only when it is left out (null)", () => {
    for (const route of ["src/routes/repairs/new.tsx", "src/routes/repairs/$id.tsx"]) {
      const page = file(route);
      expect(page).toContain(
        "...((await repairOwnerOptions()) === null ? { memberEmail: null } : {})",
      );
      expect(page).not.toContain("memberEmail: await repairOwnerOptions()");
    }
  });

  test("a calendar filtering by a reference gives the referenced model its pick functions", () => {
    expect(file("src/routes/calendar/index.tsx")).toContain("employeeData.pickCount(viewer)");
    const employees = file("src/generated/employee.server.ts");
    expect(employees).toContain("pickCount(viewer: Viewer | null): number {");
    expect(employees).toMatch(/\n {2}pick\(/);
  });

  test("a rejected file of a files field is taken out, and nothing is returned for it", () => {
    const review = file("src/generated/review.server.ts");
    const takeOut = review.slice(review.indexOf("takeOut:"), review.indexOf("usedElsewhere:"));
    expect(takeOut).toContain(".filter((v) => v.file !== file)");
    expect(takeOut).not.toContain(".find((v) => v.file === file)");
  });

  test("a number counted per owner finds the highest of records with no owner by isNull", () => {
    const repairs = file("src/generated/repair.server.ts");
    expect(repairs).toContain(
      ".where(((o) => (o == null ? isNull(schema.repairs.memberEmail) : eq(schema.repairs.memberEmail, o)))(ownerFor(viewer, values.memberEmail)))",
    );
    expect(repairs).toMatch(/^import \{[^}]*\bisNull\b[^}]*\} from "drizzle-orm";/m);
  });

  test("a schedule without days off imports no gt, which only the days off read", () => {
    const bookings = file("src/generated/booking.server.ts");
    const drizzle = bookings.match(/^import \{([^}]*)\} from "drizzle-orm";/m)?.[1] ?? "";
    expect(drizzle).not.toMatch(/\bgt\b/);
    expect(bookings).not.toMatch(/\bgt\(/);
    expect(bookings).toContain("fitsTime(SCHEDULE,");
  });
});
