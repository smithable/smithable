import { PROVIDERS } from "../auth.js";
import { conditionArgs, conditionText } from "../condition.js";
import type { YamlValue } from "../edit.js";
import { humanize, listed, plural } from "../naming.js";
import { type AnyOperation, type Operation, OperationError, refTo } from "../operation.js";
import { noAuthFile, noSuch, plainMissing } from "../plain.js";
import { didYouMean } from "../suggest.js";

const setSignUp: Operation<{ who: "anyone" | "invited" }> = {
  name: "setSignUp",
  sets: ["smithable.auth.yml:signIn.selfSignUp"],
  summary:
    "Choose who may sign in: anyone with an account at the sign-in provider (within allowedDomains, when set), or only invited people and the admins (needs a users page).",
  schema: {
    type: "object",
    required: ["who"],
    additionalProperties: false,
    properties: {
      who: {
        type: "string",
        enum: ["anyone", "invited"],
        description: "anyone: open sign-up; invited: only invited addresses and the admins.",
      },
    },
  },
  positional: ["who"],
  describe: ({ who }) =>
    who === "invited" ? "Only invited people may sign in" : "Anyone may sign up",
  destructive: () => false,
  apply({ auth }, { who }) {
    if (!auth) throw noAuthFile();
    if (auth.get(["signIn"]) === "none")
      throw new OperationError("This app has no sign-in, so nobody signs up.");
    const path = ["signIn", "selfSignUp"];
    auth.put(path, who === "anyone" ? undefined : false, { prune: 1 });
    return [];
  },
};

const setNameChange: Operation<{ who: "people" | "admins" }> = {
  name: "setNameChange",
  sets: ["smithable.auth.yml:signIn.changeOwnName"],
  summary:
    "Choose who may change a person's name in the app: people their own, or only administrators (needs a users page). Administrators may always correct anyone's.",
  schema: {
    type: "object",
    required: ["who"],
    additionalProperties: false,
    properties: {
      who: {
        type: "string",
        enum: ["people", "admins"],
        description: "people: each their own name; admins: only administrators change names.",
      },
    },
  },
  positional: ["who"],
  describe: ({ who }) =>
    who === "admins"
      ? "Only administrators may change people's names"
      : "People may change their own name",
  destructive: () => false,
  apply({ auth }, { who }) {
    if (!auth) throw noAuthFile();
    if (auth.get(["signIn"]) === "none")
      throw new OperationError("This app has no sign-in, so nobody has a name to change.");
    auth.put(["signIn", "changeOwnName"], who === "people" ? undefined : false, { prune: 1 });
    return [];
  },
};

const setProviders: Operation<{ providers: string[] }> = {
  name: "setProviders",
  sets: ["smithable.auth.yml:signIn.providers", "smithable.auth.yml:signIn.providers.*"],
  summary:
    "Choose how people sign in, in button order: email (a code by mail, needs only the app's mail settings), google or facebook (each needs its keys in the environment, see the README).",
  schema: {
    type: "object",
    required: ["providers"],
    additionalProperties: false,
    properties: {
      providers: {
        type: "array",
        items: { type: "string", enum: [...PROVIDERS] },
        description: "The sign-in methods in button order, e.g. [email, google].",
      },
    },
  },
  positional: ["...providers"],
  describe: ({ providers }) =>
    `Sign in with ${[...new Set(providers)].map((p) => (p === "email" ? "a code by email" : humanize(p))).join(" or ")}`,
  destructive: () => false,
  apply({ auth }, { providers }) {
    if (!auth) throw noAuthFile();
    if (auth.get(["signIn"]) === "none")
      throw new OperationError("This app has no sign-in, so it has no sign-in methods.");
    // The schema allows only the known methods; a repeated one counts once.
    const list = [...new Set(providers)];
    if (list.length === 0)
      throw new OperationError("An app with sign-in needs at least one way to sign in.");
    auth.put(["signIn", "providers"], list);
    return [];
  },
};

/** The domains as written to the file: lower case, each once; "none" stands for none. */
const domainList = (domains: string[]) => [
  ...new Set(domains.map((d) => d.trim().toLowerCase()).filter((d) => d && d !== "none")),
];

