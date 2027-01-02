// The mail to whoever runs the app about each new record of one kind (T7307): set up in one press,
// with no model, where the description plainly asks for it and the draft lacks it. Like
// notice-asked.ts a rule over words, in English and Swedish, that falls on the side of saying
// nothing: unless the words name one kind of record and that it is for each new one, there is no offer.
import {
  applyOperations,
  channelsOf,
  humanize,
  type ModelIR,
  type ProjectFiles,
  type SpecIR,
  validateAuth,
  validateContent,
  validateSpec,
} from "@smithable/core";
import { noticeMissing, noticesAsked } from "./notice-asked.js";
import { stem } from "./read-description.js";
import { isMessage } from "./visitor-form.js";

type Steps = Parameters<typeof applyOperations>[1];

const OFFER = "Mail the administrators each new ";
/** The offer's own words, for one kind of record as people call it; pressed, they are the request. */
export const mailFor = (label: string): string => `${OFFER}${label.toLowerCase()}`;

/** Words in a sentence that make the mail about something other than each new record. */
const OTHER =
  /(?<!\p{L})(?:(?:chang|updat|edit|cancel|delet|remov|ship|deliver|confirm|approv|clos|answer|overdue|urgent|important|summar|digest|report|remind|ändra|avbok|betal|påminn|veck|månad)|(?:pay|paid|due|low|full|daily|weekly|monthly|day|week|month|hour|morning|evening|before|unless|except|only|if|but|not|dag|dagligen|innan|bara|endast|inte|men|om)(?!\p{L}))/iu;
/** What may follow the record's name: the clause ends, or says where the record comes from. */
const END =
  "(?=\\s*(?:$|[,:()]|(?:and|so|och|så|we|i|vi|jag|please)(?!\\p{L})|(?:on|from|via|by|through|från|på)\\s+(?:(?:the|our|my)\\s+)?(?:website|site|form|app|page|visitor|customer|client|webbplatsen|sidan|formuläret)(?!\\p{L})))";
const WHO =
  "(?:someone|somebody|anyone|anybody|they|någon|(?:an?|the|en|ett)\\s+[\\p{L}-]+|visitor|customer|client|guest|member|people)";
const SENDS =
  "(?:send|submit|make|place|leave|write|add|create|post|skickar?|gör|lämnar?|lägger)(?:\\s+(?:in|us|me|in\\s+till|oss|mig))?";
const COMES =
  "(?:come\\s+in|arrive|(?:is|are)\\s+(?:sent|made|submitted|placed|received|added|created)|kommer\\s+in|skickas)";
