// Who sees everyone's records, asked once a first build is made where the person answered that it
// depends on the role (T3290): each person's records are their own, and the draft's roles say who
// may change them but not always who sees them. Nothing is opened by guessing: each such role is
// one question, and only its yes, in the very words offered here, grants the reading.
import {
  type AuthIR,
  type applyOperations,
  type ProjectFiles,
  type RoleIR,
  readAccess,
  rolesWithoutPages,
  type SpecIR,
  validateAuth,
  validateSpec,
} from "@smithable/core";
import type { Assumption } from "./draft.js";

type Steps = Parameters<typeof applyOperations>[1];

/** Whether anyone at all may sign up. */
export const anyoneJoins = ({ signIn }: AuthIR): boolean =>
  signIn !== "none" && signIn.selfSignUp && !signIn.allowedDomains?.length;

interface Reading {
  question: string;
  yes: string;
  operations: Steps;
  /** The role may change or delete records it does not see. */
  blind: boolean;
}

/** What could be opened to one role: the kinds it changes unseen, else every kind it does not see. */
function readingOf(ir: SpecIR, auth: AuthIR, { name, grants }: RoleIR): Reading | undefined {
  // The role everyone gets by signing up is never offered the others' records.
  const joins = name === auth.defaultRole;
  if (name === "admin" || grants === "all" || (joins && anyoneJoins(auth))) return undefined;
  const unseen = ir.models
    .filter((model) => {
      const { public: open, roles, where } = readAccess(model, ir.models, auth);
      return !roles.includes(name) && !(open && !where);
    })
    .map((model) => model.name);
  const changed = unseen.filter((kind) =>
    [grants.write, grants.delete].some((names) => names === "all" || names?.includes(kind)),
  );
  const blind = changed.length > 0;
  // One that reads some kinds already, and changes no other, was given just those.
  const kinds = blind ? changed : grants.read?.length ? [] : unseen;
  if (!kinds.length) return undefined;
  // Every kind to change, those added later too: every kind to see. Never for who just joins.
  const every = !joins && [grants.write, grants.delete].includes("all");
  const what = every ? "records, of every kind" : `${kinds.join(", ")} records`;
  // Seen only on a page: a role that opens none gets the lists of these kinds with them.
  const pages = rolesWithoutPages(ir, auth).some((role) => role.name === name)
    ? ir.pages.flatMap(({ id, pattern }) =>
        // "all" and "none" have their own meaning in the grant operation.
        pattern.kind === "crud" && kinds.includes(pattern.model) && id !== "all" && id !== "none"
          ? [id]
          : [],
      )
    : [];
  return {
    question: `May ${name} see everyone's ${what}?`,
    yes: [
      `Yes, ${name} sees everyone's ${what}`,
      pages.length ? ` and opens ${pages.join(", ")}` : "",
      joins ? `. Everyone who joins is ${name}` : "",
    ].join(""),
    operations: [
      {
        op: "grant",
        args: {
          role: name,
          what: "read",
          names: every ? ["all"] : [...(grants.read ?? []), ...kinds],
        },
      },
      ...(pages.length ? [{ op: "grant", args: { role: name, what: "pages", names: pages } }] : []),
    ],
    blind,
  };
}

function readings(files: ProjectFiles): { all: Reading[]; someoneReads: boolean } {
  const none = { all: [], someoneReads: false };
  const { ir } = validateSpec(
    { path: "smithable.yml", text: files.spec },
    files.plugins ? { plugins: files.plugins } : {},
  );
  if (!ir || !files.auth) return none;
  const { auth } = validateAuth({ path: "smithable.auth.yml", text: files.auth }, ir);
  if (!auth || auth.signIn === "none" || auth.defaultAccess !== "private") return none;
  return {
    all: auth.roles.flatMap((role) => readingOf(ir, auth, role) ?? []),
    someoneReads: auth.roles.some(
      ({ name, grants }) => name !== "admin" && (grants === "all" || grants.read?.length),
    ),
  };
}

/**
 * The questions: one for each role that may change what it does not see. Where there is none and
 * no role sees everyone's records, though the person said some do, one for each other role.
 */
export function readingQuestions(files: ProjectFiles): Assumption[] {
  const { all, someoneReads } = readings(files);
  const blind = all.filter((reading) => reading.blind);
  return (blind.length || someoneReads ? blind : all).map(({ question, yes, blind }) => ({
    part: "roles",
    question,
    chosen: `No, only their own${blind ? ", though they may change or delete everyone's" : ""}.`,
    options: [yes],
  }));
}

/** The steps of a yes to one of them, said back whole, on the app as it is now. */
export const offeredReading = (files: ProjectFiles, request: string): Steps | undefined =>
  readings(files).all.find(({ question, yes }) => request.trim() === `${question} ${yes}`)
    ?.operations;
