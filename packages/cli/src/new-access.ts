import {
  type Assumption,
  closestStarter,
  mailFor,
  nameButtons,
  noticeMissing,
  openButtons,
  ownerMailOffer,
  ownWords,
  readDescription,
  readSharing,
  readsBothSharings,
  starterScore,
  visitorsMayLook,
  visitorsReading,
} from "@smithable/ai";
import {
  type AuthIR,
  applyOperations,
  humanize,
  LANGUAGE_DATA,
  modelAccess,
  pageModel,
  pageModels,
  partSections,
  patternInfo,
  rolesWithoutPages,
  type SpecIR,
  siteButton,
  siteTarget,
  stagePage,
  validateAuth,
  validateContent,
  validateSpec,
  validateUx,
  withBusiness,
} from "@smithable/core";
import { noSignIn } from "@smithable/index";
import { called } from "./called.js";
import { OFFERED_STARTERS, STARTERS } from "./starters.gen.js";

/** What a starter lets anyone use without signing in: the kinds of record and the pages. */
function publicOf(name: string): {
  read: string[];
  pages: { id: string; model?: string }[];
  signIn?: false;
  /** For a starter with no sign-in: what anyone can use, and that nothing else works (T769). */
  closed?: string;
} {
  const files = STARTERS[name] as Record<string, string> | undefined;
  if (!files?.["smithable.yml"] || !files["smithable.auth.yml"]) return { read: [], pages: [] };
  const ir = validateSpec({ path: "smithable.yml", text: files["smithable.yml"] }).ir;
  if (!ir) return { read: [], pages: [] };
  const auth = validateAuth(
    { path: "smithable.auth.yml", text: files["smithable.auth.yml"] },
    ir,
  ).auth;
  if (!auth) return { read: [], pages: [] };
  // Without sign-in too, only what public names is open (core's access; T769).
  const pages = ir.pages.filter((p) => auth.public.pages.includes(p.id));
  const closed = noSignIn(ir, auth);
  return {
    ...(closed ? { signIn: false as const, closed } : {}),
    read: auth.public.read,
    pages: pages.map((p) => ({
      id: p.id,
      ...("model" in p.pattern ? { model: String(p.pattern.model) } : {}),
    })),
  };
}

/** The kinds of record a starter lets anyone read without signing in (its `public: read`). */
export function publicRecords(name: string): string[] {
  return publicOf(name).read;
}

/**
 * What a starter that lets anyone read records says with its suggestion: which, and the operation
 * that keeps them private (nothing read without signing in; the pages that list them closed too).
 */
export function publicNote(name: string, description?: string): string | undefined {
  const { read, pages, signIn, closed } = publicOf(name);
  // No sign-in: said whether or not anything is public, since nothing else works for anyone.
  if (signIn === false && closed) return closed.replace(/^This app/, `The ${name} starter`);
  if (!read.length) return undefined;
  // Made from a description, the app does not take this over unless it was chosen (keptPrivate).
  if (description !== undefined && !visitorsMayLook(description))
    return `The ${name} starter is a public site. Your app keeps its ${read.join(", ")} records private until you choose to show them (Who can, under No code).`;
  const kept = pages.filter((p) => !p.model || !read.includes(p.model)).map((p) => p.id);
  return `The ${name} starter is a public site: anyone can read its ${read.join(", ")} records without signing in. To keep them private: smithable op setPublic --pages ${kept.length ? kept.join(",") : '""'} --read ""`;
}

const ACCESS_QUESTION =
  "Should everyone who signs in see all of these records, or each person only their own?";
export const SHARED_ANSWER = "Everyone who signs in sees all of these";
const OWN_ANSWER = "Each person sees only their own";
/** Offered when the description says both (T3269): what each role sees, as it says. */
const ROLE_ANSWER = "It depends on the role, as the description says";

/**
 * Shared, each their own, or per role: a person's explicit choice, from the access question's
 * answers. Per role keeps each person's records their own, and a role sees more only by its grants.
 */
export type AccessChoice = "shared" | "own" | "roles";

/**
 * The access question before a first build (T2505): asked whenever the description names a team
 * or says people work on the same records, unless it says each record is its writer's alone,
 * until it is answered. Words only make it worth
 * asking; shared comes only from the person's choice.
 */
export function accessQuestion(
  description: string,
  answered?: AccessChoice,
): { question: string; options: string[] } | undefined {
  return answered === undefined && worthAsking(description)
    ? {
        question: ACCESS_QUESTION,
        options: [
          SHARED_ANSWER,
          OWN_ANSWER,
          // Said both ways: neither of the two fits, and a person should not have to say so (T3269).
          ...(readsBothSharings(description) ? [ROLE_ANSWER] : []),
        ],
      }
    : undefined;
}