const WHEN = "(?:when|whenever|(?:each|every)\\s+time|as\\s+soon\\s+as|när|varje\\s+gång)";

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Each word in its plain form, so that "enquiries" and "Enquiry" are the same. */
const plain = (text: string) => text.toLowerCase().replace(/[\p{L}\p{N}’'-]+/gu, stem);
const wordsOf = (pattern: string) => new RegExp(`(?<![\\p{L}\\p{N}-])(?:${pattern})`, "iu");

interface App {
  ir: SpecIR;
  labels: (model: string) => string[];
}

function read(files: ProjectFiles): App | undefined {
  const { ir } = validateSpec(
    { path: "smithable.yml", text: files.spec },
    files.plugins ? { plugins: files.plugins } : {},
  );
  const auth =
    ir && files.auth
      ? validateAuth({ path: "smithable.auth.yml", text: files.auth }, ir).auth
      : undefined;
  // Without sign-in nobody runs the app, so there is no one to mail.
  if (!ir || !auth || auth.signIn === "none") return undefined;
  const { content } = files.content
    ? validateContent({ path: "smithable.content.yml", text: files.content }, ir)
    : {};
  return {
    ir,
    labels: (model) => {
      const own = content?.models[model];
      return [own?.label ?? humanize(model), own?.pluralLabel, humanize(model)].flatMap((l) =>
        l ? [l] : [],
      );
    },
  };
}

/** What people call a kind of record. */
const labelOf = (app: App, model: string) => app.labels(model)[0] ?? model;

/** The one kind of record the words want a mail for, each time there is a new one. */
function kindAsked(text: string, app: App): ModelIR | undefined {
  const kinds = new Set<ModelIR>();
  for (const { asked, sentence, at } of noticesAsked(text)) {
    if (!asked.mine || !asked.mail) continue;
    const whole = plain(sentence);
    if (OTHER.test(whole)) return undefined;
    const rest = plain(sentence.slice(at));
    const called = (m: ModelIR) =>
      `(?:${app
        .labels(m.name)
        .map((l) => escaped(plain(l)).replace(/\s+/g, "\\s+"))
        .join("|")})`;
    const named = (within: string) =>
      app.ir.models.filter((m) => wordsOf(`${called(m)}(?!\\p{L})`).test(within));
    const said = app.ir.models.filter((m) => {
      const kind = called(m);
      return (
        wordsOf(`(?:(?:each|every|varje)(?:\\s+(?:new|ny|nytt))?|new|nya)\\s+${kind}${END}`).test(
          rest,
        ) ||
        wordsOf(
          `${WHEN}\\s+${WHO}\\s+${SENDS}\\s+(?:(?:an?|the|their|en|ett)\\s+)?(?:(?:new|ny|nytt)\\s+)?${kind}${END}`,
        ).test(whole) ||
        wordsOf(
          `${WHEN}\\s+(?:(?:an?|each|en|ett)\\s+)?(?:(?:new|ny|nytt)\\s+)?${kind}\\s+${COMES}${END}`,
        ).test(whole)
      );
    });
    // "We see the enquiries and get an e-mail for each": the one kind the sentence names.
    const each = wordsOf(`(?:each|every|varje)(?:\\s+(?:new\\s+)?one|\\s+of\\s+them)?${END}`);
    const meant = said.length ? said : each.test(rest) ? named(whole) : [];
    const [kind] = meant;
    if (!kind || meant.length > 1 || named(rest).some((m) => m !== kind)) return undefined;
    kinds.add(kind);
  }
  return kinds.size === 1 ? [...kinds][0] : undefined;
}

/** Whether the app's administrators get a mail for each new record of the kind. */
const mailed = (ir: SpecIR, model: string): boolean =>
  ir.outgoing.some(
    (o) =>
      "event" in o.when &&
      o.when.model === model &&
      o.when.event === "created" &&
      !o.where &&
      o.recipient?.kind === "role" &&
      o.recipient.role === "admin" &&
      channelsOf(o)?.includes("mail"),
  );

/** The steps that set the mail up; undefined when they do not apply to this app. */
function steps(files: ProjectFiles, ir: SpecIR, model: ModelIR): Steps | undefined {
  const base = `${model.name.charAt(0).toLowerCase()}${model.name.slice(1)}Received`;
  const outgoing = ir.outgoing.some((o) => o.name === base) ? `${base}Mail` : base;
  // A reply goes to whoever wrote the record, where it is a message with one address on it.
  const [from, second] = model.fields.filter(
    (f) => f.type.kind === "scalar" && f.type.name === "email" && !f.byApp && !f.formula,
  );
  const operations: Steps = [
    {
      op: "addOutgoing",
      args: { outgoing, when: `${model.name} created`, to: "mail", recipient: "admin" },
    },
    ...(from && !second && isMessage(model)
      ? [{ op: "setOutgoingBody", args: { outgoing, replyTo: from.name } }]
      : []),
  ];
  return applyOperations(files, operations).ok ? operations : undefined;
}

/**
 * What the record is called for which the description plainly asks a mail the app does not have,
 * and which one press can set up; undefined where who or when is the person's to say.
 */
export function ownerMailOffer(files: ProjectFiles, description: string): string | undefined {
  const app = read(files);
  if (!app || !noticeMissing(description, app.ir)) return undefined;
  const kind = kindAsked(description, app);
  if (!kind || !steps(files, app.ir, kind)) return undefined;
  const label = labelOf(app, kind.name);
  // Its words must lead back to this one kind when they are pressed.
  return offeredMail(files, mailFor(label))?.model === kind.name ? label : undefined;
}

/**
 * The offer pressed or said in its own words, after its question or alone: the steps that set the
 * mail up, or `there` when the app has it. Undefined for any other request.
 */
export function offeredMail(
  files: ProjectFiles,
  request: string,
): { model: string; label: string; there: boolean; operations?: Steps } | undefined {
  const text = request.trim();
  const at = text.startsWith(OFFER) ? 0 : text.indexOf(`? ${OFFER}`) + 2;
  if (at === 1) return undefined;
  const offer = text.slice(at).replace(/\.$/, "");
  const app = read(files);
  const fits = app?.ir.models.filter((m) => mailFor(labelOf(app, m.name)) === offer) ?? [];
  const [model] = fits;
  if (!app || !model || fits.length > 1) return undefined;
  const there = mailed(app.ir, model.name);
  const operations = there ? undefined : steps(files, app.ir, model);
  const label = labelOf(app, model.name);
  return { model: model.name, label, there, ...(operations ? { operations } : {}) };
}
