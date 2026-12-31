// The sign-in as a role that development and a demo offer, run as generated: signing in again as the
// same role, from a new window or after a restart, is the same person with that role.
// biome-ignore lint/correctness/noNodejsModules: the test runs on Node and strips the types of generated code
import { stripTypeScriptTypes } from "node:module";
import { type AuthIR, validateAuth } from "@smithable/core";
import { expect, test } from "vitest";
import { signInRoute } from "./auth.js";

type User = { id: string; email: string; role: string };

/** The generated sign-in over a list of users kept as the sign-in library keeps them. */
function devSignIn(people: boolean) {
  const auth = validateAuth({
    path: "smithable.auth.yml",
    text: "smithableAuth: 0.1\nsignIn: { providers: [email], allowedDomains: [acme.example] }\ndefaultAccess: private\nroles: { admin: {}, frontDesk: { pages: all }, reader: { pages: all } }\ndefaultRole: reader\n",
  }).auth as AuthIR;
  const route = signInRoute(auth, "/", false, people);
  const code = route
    .slice(route.indexOf("const ROLES ="), route.indexOf("export const Route ="))
    .replaceAll("import.meta.env.DEV", "true");
  const users: User[] = [];
  const passwords = new Map<string, string>();
  const found = (matches: (u: User) => boolean) => ({ get: () => users.find(matches) });
  const given = {
    user: { id: "id", email: "email" },
    eq: (column: keyof User, value: string) => (u: User) => u[column] === value,
    db: {
      select: () => ({ from: () => ({ where: found }) }),
      update: () => ({
        set: (values: Partial<User>) => ({
          where: (matches: (u: User) => boolean) => ({
            run: () => {
              for (const u of users.filter(matches)) Object.assign(u, values);
            },
          }),
        }),
      }),
    },
    auth: {
      $context: Promise.resolve({
        password: { hash: async (password: string) => password },
        internalAdapter: {
          // An address is stored in small letters, and once.
          createUser: async ({ email }: { email: string }) => {
            const stored = email.toLowerCase();
            if (users.some((u) => u.email === stored))
              throw new Error("UNIQUE constraint failed: user.email");
            const made = { id: `u${users.length + 1}`, email: stored, role: "reader" };
            users.push(made);
            return made;
          },
          linkAccount: async (a: { userId: string; password: string }) =>
            passwords.set(a.userId, a.password),
          findAccounts: async (id: string) =>
            passwords.has(id) ? [{ providerId: "credential" }] : [],
          updatePassword: async (id: string, password: string) => passwords.set(id, password),
        },
      }),
      api: {
        signInEmail: async ({ body }: { body: { email: string; password: string } }) => {
          const who = users.find((u) => u.email === body.email.toLowerCase());
          if (!who || passwords.get(who.id) !== body.password) throw new Error("Not signed in.");
        },
      },
    },
    oneOf: (value: unknown, known: readonly unknown[]) =>
      known.includes(value) ? value : undefined,
    getRequestHeaders: () => new Headers(),
    createServerFn: () => {
      let read = (value: unknown) => value;
      const made = {
        validator: (validate: typeof read) => {
          read = validate;
          return made;
        },
        handler: (run: (given: { data: unknown }) => unknown) => async (sent?: { data: unknown }) =>
          run({ data: read(sent?.data) }),
      };
      return made;
    },
    demoSignIn: false,
    SAMPLE_PEOPLE: [],
    w: {},
  };
  /** The file as a server that has just started runs it: it has no password in mind. */
  const start = () =>
    new Function(...Object.keys(given), `${stripTypeScriptTypes(code)}\nreturn devSignIn;`)(
      ...Object.values(given),
    ) as (sent: { data: string }) => Promise<void>;
  return { start, users };
}

test.each([false, true])(
  "a role with a capital letter signs in as itself each time (sample users: %s)",
  async (people) => {
    const { start, users } = devSignIn(people);
    const signIn = start();
    const desk = [{ id: "u1", email: "dev-frontdesk@acme.example", role: "frontDesk" }];
    await signIn({ data: "frontDesk" });
    expect(users).toEqual(desk);
    await signIn({ data: "frontDesk" });
    expect(users).toEqual(desk);
    await start()({ data: "frontDesk" });
    expect(users).toEqual(desk);
  },
);