function worthAsking(description: string): boolean {
  const words = readSharing(description);
  // Each record said to be its writer's alone: private is the safe side, nothing to ask.
  if (words === "own") return false;
  if (words === "shared") return true;
  // Said both ways: the per-role answer is offered (T3269).
  if (readsBothSharings(description)) return true;
  const reading = readDescription(description);
  return (
    reading.audience === "team" || reading.trace.some((t) => t.as.split(", ").includes("team"))
  );
}

/** One of the access question's choices, exactly as offered (case aside), else nothing. */
export function accessChoice(answer: string): AccessChoice | undefined {
  const said = answer.trim().toLowerCase();
  if (said === SHARED_ANSWER.toLowerCase()) return "shared";
  if (said === OWN_ANSWER.toLowerCase()) return "own";
  if (said === ROLE_ANSWER.toLowerCase()) return "roles";
  return undefined;
}

/**
 * Each person's records their own where the description has people from outside (T857): after the
 * draft, when it made every record readable by everyone signed in (shared) and the starter did not:
 * - the reader settled that people from outside sign up (neighbours, members, customers): back to
 *   private, said as an assumption, since they would otherwise read each other's records;
 * - the reader settled a team or one person: back to private until they choose, the question
 *   shown where worth asking (T2560); answered shared, colleagues see each other's work;
 * - the reader could not tell: kept, and said as an assumption so it is seen.
 * A starter that is shared itself (a support desk, a CRM) is inherited, not decided: kept.
 */
export function keptOwn(
  files: Record<string, string>,
  description: string,
  starter?: Record<string, string>,
  answered?: AccessChoice,
): { files: Record<string, string>; assumption?: Assumption; refused?: string } {
  const spec = files["smithable.yml"];
  const authText = files["smithable.auth.yml"];
  const ir = spec ? validateSpec({ path: "smithable.yml", text: spec }).ir : undefined;
  const auth =
    ir && authText !== undefined
      ? validateAuth({ path: "smithable.auth.yml", text: authText }, ir).auth
      : undefined;
  if (!spec || !authText || !ir || !auth || auth.signIn === "none")
    // A per-role answer needs sign-in and rules to keep: without them nothing is built (T3269).
    return answered === "roles"
      ? {
          files,
          refused: `Each role's access, as you answered, needs sign-in and access rules, and this draft has ${auth?.signIn === "none" ? "no sign-in" : "no valid access rules"}, so nothing was built. Say in the description how people sign in, and run it again.`,
        }
      : { files };
  const kinds = called(
    files,
    ir.models.map((m) => m.name),
  );
  const question = `Should everyone who signs in see all the ${kinds}, or each person only their own?`;
  const shared = SHARED_ANSWER;
  const own = OWN_ANSWER;
  // Who sees whose records (T2505). Words never make them shared: a staff log may be each
  // member's or the team's, every rule for telling them apart met a counter-case, and the two
  // mistakes are not equal (private by mistake is one click; shared by mistake shows one person's
  // records to the others). So a private draft stays private until the person answers, and where
  // the description makes it worth asking (readSharing, the reader's team words: no model, never
  // a field's or a role's name) the question is shown first among the assumptions.
  if (answered === "roles") return perRole(files, spec, authText, auth, ir.models, question);
  const sharing = answered ?? readSharing(description);
  if (auth.defaultAccess === "private") {
    if (answered === "shared") {
      const opened = applyOperations({ spec, auth: authText }, [
        { op: "setDefaultAccess", args: { access: "shared" } },
      ]);
      if (opened.ok && opened.files.auth !== undefined)
        return {
          files: { ...files, "smithable.auth.yml": opened.files.auth },
          assumption: {
            part: "signedIn",
            question,
            chosen: `${shared}, as you answered.`,
            options: [own],
          },
        };
    }
    if (answered === undefined && worthAsking(description))
      return {
        files,
        assumption: {
          part: "signedIn",
          question,
          chosen: `${own}, until you choose.`,
          options: [shared],
        },
      };
    return { files };
  }
  if (auth.defaultAccess !== "shared") return { files };
  const starterAuth = starter?.["smithable.auth.yml"];
  const starterIr =
    starter?.["smithable.yml"] &&
    validateSpec({ path: "smithable.yml", text: starter["smithable.yml"] }).ir;
  const inherited =
    starterAuth !== undefined &&
    starterIr &&
    validateAuth({ path: "smithable.auth.yml", text: starterAuth }, starterIr).auth
      ?.defaultAccess === "shared";
  // Only an answer keeps it shared outright; words alone go by the rules below (T857), and where
  // the draft stays shared on them the question is shown (Fable M10942).
  if (answered === "shared") return { files };
  const asked =
    sharing === "shared"
      ? { part: "signedIn" as const, question, chosen: `${shared}.`, options: [own] }
      : undefined;
  if (inherited && sharing !== "own") return asked ? { files, assumption: asked } : { files };
  const audience = readDescription(description).audience;
  // A team or one person, unanswered: the draft's shared is no choice of theirs, so back to
  // private until they choose, the question shown where worth asking, as for a private draft
  // (T2560). An unattended build never asks, so it never opens records on the draft alone.
  if (sharing !== "own" && (audience === "team" || audience === "me")) {
    const closed = applyOperations({ spec, auth: authText }, [
      { op: "setDefaultAccess", args: { access: "private" } },
    ]);
    if (closed.ok && closed.files.auth !== undefined) {
      const back = { ...files, "smithable.auth.yml": closed.files.auth };
      return worthAsking(description)
        ? {
            files: back,
            assumption: {
              part: "signedIn",
              question,
              chosen: `${own}, until you choose.`,
              options: [shared],
            },
          }
        : { files: back };
    }
    // Not made private: said, as for people from outside below (T2940), never kept shared quietly.
    return {
      files,
      assumption: {
        part: "signedIn",
        question,
        chosen: `${shared}: it could not be made private (${closed.ok ? "no rules file" : closed.message}).`,
        options: [own],
      },
    };
  }
  if (audience === undefined && sharing !== "own")
    return {
      files,
      assumption: {
        part: "signedIn",
        question,
        chosen: `${shared}.`,
        options: [own],
      },
    };
  const result = applyOperations({ spec, auth: authText }, [
    { op: "setDefaultAccess", args: { access: "private" } },
  ]);
  if (!result.ok || result.files.auth === undefined)
    return {
      files,
      assumption: {
        part: "signedIn",
        question,
        chosen: `${shared}: it could not be made private (${result.ok ? "no rules file" : result.message}).`,
        options: [own],
      },
    };
  return {
    files: { ...files, "smithable.auth.yml": result.files.auth },
    assumption: {
      part: "signedIn",
      question,
      chosen: "Each person sees only their own, and what their role lets them see.",
      options: [shared],
    },
  };
}