const setDomains: Operation<{ domains: string[] }> = {
  name: "setDomains",
  sets: ["smithable.auth.yml:signIn.allowedDomains", "smithable.auth.yml:signIn.allowedDomains.*"],
  summary:
    "Let only addresses on these email domains sign up (allowedDomains, e.g. acme.com); none (or no domains) lifts it. The admins may always sign in.",
  schema: {
    type: "object",
    required: ["domains"],
    additionalProperties: false,
    properties: {
      domains: {
        type: "array",
        items: { type: "string" },
        description: 'The domains, e.g. [acme.com]; [] or ["none"] lets any address sign up.',
      },
    },
  },
  positional: ["...domains"],
  describe: ({ domains }) => {
    const list = domainList(domains);
    return list.length
      ? `Only ${list.join(" or ")} addresses may sign in`
      : "Any email domain may sign in";
  },
  destructive: () => false,
  apply({ auth }, { domains }) {
    if (!auth) throw noAuthFile();
    if (auth.get(["signIn"]) === "none")
      throw new OperationError("This app has no sign-in, so it has no email domains.");
    const list = domainList(domains);
    for (const domain of list)
      if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(domain))
        throw new OperationError(
          domain.includes("@")
            ? `"${domain}" is an email address: give its domain, like "${domain.split("@").at(-1)}".`
            : `"${domain}" is not a domain like "acme.com".`,
        );
    const path = ["signIn", "allowedDomains"];
    auth.put(path, list.length ? list : undefined, { prune: 1 });
    return [];
  },
};

const setDefaultAccess: Operation<{ access: "shared" | "private" }> = {
  name: "setDefaultAccess",
  sets: ["smithable.auth.yml:defaultAccess"],
  summary:
    "Choose the record rule: shared (everyone who signs in sees every record) or private (each person sees only their own); everyone changes and deletes their own, and the roles' grants say the rest.",
  schema: {
    type: "object",
    required: ["access"],
    additionalProperties: false,
    properties: {
      access: {
        type: "string",
        enum: ["shared", "private"],
        description: "shared: everyone signed in sees everything; private: only their own records.",
      },
    },
  },
  positional: ["access"],
  describe: ({ access }) =>
    access === "shared"
      ? "Everyone signed in sees and changes every record"
      : "Everyone sees and changes only their own records",
  destructive: () => false,
  apply({ auth }, { access }) {
    if (!auth) throw noAuthFile();
    if (auth.get(["signIn"]) === "none")
      throw new OperationError("This app has no sign-in, so there is nobody to share with.");
    auth.put(["defaultAccess"], access);
    return [];
  },
};

const setAdmins: Operation<{ admins: string[] }> = {
  name: "setAdmins",
  sets: ["smithable.auth.yml:admins", "smithable.auth.yml:admins.*"],
  summary:
    "Say who the administrators are, by email address: they become admins when they sign in, also an address added later, and may always sign in.",
  schema: {
    type: "object",
    required: ["admins"],
    additionalProperties: false,
    properties: {
      admins: {
        type: "array",
        items: { type: "string" },
        description: "The administrators' email addresses, e.g. [you@your-domain].",
      },
    },
  },
  positional: ["...admins"],
  describe: ({ admins }) =>
    admins.length === 1
      ? `Make ${admins[0]} the administrator`
      : `Make ${admins.join(", ")} the administrators`,
  destructive: () => false,
  apply({ auth }, { admins }) {
    if (!auth) throw noAuthFile();
    if (auth.get(["signIn"]) === "none")
      throw new OperationError("This app has no sign-in, so it has no administrators.");
    const list = [...new Set(admins.map((a) => a.trim().toLowerCase()))];
    const wrong = list.find((a) => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(a));
    if (wrong !== undefined) throw new OperationError(`"${wrong}" is not an email address.`);
    if (list.length === 0)
      throw new OperationError("An app with sign-in needs at least one administrator.");
    auth.put(["admins"], list);
    return [];
  },
};

const ROLE_NAME = /^[a-z][A-Za-z0-9]*$/;

