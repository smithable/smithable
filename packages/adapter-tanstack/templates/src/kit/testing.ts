// Smithable app kit: what a test of your own code uses (docs/design/custom-code-surface.md §3).
import { randomUUID } from "node:crypto";
import { db } from "#/db";
import { user } from "#/db/schema";
import { type Caller, testCaller } from "./caller.server";

/** Someone new who is signed in with the role, for the functions in src/generated/use. */
export function caller(role: string): Caller {
  const n = randomUUID().slice(0, 8);
  const person = {
    id: `test-user-${n}`,
    name: `Test ${role} ${n}`,
    email: `user${n}@example.com`,
    role,
  };
  // Made first: outside a test run it throws, and nobody is added.
  const made = testCaller({ ...person, proven: true });
  db.insert(user)
    .values({ ...person, emailVerified: true })
    .run();
  return made;
}