/**
 * Answered "it depends on the role" (T3269): each person's records their own, and a role reads
 * everyone's only where its grants already say so. No read is added here: private by mistake is
 * one grant, shared by mistake shows one person's records to others (as keptOwn). A role that may
 * change everyone's records of a model but not read them is named, for the person to grant.
 */
function perRole(
  files: Record<string, string>,
  spec: string,
  authText: string,
  auth: AuthIR,
  modelsOf: { name: string }[],
  question: string,
): { files: Record<string, string>; assumption?: Assumption; refused?: string } {
  // Who reads everyone's records by a grant the draft gave: said, so a grant the description
  // did not mean is seen before the app is used (admin aside: it always does).
  const readers = auth.roles.flatMap((role) => {
    if (role.name === "admin") return [];
    const read = role.grants === "all" ? "all" : role.grants.read;
    if (!read || (read !== "all" && !read.length)) return [];
    return [`${role.name} sees everyone's ${read === "all" ? "entries" : called(files, read)}`];
  });
  // What visitors read without signing in: said as well, since it is no role's grant.
  if (auth.public.read.length)
    readers.push(`visitors see all ${called(files, auth.public.read)} without signing in`);
  const models = modelsOf.map((m) => m.name);
  const blind = auth.roles.flatMap((role) => {
    if (role.grants === "all" || role.grants.read === "all" || !role.grants.write) return [];
    const read = role.grants.read ?? [];
    const write = role.grants.write;
    // A model the role reads, or visitors read (everyone does), has no read missing.
    const unread = (write === "all" ? models : write).filter(
      (m) => !read.includes(m) && !auth.public.read.includes(m),
    );
    if (!unread.length) return [];
    // Every record, said as such only when no model of the app is read some other way.
    const missing = write === "all" && unread.length === models.length ? "all" : unread;
    return [
      missing === "all"
        ? `${role.name} may change everything but sees only their own`
        : `${role.name} may change all ${called(files, missing)} but sees only their own`,
    ];
  });
  const closed =
    auth.defaultAccess === "private"
      ? undefined
      : applyOperations({ spec, auth: authText }, [
          { op: "setDefaultAccess", args: { access: "private" } },
        ]);
  // Not made private: the build stops. The person chose each their own; a shared app on a note
  // would show one person's records to the others.
  if (closed && (!closed.ok || closed.files.auth === undefined))
    return {
      files,
      refused: `Each person's records could not be made their own (${closed.ok ? "no rules file" : closed.message}), so nothing was built. Run it again, or answer "${SHARED_ANSWER}" if that is what you want.`,
    };
  return {
    files:
      closed?.files.auth !== undefined
        ? { ...files, "smithable.auth.yml": closed.files.auth }
        : files,
    assumption: {
      part: "signedIn",
      question,
      chosen: `Per role, as you answered: each person sees only their own, and what their role lets them see${readers.length ? `; ${readers.join("; ")}` : ""}${blind.length ? `; ${blind.join("; ")}: let them see these too where they should (Who can, under No code)` : ""}.`,
      // The answer already given is no other answer to pick: picked again, it would hide the list.
      options: [SHARED_ANSWER, OWN_ANSWER],
      // Who reads everyone's records is seen first and stays (T3269).
      ...(readers.length ? { pinned: true as const } : {}),
    },
  };
}