const setRoles: Operation<{ roles: Record<string, string>; defaultRole?: string }> = {
  name: "setRoles",
  sets: ["smithable.auth.yml:roles.*.description", "smithable.auth.yml:defaultRole"],
  summary:
    'Set the app\'s roles with a description each ("admin" always exists and does everything), and which one new users get. A role keeps what it was granted; a new one starts with the record rule only, so grant it its pages.',
  schema: {
    type: "object",
    required: ["roles"],
    additionalProperties: false,
    properties: {
      roles: {
        type: "object",
        minProperties: 1,
        additionalProperties: { type: "string" },
        description:
          'Role name (camelCase) to description, e.g. { "sales": "Works with customers." }.',
      },
      defaultRole: { type: "string", description: "The role new users get; needed with several." },
    },
  },
  positional: ["...roles"],
  describe: ({ roles, defaultRole }) =>
    `Set roles ${Object.keys(roles).join(", ")}${defaultRole ? ` (new users: ${defaultRole})` : ""}`,
  destructive: () => false,
  apply({ auth }, { roles, defaultRole }) {
    if (!auth) throw noAuthFile();
    const names = Object.keys(roles);
    for (const name of names)
      if (!ROLE_NAME.test(name) || name === "owner")
        throw new OperationError(
          `"${name}" is not a role name: lowercase letters and digits, not "owner".`,
        );
    const before = auth.has(["roles"]) ? (auth.get(["roles"]) as Record<string, YamlValue>) : {};
    const value: YamlValue = Object.fromEntries(
      ["admin", ...names]
        .filter((r, i, all) => all.indexOf(r) === i)
        .map((name): [string, YamlValue] => {
          const was = before[name];
          const grants =
            was && typeof was === "object" && !Array.isArray(was)
              ? Object.fromEntries(Object.entries(was).filter(([k]) => k !== "description"))
              : {};
          const description: Record<string, YamlValue> = roles[name]
            ? { description: roles[name] as string }
            : was && typeof was === "object" && !Array.isArray(was) && "description" in was
              ? { description: (was as { description: YamlValue }).description }
              : {};
          if (name === "admin")
            return [name, Object.keys(description).length ? description : "all"];
          return [name, was === "all" ? "all" : { ...description, ...grants }];
        }),
    );
    auth.put(["roles"], value);
    const others = ["admin", ...names].filter((r, i, all) => r !== "admin" && all.indexOf(r) === i);
    // "admin" is never what new users get: that would make everyone an administrator. Asked for,
    // it means "no other role named": the only other role, or member when there is none.
    const wanted = defaultRole === "admin" ? undefined : defaultRole;
    if (defaultRole === "admin" && others.length > 1)
      throw new OperationError(
        `New users cannot all be administrators: say which of ${others.join(", ")} they get.`,
      );
    const chosen = wanted ?? (others.length === 1 ? others[0] : undefined);
    if (chosen !== undefined) {
      if (!names.includes(chosen))
        throw new OperationError(`There is no role named "${chosen}".`, {
          hint: didYouMean(chosen, names),
          plain: plainMissing("role", chosen, names),
        });
      auth.put(["defaultRole"], chosen);
    } else if (auth.has(["defaultRole"])) auth.removeAndPrune(["defaultRole"], 0);
    return [];
  },
};

const setPublic: Operation<{ pages?: string[]; read?: string[]; create?: string[] }> = {
  name: "setPublic",
  sets: [
    "smithable.auth.yml:public.pages",
    "smithable.auth.yml:public.read",
    "smithable.auth.yml:public.create",
  ],
  summary:
    "Set what anyone on the internet may use without signing in: pages to open, models to read, models to create (a contact form). Each list replaces the old one; an empty list closes it, and the confirmation says what visitors lose.",
  schema: {
    type: "object",
    additionalProperties: false,
    properties: {
      pages: refTo(
        { ref: "page", label: "Pages" },
        { description: "Pages anyone may open." },
        true,
      ),
      read: refTo(
        { ref: "model", label: "Read" },
        { description: "Models anyone may read." },
        true,
      ),
      create: refTo(
        { ref: "model", label: "Create" },
        { description: "Models anyone may add a record of, e.g. a contact form's." },
        true,
      ),
    },
  },
  positional: [],
  describe: (args) =>
    `Set what is public: ${Object.entries(args)
      .map(([k, v]) => `${k} ${(v as string[]).join(", ") || "nothing"}`)
      .join("; ")}`,
  destructive: () => false,
  apply({ auth }, args) {
    if (!auth) throw noAuthFile();
    if (Object.keys(args).length === 0)
      throw new OperationError("Say what to set: pages, read or create.");
    // What was open and no longer is, said in the confirmation: closing something is rarely what
    // a request for something else meant (a model asked that "only our team posts incidents"
    // once took the public listing away too).
    const closed: string[] = [];
    const kinds = (models: string[]) =>
      listed(models.map((m) => humanize(plural(m)).toLowerCase()));
    for (const key of ["pages", "read", "create"] as const) {
      const given = args[key];
      if (given === undefined) continue;
      const path = ["public", key];
      // Models that stay readable keep the records they are limited to.
      const before = auth.has(path) ? (auth.get(path) as unknown[]) : [];
      const gone = before
        .map((item) =>
          typeof item === "string" ? item : (Object.keys((item ?? {}) as object)[0] ?? ""),
        )
        .filter((name) => name && !given.includes(name));
      if (gone.length)
        closed.push(
          key === "pages"
            ? `open the ${listed(gone)} ${gone.length > 1 ? "pages" : "page"}`
            : `${key === "read" ? "read" : "add"} ${kinds(gone)}`,
        );
      const list = given.map(
        (name) =>
          before.find((item) => item && typeof item === "object" && name in (item as object)) ??
          name,
      ) as YamlValue[];
      auth.put(path, list.length ? list : undefined, { prune: 0 });
    }
    return closed.length ? [{ note: `visitors can no longer ${closed.join(" or ")}` }] : [];
  },
};