/**
 * A first build keeps its records private (T767, T4951), after the draft, whatever made it: where
 * the result lets anyone read a kind of record and the person did not choose that (visitorsMayLook,
 * our own question's yes), it is closed by setPublic in the same build, the pages that list those
 * records too, and said as an assumption with where to open it. However public the description
 * sounds, and whatever the draft made of it: that is a guess, and this is not guessed. `given` is
 * the description with its answers; undefined is neither, a starter taken as it is.
 */
export function keptPrivate(
  files: Record<string, string>,
  given: string | undefined,
): { files: Record<string, string>; assumption?: Assumption } {
  if (given === undefined) return { files };
  const spec = files["smithable.yml"];
  const authText = files["smithable.auth.yml"];
  if (!spec || !authText) return { files };
  const ir = validateSpec({ path: "smithable.yml", text: spec }).ir;
  const auth = ir && validateAuth({ path: "smithable.auth.yml", text: authText }, ir).auth;
  if (!ir || !auth) return { files };
  // The yes shows what the app is about, never what visitors themselves send in.
  const sent = visitorsMayLook(given) ? sentIn(ir, auth.public.create) : undefined;
  const read = auth.public.read.filter((m) => !sent || sent.has(m));
  const left = auth.public.read.filter((m) => !read.includes(m));
  // Opened where the description does not sound public: said, with what opens, before the build.
  const reading = visitorsReading(given);
  const opened =
    left.length && reading !== "read"
      ? `Anyone may see the ${called(files, left)}, as you answered${reading ? ", though your description reads as private" : ""}. To close them: Who can, under No code.`
      : undefined;
  if (!read.length)
    return {
      files,
      ...(opened
        ? {
            assumption: {
              part: "visitors",
              question: `Who may see the ${called(files, left)} without signing in?`,
              chosen: opened,
              options: ["Keep them private"],
            },
          }
        : {}),
    };
  const kinds = called(files, read);
  // An option is sent back as the next instruction: it keeps the models' own names.
  const models = read.join(", ");
  const { pages, steps, untouched } = closedParts(
    ir,
    auth.public.pages,
    read,
    files["smithable.ux.yml"],
  );
  const project = {
    spec,
    auth: authText,
    ...(files["smithable.content.yml"] ? { content: files["smithable.content.yml"] } : {}),
    ...(files["smithable.ux.yml"] ? { ux: files["smithable.ux.yml"] } : {}),
  };
  // Should a step be refused, the pages it was for close whole rather than stay public.
  let result = applyOperations(project, [
    ...steps,
    { op: "setPublic", args: { pages, read: left } },
  ]);
  if (!result.ok && steps.length)
    result = applyOperations(project, [
      { op: "setPublic", args: { pages: untouched, read: left } },
    ]);
  // Then everything closed; and should even that be refused, said, never kept quietly.
  if (!result.ok)
    result = applyOperations(project, [{ op: "setPublic", args: { pages: [], read: [] } }]);
  if (!result.ok)
    return {
      files,
      assumption: {
        part: "visitors",
        question: `Who may see the ${kinds} without signing in?`,
        chosen: `Anyone can see the ${kinds} without signing in: they could not be closed (${result.message}).`,
        options: ["Keep them private"],
      },
    };
  return {
    files: {
      ...files,
      "smithable.yml": result.files.spec,
      ...(result.files.auth !== undefined ? { "smithable.auth.yml": result.files.auth } : {}),
      ...(result.files.content !== undefined
        ? { "smithable.content.yml": result.files.content }
        : {}),
      ...(result.files.ux !== undefined ? { "smithable.ux.yml": result.files.ux } : {}),
    },
    assumption: {
      part: "visitors",
      question: `Who may see the ${kinds} without signing in?`,
      chosen: `Nobody: kept private until you choose to show them. To open them: Who can, under No code.${opened ? ` ${opened}` : ""}`,
      options: [`Visitors may read the ${models} records`],
    },
  };
}

/**
 * After the draft's access choices and visitor form are settled, the header can lead to
 * an enquiry or a list of the same records, then to a way to contact the business. A site
 * frame alone doesn't give visitors access. Never open a page to keep a button.
 */
export function publicHeaderButton(files: Record<string, string>): {
  files: Record<string, string>;
  dropped?: string;
  refused?: string;
} {
  const spec = files["smithable.yml"] ?? "";
  const ir = validateSpec({ path: "smithable.yml", text: spec }).ir;
  if (!ir?.siteButton) return { files };
  const rules = files["smithable.auth.yml"] ?? "";
  const auth = validateAuth({ path: "smithable.auth.yml", text: rules }, ir).auth;
  if (!auth || auth.signIn === "none") return { files };
  const ux = files["smithable.ux.yml"];
  const layout = ux ? validateUx({ path: "smithable.ux.yml", text: ux }, ir).ux : undefined;
  const { page } = siteTarget(ir.siteButton);
  const target = ir.pages.find((p) => p.id === page);
  if (!target || auth.public.pages.includes(target.id)) return { files };

  const text = files["smithable.content.yml"];
  const content = validateContent({ path: "smithable.content.yml", text: text ?? "" }, ir).content;
  const shown = content && withBusiness(content, ir).content;
  const models = pageModels(target);
  const pages = ir.pages.filter(
    (p) =>
      auth.public.pages.includes(p.id) && siteButton({ ...ir, siteButton: p.id }, auth, layout),
  );
  const contacts = pages.flatMap((p) =>
    partSections(p).flatMap((s) => {
      if (s.kind !== "contact") return [];
      const details = shown?.pages[p.id]?.sections?.[s.name];
      const form = s.form && auth.public.create.includes(s.form) ? s.form : undefined;
      return form || details?.phone || details?.email || details?.address
        ? [{ page: p.id, section: s.name, form }]
        : [];
    }),
  );
  const list = pages.find(
    (p) =>
      ["crud", "articles", "calendar"].includes(p.pattern.kind) &&
      pageModels(p).some((m) => models.includes(m) && auth.public.read.includes(m)),
  );
  const same = contacts.find((c) => c.form && models.includes(c.form));
  const contact = same ?? (list ? undefined : (contacts.find((c) => c.form) ?? contacts[0]));
  const to = contact
    ? { page: contact.page, section: contact.section }
    : { page: list?.id ?? "none" };
  // The old words may promise a booking where the visitor can now only enquire.
  const label = contact ? LANGUAGE_DATA[content?.language ?? "en"].contactUs : "";
  const result = applyOperations({ spec, auth: rules, content: text, ux }, [
    { op: "setSiteButton", args: to },
    ...(label || content?.menus.button?.label
      ? [{ op: "setTexts", args: { texts: { "menus.button.label": label } } }]
      : []),
  ]);
  if (!result.ok)
    return { files, refused: `Could not change the header button: ${result.message}` };
  return {
    files: {
      ...files,
      "smithable.yml": result.files.spec,
      ...(result.files.content !== undefined
        ? { "smithable.content.yml": result.files.content }
        : {}),
    },
    ...(to.page === "none"
      ? {
          dropped:
            "The header button led to a page visitors cannot open and there was no public alternative.",
        }
      : {}),
  };
}

/** A first build's files with no button of a public page to a page visitors cannot open (openButtons). */
export const withOpenButtons = (files: Record<string, string>) => fixed(openButtons, files);

/** A first build's files with words on its buttons that say what they open (nameButtons). */
export const withNamedButtons = (files: Record<string, string>) => fixed(nameButtons, files);

function fixed(fix: typeof openButtons, files: Record<string, string>): Record<string, string> {
  const project = {
    spec: files["smithable.yml"] ?? "",
    auth: files["smithable.auth.yml"],
    content: files["smithable.content.yml"],
    ux: files["smithable.ux.yml"],
  };
  const led = fix(project, []);
  if (led === project) return files;
  return {
    ...files,
    "smithable.yml": led.spec,
    ...(led.auth !== undefined ? { "smithable.auth.yml": led.auth } : {}),
    ...(led.content !== undefined ? { "smithable.content.yml": led.content } : {}),
    ...(led.ux !== undefined ? { "smithable.ux.yml": led.ux } : {}),
  };
}