const setPublicWhere: Operation<{
  model: string;
  where?: Record<string, string | boolean | string[]>;
}> = {
  name: "setPublicWhere",
  summary:
    "Limit which records of a model anyone on the internet may read, e.g. published posts only; with no condition, every record.",
  sets: ["smithable.auth.yml:public.read.*.*", "smithable.auth.yml:public.read.*.*.where"],
  schema: {
    type: "object",
    required: ["model"],
    additionalProperties: false,
    properties: {
      model: refTo({ ref: "model", label: "Kind of record" }),
      where: {
        type: "object",
        description:
          'Field values a record must have to be read by visitors, e.g. { "status": "published" }, or one of several, { "status": "investigating | identified" }; none means every record.',
      },
    },
  },
  positional: ["model", "...where"],
  describe: ({ model, where }) =>
    Object.keys(where ?? {}).length
      ? `Let visitors read only ${model} records where ${conditionText(conditionArgs(where ?? {}))}`
      : `Let visitors read every ${model} record`,
  destructive: () => false,
  apply({ auth }, { model, where }, ir) {
    if (!auth) throw noAuthFile();
    if (!ir.models.some((m) => m.name === model)) throw noSuch("model", model, ir);
    const path = ["public", "read"];
    const items = auth.has(path) ? (auth.get(path) as unknown[]) : [];
    const index = items.findIndex(
      (item) => item === model || (item && typeof item === "object" && model in (item as object)),
    );
    if (index < 0)
      throw new OperationError(`${model} is not public to read; add it with setPublic read first.`);
    const conditions = conditionArgs(where ?? {});
    auth.setItem(
      path,
      index,
      Object.keys(conditions).length ? { [model]: { where: conditions } } : model,
    );
    return [];
  },
};

const setApi: Operation<{
  models?: string[];
  actions?: string[];
  except?: string[];
  assistants?: boolean;
  assistantsDelete?: boolean;
}> = {
  name: "setApi",
  sets: [
    "smithable.auth.yml:api",
    "smithable.auth.yml:api.models",
    "smithable.auth.yml:api.models.*",
    "smithable.auth.yml:api.actions",
    "smithable.auth.yml:api.actions.*",
    "smithable.auth.yml:api.except",
    "smithable.auth.yml:api.except.*",
    "smithable.auth.yml:api.assistants",
    "smithable.auth.yml:api.assistants.delete",
  ],
  summary:
    'Say what other programs may reach with a key: models ("all" for every model, also later ones), the standard actions they may run, and whether AI assistants may use it too. No models turns the API off. A key\'s role still decides what it may do.',
  schema: {
    type: "object",
    additionalProperties: false,
    properties: {
      models: {
        type: "array",
        items: { type: "string" },
        description:
          "The models offered, e.g. [Customer, Order], or [all]; none turns the API off.",
      },
      actions: {
        type: "array",
        items: { type: "string" },
        description: "The standard actions programs may run, e.g. [resolve], or [all].",
      },
      except: {
        type: "array",
        items: { type: "string" },
        description: 'With "all": the models left out, e.g. [AuditEntry].',
      },
      assistants: {
        type: "boolean",
        description: "Offer the same to AI assistants as tools.",
      },
      assistantsDelete: {
        type: "boolean",
        description:
          "With assistants: they may also delete records, where the key's role may. Off unless said: an assistant can be talked into things by the text it reads.",
      },
    },
  },
  positional: ["...models"],
  describe: ({ models = [], actions = [], assistants, assistantsDelete }) => {
    if (!models.length) return "Turn the API off";
    const what = models.includes("all")
      ? "every model, also ones added later,"
      : listed(models.map((m) => humanize(plural(m)).toLowerCase()));
    const run = actions.includes("all")
      ? ", and let them run every standard action"
      : actions.length
        ? `, and let them run ${listed(actions.map((a) => humanize(a).toLowerCase()))}`
        : "";
    const tools =
      assistants === true
        ? `, also as tools for AI assistants${assistantsDelete ? ", which may delete too" : ""}`
        : assistants === false
          ? ", not to AI assistants"
          : "";
    return `Offer ${what} to other programs${run}${tools}`;
  },
  destructive: () => false,
  apply({ auth }, { models = [], actions = [], except = [], assistants, assistantsDelete }, ir) {
    if (!auth) throw noAuthFile();
    const path = ["api"];
    if (!models.length) {
      if (actions.length || except.length || assistants || assistantsDelete)
        throw new OperationError(
          "Say which models the API offers (or all); without models it is turned off.",
        );
      if (auth.has(path)) auth.removeAndPrune(path, 0);
      return [];
    }
    if (auth.get(["signIn"]) === "none")
      throw new OperationError(
        "This app has no sign-in, and a key is made by an administrator in the app.",
      );
    if (assistantsDelete && !assistants)
      throw new OperationError(
        "Deleting is something assistants are allowed: give --assistants true with it.",
      );
    const all = models.includes("all");
    if (all && models.length > 1)
      throw new OperationError('"all" is every model: give it alone, with --except for the rest.');
    if (except.length && !all)
      throw new OperationError('"except" leaves models out of "all"; with a list, leave it out.');
    for (const name of [...(all ? [] : models), ...except])
      if (!ir.models.some((m) => m.name === name)) throw noSuch("model", name, ir);
    const allActions = actions.includes("all");
    if (allActions && actions.length > 1)
      throw new OperationError('"all" is every standard action: give it alone.');
    const value: Record<string, YamlValue> = {
      models: all ? "all" : [...new Set(models)],
      ...(except.length ? { except: [...new Set(except)] } : {}),
      ...(actions.length ? { actions: allActions ? "all" : [...new Set(actions)] } : {}),
      ...(assistants ? { assistants: assistantsDelete ? { delete: true } : true } : {}),
    };
    auth.put(path, value);
    return [];
  },
};