/**
 * The kinds of record a visitor's own sending makes, by the spec's shape: those they may add, and
 * the parts of those (an order's lines), which list with them or cannot be without one.
 */
function sentIn(ir: SpecIR, create: readonly string[]): Set<string> {
  const sent = new Set(create);
  for (const name of sent)
    for (const model of ir.models)
      for (const { type, required } of model.fields) {
        if (type.kind !== "relation") continue;
        if (type.many && model.name === name) sent.add(type.model);
        if (!type.many && required && type.model === name) sent.add(model.name);
      }
  return sent;
}

/**
 * What closing kinds of record takes from the public pages (T791), by the spec's shape: a page
 * whose own list is of a closed kind closes; on the others, the sections that show a closed kind
 * go, a hero's facts lose it, and a stage hero that would show it takes its own layout. A page
 * with nothing left but those sections closes too.
 */
function closedParts(
  ir: SpecIR,
  open: readonly string[],
  closed: readonly string[],
  uxText?: string,
): {
  pages: string[];
  steps: { op: string; args: Record<string, string> }[];
  /** The public pages that need no step: all that stays public if a step is refused. */
  untouched: string[];
} {
  const looks = uxText ? validateUx({ path: "smithable.ux.yml", text: uxText }, ir).ux : undefined;
  const pages: string[] = [];
  const steps: { op: string; args: Record<string, string> }[] = [];
  const untouched: string[] = [];
  for (const id of open) {
    const page = ir.pages.find((p) => p.id === id);
    if (!page) continue;
    const parts = partSections(page);
    // The page's own records (its kind's, read without its parts): a list, a menu, an order form's.
    const own = { ...page, sections: (page.sections ?? []).filter((s) => !parts.includes(s)) };
    if (
      ("model" in page.pattern && closed.includes(String(page.pattern.model))) ||
      patternInfo(own)
        .reads()
        .some((m) => closed.includes(m))
    )
      continue;
    const shows = parts.filter((s) => s.model && closed.includes(s.model));
    if (parts.length && shows.length === parts.length) continue;
    pages.push(id);
    const before = steps.length;
    for (const s of shows) steps.push({ op: "removeSection", args: { page: id, section: s.name } });
    for (const [section, look] of Object.entries(looks?.pages[id]?.looks ?? {})) {
      if (shows.some((s) => s.name === section)) continue;
      const facts = look.facts?.filter((m) => !closed.includes(m));
      if (facts && facts.length !== look.facts?.length)
        steps.push({
          op: "setSectionLook",
          args: {
            page: id,
            section,
            key: "facts",
            value: facts.length ? facts.join(" ") : "default",
          },
        });
      const stage = look.layout === "stage" ? stagePage(ir, look.stage) : undefined;
      if (stage && closed.includes(pageModel(stage) ?? "")) {
        if (look.stage !== undefined)
          steps.push({
            op: "setSectionLook",
            args: { page: id, section, key: "stage", value: "default" },
          });
        steps.push({
          op: "setSectionLook",
          args: { page: id, section, key: "layout", value: "default" },
        });
      }
    }
    if (steps.length === before) untouched.push(id);
  }
  return { pages, steps, untouched };
}

/**
 * A first build that comes out with no sign-in (T769): what anyone can use and that nothing else
 * works, for its owner too, until it has sign-in, said as an assumption the person sees, whatever
 * the description says of visitors (an open site without sign-in locks its owner out too).
 */
export function noSignInAssumption(
  files: Record<string, string>,
  description: string,
): Assumption | undefined {
  const spec = files["smithable.yml"];
  const authText = files["smithable.auth.yml"];
  if (!spec || !authText) return undefined;
  const ir = validateSpec({ path: "smithable.yml", text: spec }).ir;
  const auth = ir && validateAuth({ path: "smithable.auth.yml", text: authText }, ir).auth;
  const closed = ir && auth ? noSignIn(ir, auth) : undefined;
  return closed
    ? {
        part: "signedIn",
        question: "Who signs in?",
        chosen: closed,
        options: ["People sign in with a code sent to their email"],
      }
    : undefined;
}

/**
 * A mail notice the description asks for and the draft has not set up, said first (T4773): found by
 * the description's words, or because the draft tried one that could not be made (`dropped`, T4806).
 */