const setAssistant: Operation<{ for?: string[]; may?: "read" | "change" }> = {
  name: "setAssistant",
  sets: [
    "smithable.auth.yml:assistant",
    "smithable.auth.yml:assistant.for",
    "smithable.auth.yml:assistant.for.*",
    "smithable.auth.yml:assistant.may",
  ],
  summary:
    'Say who gets "Ask", the assistant in the app: some roles, signed-in (everyone who signs in) or anyone (visitors too, who are answered without a model); and whether it only reads or may also change things, each change confirmed by the person. Nobody turns it off. It never deletes.',
  schema: {
    type: "object",
    additionalProperties: false,
    properties: {
      for: {
        type: "array",
        items: { type: "string" },
        description: "Roles, e.g. [admin, staff]; or [signed-in]; or [anyone]. None turns it off.",
      },
      may: {
        type: "string",
        enum: ["read", "change"],
        description:
          "read (the default): it finds and counts. change: it also adds, changes and runs actions.",
      },
    },
  },
  positional: ["...for"],
  describe: ({ for: who = [], may }) => {
    if (!who.length) return 'Nobody gets "Ask"';
    const whom = who.includes("anyone")
      ? "Anyone, visitors too,"
      : who.includes("signed-in")
        ? "Everyone who signs in"
        : listed(who.map((r) => humanize(r)));
    return `${whom} can ask the app questions; ${may === "change" ? "it may also add and change records and run actions, each confirmed by the person" : "it changes nothing"}`;
  },
  destructive: () => false,
  apply({ auth }, { for: who = [], may }) {
    if (!auth) throw noAuthFile();
    const path = ["assistant"];
    if (!who.length) {
      if (may) throw new OperationError('Say who gets "Ask": roles, signed-in or anyone.');
      if (auth.has(path)) auth.remove(path);
      return [];
    }
    const word = who.find((w) => w === "signed-in" || w === "anyone");
    if (word && who.length > 1)
      throw new OperationError(`"${word}" already covers every role: give it alone.`);
    const value: Record<string, YamlValue> = {
      for: word ?? [...new Set(who)],
      ...(may === "change" ? { may: "change" } : {}),
    };
    auth.put(path, value);
    return [];
  },
};

export const authOperations: AnyOperation[] = [
  setSignUp,
  setNameChange,
  setDomains,
  setDefaultAccess,
  setAdmins,
  setProviders,
  setRoles,
  setPublic,
  setPublicWhere,
  setApi,
  setAssistant,
];