export function noNoticeAssumption(
  files: Record<string, string>,
  description: string,
  dropped: string[] = [],
): Assumption | undefined {
  const ir = validateSpec({ path: "smithable.yml", text: files["smithable.yml"] ?? "" }).ir;
  const missing = ir && noticeMissing(description, ir);
  if (!missing && !dropped.some((left) => left.startsWith("addOutgoing "))) return undefined;
  const what = missing?.mail ? "mail" : "notice";
  // Where the words say who and when, one press sets it up (T7307), and nobody has to say it again.
  const label = ownerMailOffer(
    {
      spec: files["smithable.yml"] ?? "",
      auth: files["smithable.auth.yml"],
      content: files["smithable.content.yml"],
    },
    description,
  );
  return {
    part: "app",
    question: `Your description asks for a ${what}. Is it set up?`,
    chosen: `No, that ${what} is not set up yet. ${
      label
        ? `One press sets it up: the app's administrators get a mail for each new ${label.toLowerCase()}.`
        : "You can ask me for it after this: say who gets it and when."
    }`,
    options: label ? [mailFor(label)] : [],
    pinned: true,
  };
}

/**
 * The starter for a description, weighing who it is for (T767). A starter that lets anyone read its
 * records is never suggested unsaid: its note says so, and how to keep them private. When the
 * no-model reader does not read visitors who look at the app, it is also ranked below every starter
 * that keeps them private and shares at least as many of the description's words, unless the
 * reader settled the kind of app as that starter's (then it is the fit, said with its note).
 */
export function starterFor(description: string, picked: string): { name: string; note?: string } {
  if (!publicRecords(picked).length) return { name: picked };
  const reading = readDescription(description);
  if (reading.visitors === "read" || (reading.read && reading.kind === picked))
    return { name: picked, ...noteOf(picked, description) };
  const closed = Object.fromEntries(
    Object.entries(OFFERED_STARTERS).filter(([name]) => !publicRecords(name).length),
  ) as Record<string, Record<string, string>>;
  const words = ownWords(description);
  const other = closestStarter(words, closed);
  const score = (name: string) =>
    starterScore(words, (STARTERS[name] ?? {}) as Record<string, string>);
  return score(other) > 0 && score(other) >= score(picked)
    ? { name: other }
    : { name: picked, ...noteOf(picked, description) };
}
const noteOf = (name: string, description: string) => {
  const note = publicNote(name, description);
  return note ? { note } : {};
};

/** Whether a list is shown as cards: it offers no Export CSV (T3605). */
const asCards = (files: Record<string, string | undefined>, ir: SpecIR, page: string): boolean => {
  const text = files["smithable.ux.yml"];
  return (
    text !== undefined &&
    validateUx({ path: "smithable.ux.yml", text }, ir).ux?.pages[page]?.view === "cards"
  );
};

/**
 * What visitors may save as a file from an app's public lists, said to its owner where a starter
 * came unchanged (T3559), and how to take the button away. It is read from the finished files: a
 * list that was closed to visitors, is shown as cards, or offers no Export CSV, is not named.
 */
export function publicExports(
  files: Record<string, string | undefined>,
): { said: string; undo: string } | undefined {
  const spec = files["smithable.yml"];
  const authText = files["smithable.auth.yml"];
  const ir = spec ? validateSpec({ path: "smithable.yml", text: spec }).ir : undefined;
  if (!ir || !authText) return undefined;
  const open = validateAuth({ path: "smithable.auth.yml", text: authText }, ir).auth?.public;
  const lists = ir.pages.filter(
    (p) =>
      p.pattern.kind === "crud" &&
      p.export !== false &&
      !asCards(files, ir, p.id) &&
      open?.pages.includes(p.id) &&
      open.read.includes(p.pattern.model),
  );
  if (!lists.length) return undefined;
  const text = files["smithable.content.yml"];
  const texts = text
    ? validateContent({ path: "smithable.content.yml", text }, ir).content
    : undefined;
  const names = lists.map((p) => texts?.pages[p.id]?.title ?? humanize(p.id));
  return {
    said:
      names.length === 1
        ? `Visitors can save the list "${names[0]}" as a spreadsheet (Export CSV), with the records they may read there.`
        : `Visitors can save these lists as spreadsheets (Export CSV), with the records they may read there: ${names.join(", ")}.`,
    undo: `To take the button away for everyone: ${lists.map((p) => `smithable op setExport ${p.id} off`).join("; ")}`,
  };
}

/** Give a role left without pages the lists for its readable records.
 * Publishing a list need not offer its download. A submitter's
 * ownership also need not give them the team's actions on a request. */
export function draftOffers(files: Record<string, string>): {
  files: Record<string, string>;
  assumptions: Assumption[];
  refused?: string;
} {
  const spec = files["smithable.yml"];
  const authText = files["smithable.auth.yml"];
  const assumptions: Assumption[] = [];
  if (!spec || !authText) return { files, assumptions };
  const ir = validateSpec({ path: "smithable.yml", text: spec }).ir;
  if (!ir) return { files, assumptions };
  const auth = validateAuth({ path: "smithable.auth.yml", text: authText }, ir).auth;
  if (!auth || auth.signIn === "none") return { files, assumptions };
  const steps: Parameters<typeof applyOperations>[1] = [];
  // After the first build settles record access, give a role left without pages the lists
  // for its grants. A grant to add or change records alone doesn't let it read others' records.
  for (const { name, grants } of rolesWithoutPages(ir, auth)) {
    if (grants === "all") continue;
    const readable = ir.models.filter(
      (model) =>
        modelAccess(model, auth).read.roles.includes(name) &&
        (["read", "create", "write", "delete"] as const).some(
          (key) => grants[key] === "all" || grants[key]?.includes(model.name),
        ),
    );
    const pages = ir.pages.flatMap(({ id, pattern }) =>
      pattern.kind === "crud" &&
      !auth.public.pages.includes(id) &&
      // "all" and "none" have their own meaning in the grant operation.
      id !== "all" &&
      id !== "none" &&
      readable.some((m) => m.name === pattern.model)
        ? [id]
        : [],
    );
    if (!pages.length) {
      // Nothing is opened by guessing: asked (T7180).
      assumptions.push({
        part: "roles",
        question: `Which pages can ${name} open?`,
        chosen: `None yet, so ${name} sees nothing after signing in. Choose them in Who can, under No code.`,
        options: [],
      });
      continue;
    }
    steps.push({ op: "grant", args: { role: name, what: "pages", names: pages } });
    assumptions.push({
      part: "roles",
      question: `Which pages can ${name} open?`,
      chosen: `${name} can open ${pages.join(", ")} because they can already read those records.`,
      options: ["Choose other pages"],
    });
  }
  const lists = ir.pages.filter(
    (p) =>
      p.pattern.kind === "crud" &&
      p.export !== false &&
      !asCards(files, ir, p.id) &&
      auth.public.pages.includes(p.id),
  );
  if (lists.length) {
    for (const page of lists)
      steps.push({ op: "setExport", args: { page: page.id, offered: "off" } });
    assumptions.push({
      part: "visitors",
      question: "Should public lists offer Export CSV?",
      chosen: `Export CSV is off for everyone on ${lists.map((p) => p.id).join(", ")}.`,
      options: ["Offer Export CSV"],
    });
  }
  const role = auth.roles.find((r) => r.name === auth.defaultRole);
  const grants = role?.grants;
  // actions: none covers every action. Use it only for a single workflow, with
  // a separate team role and no explicit action or write grants to override.
  if (
    auth.defaultAccess === "private" &&
    role &&
    !role.actionsNone &&
    grants &&
    grants !== "all" &&
    !grants.actions &&
    !grants.write
  ) {
    const request = ir.models.find(
      (m) =>
        (grants.create === "all" || grants.create?.includes(m.name)) &&
        ir.actions.every((a) => !a.custom && a.on === m.name) &&
        ir.actions.some(
          (a) => !a.custom && a.set.some((v) => "me" in v && v.field !== m.ownedBy),
        ) &&
        auth.roles.some(
          (r) =>
            r.name !== "admin" &&
            r.name !== role.name &&
            (r.grants === "all" || r.grants.write === "all" || r.grants.write?.includes(m.name)),
        ),
    );
    if (request) {
      steps.push({ op: "grant", args: { role: role.name, what: "actions", names: ["none"] } });
      assumptions.push({
        part: "signedIn",
        question: `May ${role.name} run actions on their own ${request.name} records?`,
        chosen: `${role.name} can submit records but cannot run actions on them.`,
        options: ["Allow actions on their own records"],
      });
    }
  }
  if (!steps.length) return { files, assumptions };
  const result = applyOperations(
    {
      spec,
      auth: authText,
      content: files["smithable.content.yml"],
      ux: files["smithable.ux.yml"],
    },
    steps,
  );
  if (!result.ok) return { files, assumptions: [], refused: result.message };
  return {
    files: {
      ...files,
      "smithable.yml": result.files.spec,
      "smithable.auth.yml": result.files.auth ?? authText,
    },
    assumptions,
  };
}
