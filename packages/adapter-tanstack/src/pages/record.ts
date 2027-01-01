// Part of the TanStack adapter's generator (generate.ts), split out by concern (C7).

import {
  type AuthIR,
  type FieldIR,
  fieldsUsed,
  humanize,
  inlineFields,
  kebab,
  type ModelIR,
  type OnboardingStep,
  type PageIR,
  pageModel,
  pascal,
  recordSummary,
  type SpecIR,
  sendable,
  USER_MODEL,
  type UxIR,
} from "@smithable/core";
import { actionNames, askedFields, askOptions } from "../actions.js";
import { hasSignIn } from "../auth.js";
import { costFields } from "../data/paid.js";
import {
  cancelNames,
  clearsOf,
  closedBy,
  closingLists,
  isMessageModel,
  reserveElement,
  savedToggle,
  trashNames,
} from "../data.js";
import { hasKeys } from "../keys.js";
import { nameFunction } from "../names.js";
import { actionGivesUp, byRole, closing, keepsPlace, movingKeys } from "../occupies.js";
import "../payments.js";
import {
  addable,
  addressOwnedForm,
  appStart,
  askedPage,
  askPage,
  attr,
  composedName,
  creatorOwned,
  dataKey,
  dataRoute,
  doorTo,
  fieldOrder,
  firstOpen,
  guard,
  HEADER,
  hasChoices,
  hasFavorites,
  importList,
  indexPath,
  inert,
  inlineLists,
  join,
  keyOf,
  lists,
  literal,
  longTitle,
  mergeActions,
  modelNamed,
  names,
  opensAsked,
  opensAt,
  optionsFor,
  ownerArg,
  ownerKey,
  quotedText,
  recordPages,
  referenceOptions,
  references,
  severalPages,
  splitActions,
  standardActions,
  type Texts,
  templateText,
  threadLists,
  titleField,
  unsaidLists,
  type Within,
} from "../shared.js";
import { splitList } from "../split.js";
import { readingProps } from "./reading.js";
import "./calendar.js";

export { actionButton } from "./record/action-button.js";
export { newRoute } from "./record/new.js";
export { allTrashRoute, trashRoute } from "./record/trash.js";

// The parts load after the modules above, which load in the order they always have: the adapter's
// modules import one another, and a part loaded first would reach them in another order.
import { actionButton } from "./record/action-button.js";
import { threadOf } from "./record/thread.js";
import { handsOnToShut } from "./root.js";

/**
 * A settings page edits the viewer's one record of a model (their own when the model's
 * records are private, the app's when shared); an onboarding fills it in steps and hands
 * over to the app once it exists.
 */
export function recordPageRoute(
  page: PageIR,
  pattern: { kind: "settings" | "onboarding"; model: string; steps?: OnboardingStep[] },
  ir: SpecIR,
  t: Texts,
  auth: AuthIR,
): string {
  const model = modelNamed(ir, pattern.model);
  const n = names(model, t);
  const component = `${pascal(page.id)}Page`;
  const fn = `get${pascal(page.id)}`;
  const options =
    hasChoices(model) || model.window || (auth && addressOwnedForm(model, auth))
      ? optionsFor(model, t, ir, auth, (ref) => `row?.${dataKey(ref)}`)
      : undefined;
  const start = appStart(ir)?.route ?? "/";
  // Where the app starts for whoever opens this: their own first page when not all of them may open that one.
  const theirs = handsOnToShut(page, appStart(ir), auth);
  const on = (viewer: string) =>
    theirs ? `startOf(${viewer}) ?? ${JSON.stringify(start)}` : JSON.stringify(start);
  const imports = importList()
    .add("@tanstack/react-router", "createFileRoute")
    .add("@tanstack/react-start", "createServerFn")
    .add("#/generated/app", "app")
    .add("#/generated/pages", "pageAccess")
    .add(n.module, n.create, n.ui)
    .add(`${n.module}.schema`, n.schema)
    .add(`#/generated/${kebab(model.name)}.server`, n.access, n.data)
    .add("#/kit/access", "allows", ...(model.ownerKind === "address" ? ["addressOwner"] : []))
    .add("#/kit/page-guard", "guardPage")
    .add("#/kit/ModelForm", "ModelForm")
    .add("#/kit/words", "w")
    .add("#/lib/viewer.server", "currentViewer");
  const writeCheck = `allows(${n.access}.write, viewer${ownerArg(hasSignIn(auth), model, n)})`;
  const server = `
/** The viewer's ${inert(n.label.toLowerCase())}: the first one they may read. */
const ${fn} = createServerFn().handler(async () => {
  const viewer = await currentViewer();
  const row = await ${n.data}.first(viewer);
${
  options
    ? `  const canSave = row ? ${writeCheck} : allows(${n.access}.create, viewer);
  return {
    row,
    canSave,
    // The choices are for the form: someone who may only read has none.
    options: canSave ? ${options.expr} : undefined,
  };`
    : `  return {
    row,
    canSave: row ? ${writeCheck} : allows(${n.access}.create, viewer),
  };`
}
});
`;
  const optionImports = options ? `${options.imports.join("\n")}\n` : "";
  if (pattern.kind === "settings") {
    imports
      .add("@tanstack/react-router", "useRouter", "useRouterState")
      .add("react", "useState")
      .add(n.module, n.update);
    imports.add("#/kit/AppShell", "PageHeader");
    return `${HEADER}${imports.render()}${optionImports}${server}
export const Route = createFileRoute(${JSON.stringify(indexPath(page.route))})({
${guard(`pageAccess[${JSON.stringify(page.id)}]`)}${t.head(page)}  // Never shown from an earlier visit's copy: a save or a delete sends the time of the row it shows,
  // and an older one is refused as changed since.
  gcTime: 0,
  loader: () => ${fn}(),
  component: ${component},
});

function ${component}() {
  const { row, canSave${options ? ", options" : ""} } = Route.useLoaderData();
  const router = useRouter();
  const fetching = useRouterState({ select: (s) => s.matches.some((m) => m.routeId === Route.id && Boolean(m.isFetching)) });
  const [saved, setSaved] = useState(false);
  return (
    <>
      <PageHeader page=${attr(page.id)} ${t.pageHeader(page.id)} />
      <ModelForm
        key={row ? \`\${row.id}-\${new Date(row.updatedAt).getTime()}\` : "new"}
        ui={${n.ui}}
        app={app}
        schema={${n.schema}}
        initial={row ?? undefined}
        readOnly={!canSave}
        hold={fetching}${options ? `\n        ${options.prop}` : ""}
        submitLabel={w.saveChanges}
        onSubmit={async (values, once) => {
          setSaved(false);
          if (row) await ${n.update}({ data: { id: row.id, values, seen: new Date(row.updatedAt).getTime() } });
          else await ${n.create}({ data: values, headers: once });
          await router.invalidate();
          setSaved(true);
        }}
      />
      <p role="status" className="mt-4 text-sm font-semibold">
        {saved ? w.savedNow : ""}
      </p>
    </>
  );
}
`;
  }
  const steps = (pattern.steps ?? []).map((step) => {
    const own = t.section(page.id, step.name);
    const keys = step.fields.map((name) => keyOf(model, name));
    return `  {
    title: ${JSON.stringify(own.title ?? humanize(step.name))},${own.text ? `\n    text: ${JSON.stringify(own.text)},` : ""}
    fields: ${literal(keys)},
    schema: ${n.schema}.pick({ ${keys.map((k) => `${k}: true`).join(", ")} }),
  },`;
  });
  imports
    .add("@tanstack/react-router", "Link", "redirect", "useNavigate")
    .add("react", "useState")
    .add("#/kit/Onboarding", "OnboardingLayout")
    .add(n.module, `type ${n.values}`);
  if (theirs) imports.add("#/generated/pages", "startOf");
  if (t.pageTitle(page.id) === humanize(page.id)) imports.add("#/generated/app", "app");
  const title =
    t.pageTitle(page.id) === humanize(page.id)
      ? "{w.welcomeTo(app.name)}"
      : `{${t.pageTitleOf(page.id)}}`;
  return `${HEADER}${imports.render()}${optionImports}${server}
const steps = [
${steps.join("\n")}
];

export const Route = createFileRoute(${JSON.stringify(indexPath(page.route))})({
${guard(`pageAccess[${JSON.stringify(page.id)}]`)}${t.head(page)}  loader: async (${theirs ? "{ context }" : ""}) => {
    const found = await ${fn}();
    // Set up already: on to the app.
    if (found.row) throw redirect({ to: ${on("context.viewer")} });
    return found;
  },
  component: ${component},
});

function ${component}() {
${options ? "  const { options } = Route.useLoaderData();\n" : ""}${theirs ? `  const { viewer } = Route.useRouteContext();\n  const start = ${on("viewer")};\n` : ""}  const navigate = useNavigate();
  const [step, setStep] = useState(0);
  const [values, setValues] = useState<Partial<${n.values}>>({});
  const current = steps[step] as (typeof steps)[number];
  return (
    <OnboardingLayout
      title=${title}${t.pageSubtitle(page.id, 6)}
      step={step}
      count={steps.length}
      stepTitle={current.title}${steps.some((s) => s.includes("text:")) ? '\n      stepText={"text" in current ? current.text : undefined}' : ""}
      footer={
        <Link to=${theirs ? "{start}" : attr(start)} className="font-semibold underline-offset-4 hover:underline">
          {w.doThisLater}
        </Link>
      }
    >
      <ModelForm
        key={step}
        ui={{ ...${n.ui}, fields: ${n.ui}.fields.filter((f) => current.fields.includes(f.name)) }}
        app={app}
        schema={current.schema}
        initial={current.fields.some((f) => f in values) ? values : undefined}${options ? `\n        ${options.prop}` : ""}
        submitLabel={step === steps.length - 1 ? w.finish : w.goOn}
        onSubmit={async (stepValues, once) => {
          const all = { ...values, ...stepValues };
          if (step < steps.length - 1) {
            setValues(all);
            setStep(step + 1);
            return;
          }
          // Every required field is asked for in some step (the spec's check sees to it).
          await ${n.create}({ data: all as ${n.values}, headers: once });
          await navigate({ to: ${theirs ? "start" : JSON.stringify(start)} });
        }}${"\n        onCancel={step > 0 ? () => setStep(step - 1) : undefined}\n        cancelLabel={w.back}"}
      />
    </OnboardingLayout>
  );
}
`;
}

export function detailRoute(
  page: PageIR,
  model: ModelIR,
  t: Texts,
  ir: SpecIR,
  ux: UxIR,
  within?: Within,
  auth?: AuthIR,
): string {
  const n = names(model, t);
  const order = fieldOrder(page, model, ux, t);
  const tells = changeTells(model, t, ir);
  const component = `${model.name}Page`;
  const title = titleField(model);
  // A long title (a message's words) heads the page cut to its first line.
  // A name made of parts (record-names.md) by its function, from the columns the record came with.
  const heading = composedName(model)
    ? `${nameFunction(model)}(row as Record<string, unknown>)`
    : title === "id"
      ? `\`${templateText(n.label)} #\${row.id}\``
      : `${longTitle(model) ? `titleOf(row.${title})` : `row.${title}`} || \`${templateText(n.label)} #\${row.id}\``;
  const options =
    hasChoices(model) || model.window || (auth && addressOwnedForm(model, auth))
      ? optionsFor(model, t, ir, auth, (ref) => `found.row.${dataKey(ref)}`)
      : undefined;
  // The trash (docs/design/trash.md): Move to trash, and a trashed record read-only with Restore.
  const trash = Boolean(model.trash && !within);
  const imports = new Map<string, string[]>([
    // Only where the heading writes it: a name of parts heads the page by its function instead.
    ...(longTitle(model) && !composedName(model) && title !== "id"
      ? ([["#/kit/format", ["titleOf"]]] as [string, string[]][])
      : []),
    [
      n.module,
      [
        n.remove,
        ...(clearsOf(ir, model).deleted ? [n.cleared] : []),
        n.get,
        n.ui,
        n.update,
        ...(trash ? [trashNames(model).restore] : []),
      ],
    ],
    [`${n.module}.schema`, [n.schema]],
    ...(composedName(model)
      ? ([[`${n.module}.name`, [nameFunction(model)]]] as [string, string[]][])
      : []),
    ...(trash
      ? ([["#/kit/Trash", ["rememberTrashed", "TrashedBanner"]]] as [string, string[]][])
      : []),
    ...(model.review ? ([["#/kit/Review", ["ReviewNotice"]]] as [string, string[]][]) : []),
    ...(model.window ? ([["#/kit/show-window", ["windowBanner"]]] as [string, string[]][]) : []),
  ]);
  // Places on this record (a session's bookings): staff book and cancel here too.
  const reserve =
    auth && !within
      ? reserveElement(
          model,
          { ir, t, auth },
          (m, ...ns) => imports.set(m, [...(imports.get(m) ?? []), ...ns]),
          "row.id",
        )
      : undefined;
  // Its time, shown unchanged once closed to its owner (appointments.md §10).
  const closes = within ? undefined : closing(model, ir, auth);
  // And its place, with a line saying since when (booking.md §7).
  const keeps = within ? undefined : keepsPlace(model, auth);
  if (keeps) imports.set("#/kit/Reserve", [...(imports.get("#/kit/Reserve") ?? []), "PlaceClosed"]);
  const fixed = [
    ...new Set([
      ...(closes ? movingKeys(closes.o) : []),
      ...(keeps ? [`${keeps.per}Id`, ...Object.keys(keeps.where ?? {})] : []),
    ]),
  ];
  // The owner's own Cancel on a booking of someone's time (appointments.md §4).
  const cancelOwn = Boolean(auth && hasSignIn(auth) && !within && model.occupies?.cancel);
  if (cancelOwn) {
    imports.set(n.module, [
      ...(imports.get(n.module) ?? []),
      cancelNames(model).state,
      cancelNames(model).cancel,
    ]);
    imports.set("#/kit/Slots", ["CancelOwn"]);
  }
  // A heart for the viewer's saved records (marketplace.md §2.3).
  const favorite = Boolean(auth && !within && page.favorites && hasFavorites(model, ir, auth));
  if (favorite) imports.set(n.module, [...(imports.get(n.module) ?? []), savedToggle(model)]);
  // Standard actions: a button on a record they fit, for viewers who may run them.
  const offered = within ? [] : standardActions(page, ir);
  for (const action of offered)
    imports.set(`#/generated/actions/${kebab(action.name)}`, [
      actionNames(action).call,
      actionNames(action).access,
      actionNames(action).fits,
      ...(askedFields(action).length ? [actionNames(action).askUi, actionNames(action).asks] : []),
      ...(askOptions(action, ir, t) ? [actionNames(action).askOptions] : []),
      ...(action.confirm ? [actionNames(action).questionFn] : []),
    ]);
  // A merge: "Merge into…" the record picked, which stays (intents.md §3).
  const merges = within ? [] : mergeActions(page, ir).filter((a) => a.merge?.into !== "new");
  // A combine's new record says, once, what it was made from (intents.md §3).
  const combined =
    !within && ir.actions.some((a) => !a.custom && a.merge?.into === "new" && a.on === model.name);
  for (const action of merges)
    imports.set(`#/generated/actions/${kebab(action.name)}`, [
      actionNames(action).call,
      actionNames(action).access,
      actionNames(action).keep,
      actionNames(action).previewFn,
    ]);
  if (merges.length || combined)
    imports.set("#/kit/MergeDialog", [
      ...(merges.length ? ["MergeButton"] : []),
      ...(combined ? ["CombineNotice"] : []),
    ]);
  if (merges.length) {
    imports.set(n.module, [...(imports.get(n.module) ?? []), n.options]);
  }
  // A split: "Split…" with the records of its list, then the new record's page (intents.md §4).
  const splits = within
    ? []
    : splitActions(page, ir)
        .filter((a) => a.on === model.name)
        .slice(0, 1);
  for (const action of splits)
    imports.set(`#/generated/actions/${kebab(action.name)}`, [
      actionNames(action).call,
      actionNames(action).access,
      ...(model.trash ? [actionNames(action).undoFn] : []),
    ]);
  if (splits.length) imports.set("#/kit/SplitDialog", ["SplitButton", "SplitNotice"]);
  for (const action of splits) {
    const cn = names(splitList(ir, action).child, t);
    imports.set(cn.module, [...new Set([...(imports.get(cn.module) ?? []), cn.ui])]);
  }
  // Its parts read one at a time (docs/design/reading-view.md): the rows the page has read already.
  const read = within ? undefined : ux.pages[page.id]?.recordRead;
  if (read) {
    imports.set("#/kit/Reading", ["Reading"]);
    if (read.model) {
      const part = names(modelNamed(ir, read.model), t);
      imports.set(part.module, [...(imports.get(part.module) ?? []), part.ui]);
    }
  }
  const reading = read
    ? `<Reading
              key={row.id}
              title={String(${heading})}
              ui={${read.model ? names(modelNamed(ir, read.model), t).ui : n.ui}}
              ${read.model ? `rows={row.${read.parts}}` : `rows={[row]}\n              pictures="${read.parts}"`}${read.order ? `\n              order="${read.order.field}"${read.order.descending ? "\n              descending" : ""}` : ""}${readingProps(read, read.model ? (read.picture || read.sound) && read.model : model.name, "canWrite", 14)}
            />`
    : !within && ux.pages[page.id]?.listRead
      ? // From one record of a list into the list's own view, unfiltered, where this one stands.
        `<ReadFrom to=${JSON.stringify(page.route)} id={row.id}${page.defaultFilter ? ` all={${literal(Object.keys(page.defaultFilter))}}` : ""} />`
      : undefined;
  if (!read && reading) imports.set("#/kit/Reading", ["ReadFrom"]);
  const contact =
    page.contact && auth && hasSignIn(auth) && !within
      ? contactParts(page, model, t, ir, auth)
      : undefined;
  const adds = within
    ? []
    : addable(model, ir, [...threadLists(model, ir, ux), ...inlineLists(model, ir, ux)]);
  // A list shown as a conversation (docs/design/conversation.md), read by rule.
  const threadFor = (field: FieldIR) =>
    !within && field.type.kind === "relation" && ux.pages[page.id]?.lists?.[field.name] === "thread"
      ? threadOf(modelNamed(ir, field.type.model), model)
      : undefined;
  // An Add button to the related model's own form, where one is written: a table's, or a
  // thread's whose reply box cannot fill every required field.
  // An inline list adds in its own empty row: no button to the related form.
  const links = adds.some(
    (a) =>
      a.route &&
      !threadFor(a.list)?.replies &&
      ux.pages[page.id]?.lists?.[a.list.name] !== "inline",
  );
  // A record with a document links to it (record-documents.md §4.2).
  const document = Boolean(page.document && !within);
  if (links || document)
    imports.set("#/components/ui/button", [
      ...(imports.get("#/components/ui/button") ?? []),
      "buttonVariants",
    ]);
  let tables = false;
  let threads = false;
  // A reply box that writes the thread's side by who the viewer is (support-portal-path.md §4).
  let sided = false;
  let inlines = false;
  let totals = false;
  const closers = closingLists(ir, model).filter((c) => adds.some((a) => a.list === c.list));
  const inClosed = closedBy(ir, model).length > 0;
  // Each inline list's choices for its rows' references, loaded with the record.
  const rowOptions: string[] = [];
  // A thread the page leads with (record.first, A 215): drawn before the form, not after it.
  const leading = new Set<number>();
  // Left out while empty for who is not told so (unsaidLists); a data page is the administrators'.
  const unsaid = within || !auth ? [] : unsaidLists(model, ir, auth).map((u) => u.list.name);
  const drawn = (name: string, section: string) =>
    unsaid.includes(name)
      ? `      {(row.${name}.length > 0 || saysEmpty.${name}) && (\n${section.replace(/^(?=.)/gm, "  ")}\n      )}`
      : section;
  const sections = lists(model).map((field, i) => {
    const target = modelNamed(ir, field.type.model);
    const tn = names(target, t);
    imports.set(tn.module, [...(imports.get(tn.module) ?? []), tn.ui]);
    const back = references(target)
      .filter((f) => f.type.model === model.name)
      .map(dataKey);
    // A related record opens on its own page; inside a data page, in the data page.
    const door = within ? undefined : doorTo(target.name, ir, auth, page);
    const targetPage = door === "asked" ? undefined : door;
    const targetRoute = within?.models.includes(target.name)
      ? dataRoute(within, target.name)
      : targetPage?.route;
    const open = (
      door === "asked"
        ? opensAsked("item", target, Boolean(auth?.public.pages.includes(page.id)))
        : targetRoute
          ? opensAt(targetRoute, "item", target, auth, targetPage && [page, targetPage])
          : []
    )
      .map((line) => `\n          ${line}`)
      .join("");
    const label = t.field(model, field).label ?? humanize(field.name);
    // Closed by its record (closed-lines.md §5): one line where its button would be.
    const closedNote = closers.some((c) => c.list === field)
      ? `{listsClosed.${field.name} && <p data-part="list-closed" className="text-sm text-muted-foreground">{listsClosed.${field.name}}</p>}`
      : "";
    // "Add line" on an invoice, for whoever may create one: the new form with this record filled
    // in. Without it, the list says only that there are none.
    const add = adds.find((a) => a.list === field);
    // A list shown as a thread may have no page of its own to add on: then no Add button.
    // Shown only to whoever may also open the page it links to: a visitor allowed to create
    // (public.create) is not sent to a form behind sign-in (T2587).
    const addPage = add?.route ? ir.pages.find((p) => p.route === add.route) : undefined;
    // On several pages: the one of theirs, asked as the page is shown.
    const several = severalPages(target.name, ir, auth);
    const may = several
      ? askedPage(target)
      : `allows(pageAccess[${JSON.stringify(addPage?.id)}], viewer)`;
    const opens = addPage && auth && hasSignIn(auth) ? ` && ${may}` : "";
    // Whoever may not open it, a visitor above all, goes to the public order page that adds the
    // same record from this one (order: { from: this model, into: the related one }), if any.
    const order = opens
      ? ir.pages.find(
          (p) =>
            p.pattern.kind === "order" &&
            p.pattern.from === model.name &&
            p.pattern.into === target.name &&
            auth?.public.pages.includes(p.id),
        )
      : undefined;
    // The new form comes back to this page where the record opens on others too.
    const from = severalPages(model.name, ir, auth) ? page.id : undefined;
    const addLink = !add?.route
      ? ""
      : several
        ? `<AppLink href={\`\${${askedPage(target)}}new?${add.ref.name}=\${row.id}${from ? `&_from=${from}` : ""}\`} className={buttonVariants({ variant: "outline" })}>
                {w.addOne(${JSON.stringify(tn.label.toLowerCase())})}
              </AppLink>`
        : `<Link to=${attr(join(add.route, "new"))} search={{ ${add.ref.name}: row.id${from ? `, _from: ${JSON.stringify(from)}` : ""} }} className={buttonVariants({ variant: "outline" })}>
                {w.addOne(${JSON.stringify(tn.label.toLowerCase())})}
              </Link>`;
    const button = !add?.route
      ? ""
      : order
        ? `canAdd?.${field.name} && (${may} ? (
              ${addLink}
            ) : (
              <Link to=${attr(order.route)} search={{ from: row.id }} className={buttonVariants({ variant: "outline" })}>
                {w.addOne(${JSON.stringify(tn.label.toLowerCase())})}
              </Link>
            ))`
        : `canAdd?.${field.name}${opens} && (
              ${addLink}
            )`;
    // A conversation (docs/design/conversation.md): read from the related model by rule, with a
    // reply box when the box can fill every required field.
    const thread = threadFor(field);
    if (thread) {
      threads = true;
      const ref = add?.ref;
      if (thread.replies && ref)
        imports.set(tn.module, [...(imports.get(tn.module) ?? []), tn.create]);
      // The side (conversation.md §2): ours for a viewer whose role is granted read or write on
      // everyone's messages, or an administrator; the other side for anyone else. The server
      // checks the value the same way (support-portal-path.md §4).
      const side =
        thread.side?.theirs !== undefined && isMessageModel(target, ir, ux)
          ? `, ${thread.side.field}: viewer && ${tn.ours}.includes(viewer.role) ? ${JSON.stringify(thread.side.ours)} : ${JSON.stringify(thread.side.theirs)}`
          : "";
      if (thread.replies && ref && side) {
        sided = true;
        imports.set(tn.module, [...new Set([...(imports.get(tn.module) ?? []), tn.ours])]);
      }
      const reply =
        thread.replies && ref
          ? `canAdd?.${field.name} ? async (text, once) => {
              await ${tn.create}({ data: { ${thread.text}: text, ${dataKey(ref)}: row.id${side} } as never, headers: once });
              await router.invalidate();
            } : undefined`
          : "undefined";
      const lead = ux.pages[page.id]?.recordFirst === "thread";
      const markup = `      <section className="${lead ? "mb-10" : "mt-10"}">
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 className="text-lg">{${JSON.stringify(label)}}</h2>
          ${add?.route && !thread.replies ? `{${button}}` : ""}${closedNote}
        </div>
        <Thread
          ui={${tn.ui}}
          app={app}
          rows={row.${field.name}}
          text="${thread.text}"${thread.writer ? `\n          writer="${thread.writer}"` : ""}${thread.side ? `\n          side={${literal({ field: thread.side.field, ours: thread.side.ours })}}` : ""}${thread.files.length ? `\n          files={${literal(thread.files)}}` : ""}${thread.badges.length ? `\n          badges={${literal(thread.badges)}}` : ""}
          empty={w.noneYet(${JSON.stringify(tn.pluralLabel.toLowerCase())})}
          reply={${reply}}
        />
      </section>`;
      if (lead) leading.add(i);
      return drawn(field.name, markup);
    }
    // Rows edited in place (A 215), each saved on its own through the related model's own
    // create, change and delete; the parent's total of them under the table, from its own field.
    if (!within && add && ux.pages[page.id]?.lists?.[field.name] === "inline") {
      inlines = true;
      imports.set(tn.module, [
        ...new Set([...(imports.get(tn.module) ?? []), tn.create, tn.update, tn.remove]),
      ]);
      const ref = dataKey(add.ref);
      const shown = inlineFields(target, model.name);
      const picks = shown.filter((f) => f.type.kind === "relation");
      const bindings: string[] = [];
      const loaded = `rowOptions.${field.name}`;
      if (picks.length) {
        rowOptions.push(
          `${field.name}: found.canAdd?.${field.name} ? { ${picks
            .map((f) => {
              const to = (f.type as { model: string }).model;
              if (to === USER_MODEL) {
                imports.set(tn.module, [
                  ...new Set([...(imports.get(tn.module) ?? []), tn.userOptions]),
                ]);
                return `${dataKey(f)}: await ${tn.userOptions}()`;
              }
              const o = names(modelNamed(ir, to), t);
              imports.set(o.module, [
                ...new Set([...(imports.get(o.module) ?? []), o.formOptions]),
              ]);
              const refOptions = referenceOptions(ir, target, f, o.formOptions);
              bindings.push(refOptions.bind(loaded));
              return refOptions.entry;
            })
            .join(", ")} } : undefined`,
        );
      }
      const total = model.fields.find(
        (f) =>
          f.formula &&
          f.type.kind === "scalar" &&
          f.type.name === "money" &&
          fieldsUsed(f.formula).includes(field.name),
      );
      if (total) totals = true;
      const changes = (call: string) => `canAdd?.${field.name}
              ? async (${call === "values" ? "values, once" : call}) => {
                  await ${call === "values" ? `${tn.create}({ data: { ...values, ${ref}: row.id } as never, headers: once })` : call === "id, values" ? `${tn.update}({ data: { id, values: { ...values, ${ref}: row.id } as never } })` : `${tn.remove}({ data: { id } })`};
                  await router.invalidate();
                }
              : undefined`;
      const clears = clearsOf(ir, target).deleted;
      if (clears) imports.set(tn.module, [...(imports.get(tn.module) ?? []), tn.cleared]);
      return drawn(
        field.name,
        `      <section className="mt-10">
        ${
          closedNote
            ? `<div className="mb-3 flex items-center justify-between gap-3">
          <h2 className="text-lg">{${JSON.stringify(label)}}</h2>
          ${closedNote}
        </div>`
            : `<h2 className="mb-3 text-lg">{${JSON.stringify(label)}}</h2>`
        }
        <InlineRows
          ui={${tn.ui}}
          app={app}
          beside={beside}
          under={{ ${ref}: String(row.id) }}
          rows={row.${field.name}}
          fields={${JSON.stringify(shown.map(dataKey))}}${picks.length ? `\n          options={${bindings.length ? `${loaded} && { ...${loaded}, ${bindings.join(", ")} }` : loaded}}` : ""}
          label=${attr(tn.label.toLowerCase())}
          create={${changes("values")}}
          update={${changes("id, values")}}
          remove={${changes("id")}}${clears ? `\n          clears={(id) => ${tn.cleared}({ data: [id] })}` : ""}${
            // A row another record of its own closes can only be read, in an open list too.
            closedBy(ir, target).some((c) => c.list !== field)
              ? `\n          closed={closedRows.${field.name}}`
              : ""
          }${
            total
              ? `
          sum={{ label: ${n.ui}.fields.find((f) => f.name === "${total.name}")?.label ?? "", value: formatValue(${n.ui}.fields.find((f) => f.name === "${total.name}") as never, row.${total.name}, app) }}`
              : ""
          }
        />
      </section>`,
      );
    }
    tables = true;
    return drawn(
      field.name,
      `      <section className="mt-10">
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 className="text-lg">{${JSON.stringify(label)}}</h2>
          ${add ? `{row.${field.name}.length > 0 && ${button}}` : ""}${closedNote}
        </div>
        <ModelTable
          ui={${tn.ui}}
          app={app}
          rows={row.${field.name}}
          hide={${JSON.stringify(back)}}${open}
          ${add ? `emptyAction={${button}}\n          emptyMessage={canAdd?.${field.name} ? undefined : w.noneYet(${JSON.stringify(tn.pluralLabel.toLowerCase())})}` : `emptyMessage={w.noneYet(${JSON.stringify(tn.pluralLabel.toLowerCase())})}`}
        />
      </section>`,
    );
  });
  // The record's summary (A 215): its status, amount and key dates, by type (recordSummary).
  const look = within ? undefined : ux.pages[page.id];
  const selectedSummary =
    look?.recordHeader || look?.formAside
      ? recordSummary(model, ux.tones, look?.summaryFields)
      : undefined;
  const summary =
    look?.summaryFields &&
    selectedSummary &&
    !(selectedSummary.status || selectedSummary.amount || selectedSummary.dates.length)
      ? undefined
      : selectedSummary;
  const headerShown =
    look?.recordHeader &&
    (!look.summaryFields || !!(summary?.status || summary?.amount || summary?.dates.length));
  const asideShown =
    look?.formAside &&
    (!look.summaryFields ||
      !!(summary?.amount || summary?.dates.length || (!headerShown && summary?.status)));
  // With the summary in both places, each part stands in one (A 221): the status badge in the title
  // row, the amount and the dates beside the form.
  const figures = (place: "header" | "aside") => place === "aside" || !asideShown;
  const badge = (place: "header" | "aside") => place === "header" || !headerShown;
  const summaryOf = (place: "header" | "aside") =>
    summary
      ? `<RecordSummary
          ui={${n.ui}}
          app={app}
          row={row}${summary.status && badge(place) ? `\n          status="${summary.status.name}"` : ""}${summary.amount && figures(place) ? `\n          amount="${summary.amount.name}"` : ""}${summary.dates.length && figures(place) ? `\n          dates={${JSON.stringify(summary.dates.map((d) => d.name))}}` : ""}
          place="${place}"
        />`
      : "";
  if (summary) imports.set("#/kit/RecordSummary", ["RecordSummary"]);
  if (threads) imports.set("#/kit/Thread", ["Thread"]);
  if (inlines) imports.set("#/kit/InlineRows", ["InlineRows", "useRows"]);
  if (totals) imports.set("#/kit/format", [...(imports.get("#/kit/format") ?? []), "formatValue"]);
  // A copy opens the new record instead of reloading this one: it needs no router.
  // A record paid for (payments.md §3.3): its payments box, and Pay and Refund.
  const paid = ir.payments.some((p) => p.on === model.name);
  // The fields shown and not changed: those closed to its owner, and what it costs once it is paid.
  const cost = paid ? costFields(ir, model) : [];
  const fixedNow = !cost.length
    ? fixed.length
      ? `closed ? ${literal(fixed)} : undefined`
      : ""
    : fixed.length
      ? `[...(closed ? ${literal(fixed)} : []), ...(paid ? ${literal(cost)} : [])]`
      : `paid ? ${literal(cost)} : undefined`;
  const router = favorite || trash || threads || inlines || paid || offered.some((a) => !a.copy);
  // The record's own lines in the audit log (docs/design/logging.md §3.3), for administrators.
  const history = Boolean(auth && hasSignIn(auth) && !within);
  if (history)
    imports.set("#/kit/format", [
      ...(imports.get("#/kit/format") ?? []),
      "detailTexts",
      "whoText",
      "fieldTexts",
    ]);
  const keys = history && auth ? hasKeys(ir, auth) : false;
  // A page visitors open: what is empty and when it changed are not theirs to read.
  const visitors = Boolean(auth && hasSignIn(auth) && auth.public.pages.includes(page.id));
  // An "Add" link stands only where the list has one: rows edited in place do not (T5494).
  const gated = sections.some((s) => s.includes("allows(pageAccess["));
  // The related records whose page depends on who is looking (doorTo).
  const asked = ir.models.filter((m) =>
    sections.some((s) => new RegExp(`\\b${askedPage(m)}\\b`).test(s)),
  );
  const viewer =
    visitors ||
    contact ||
    favorite ||
    sided ||
    gated ||
    asked.length > 0 ||
    offered.length > 0 ||
    merges.length > 0 ||
    splits.length > 0;
  const buttons = [
    ...(reading ? [reading] : []),
    ...offered.map(
      (a) =>
        `{allows(${actionNames(a).access}, viewer${ownerArg(Boolean(auth && hasSignIn(auth)), model, n)}) && ${actionNames(a).fits}(row, viewer)${keeps && actionGivesUp(a, model) ? ` && !(closed && !${byRole(actionNames(a).access)})` : ""} && (
              ${actionButton(a, "row", page.route, t, ir)}
            )}`,
    ),
    ...merges.map(
      (a) => `{allows(${actionNames(a).access}, viewer) && (
              <MergeButton
                label=${attr(t.action(a))}${t.actionHelp(a) ? `\n                help=${attr(t.actionHelp(a) as string)}` : ""}
                concept="action:${a.name}"
                ui={${n.ui}}
                app={app}
                model=${attr(model.name)}
                mode={${actionNames(a).keep}}
                into={{ record: { id: row.id, title: String(${heading}) }, loadOptions: ${n.options} as never }}
                preview={(ids) => ${actionNames(a).previewFn}({ data: { ids } })}
                run={(ids, choices) => ${actionNames(a).call}({ data: { ids, choices } })}
                onDone={async (merged) => {${model.trash ? `\n                  const [other] = merged.others;\n                  if (merged.goes === "trash" && other) rememberTrashed(${JSON.stringify(model.name)}, other.id, other.title);` : ""}
                  await navigate({ to: ${JSON.stringify(join(page.route, "$id"))}, params: { id: String(merged.kept.id) } });
                }}
              />
            )}`,
    ),
    ...splits.map((a) => {
      const { list, child, titleKey } = splitList(ir, a);
      return `{allows(${actionNames(a).access}, viewer) && (
              <SplitButton
                label=${attr(t.action(a))}${t.actionHelp(a) ? `\n                help=${attr(t.actionHelp(a) as string)}` : ""}
                concept="action:${a.name}"
                model=${attr(model.name)}
                title={String(${heading})}
                plural={${names(child, t).ui}.pluralLabel}
                children={(row.${list.name} ?? []).map((item: { id: number } & Record<string, unknown>) => ({ id: item.id, title: String(item[${JSON.stringify(titleKey)}] ?? item.id) }))}
                run={(picked) => ${actionNames(a).call}({ data: { id: row.id, picked } })}
                onDone={(id) => navigate({ to: ${JSON.stringify(join(page.route, "$id"))}, params: { id: String(id) } })}
              />
            )}`;
    }),
    ...(favorite
      ? [`<SaveButton saved={saved} label={String(${heading})} onToggle={toggleSaved} />`]
      : []),
    // The record as a document (record-documents.md §4.2), printed from its own page.
    ...(document
      ? [
          `<Link to=${JSON.stringify(join(page.route, "$id/document"))} params={{ id: String(row.id) }} className={buttonVariants({ variant: "outline" })}>
              {w.document.open}
            </Link>`,
        ]
      : []),
  ];
  // The form's choices bring their own imports: a name they bring is not taken twice.
  const importLines = [...imports].flatMap(([module, fns]) => {
    const taken = [...new Set(fns)].filter((name) => !options?.names.includes(name)).sort();
    return taken.length ? [`import { ${taken.join(", ")} } from "${module}";`] : [];
  });
  return `${HEADER}import { createFileRoute, ${links || document ? "Link, " : ""}notFound, useNavigate${router ? ", useRouter" : ""}, useRouterState } from "@tanstack/react-router";
${
  // The contact block imports some of the same: each name once.
  history
    ? contact && page.contact?.to
      ? 'import { and, desc } from "drizzle-orm";\nimport { ' +
        (keys ? "apiKey, auditLog" : "auditLog") +
        ' } from "#/db/schema";\n'
      : `${contact ? "" : 'import { createServerFn } from "@tanstack/react-start";\n'}` +
        'import { and, desc, eq } from "drizzle-orm";\nimport { db } from "#/db";\nimport { ' +
        (keys ? "apiKey, auditLog, user" : "auditLog, user") +
        ' } from "#/db/schema";\n'
    : ""
}${history ? 'import { did } from "#/generated/activity.server";\n' : ""}import { app } from "#/generated/app";
import { ${asked.length || contact?.fn.includes("pageFor(") ? "pageAccess, pageFor" : "pageAccess"} } from "#/generated/pages";
${importLines.join("\n")}
${options ? `${options.imports.join("\n")}\n` : ""}${offered.length || merges.length || splits.length || gated ? `import { ${[...(offered.length && model.ownerKind === "address" ? ["addressOwner"] : []), "allows"].join(", ")} } from "#/kit/access";\n` : ""}import { guardPage } from "#/kit/page-guard";${sections.some((s) => s.includes("<AppLink ")) ? '\nimport { AppLink } from "#/kit/AppLink";' : ""}${offered.length ? '\nimport { ActionButton } from "#/kit/ActionButton";' : ""}
${history ? 'import { ActivityLog } from "#/kit/ActivityLog";\n' : ""}import { ${within ? "" : "BackTo, "}LastChange, PageHeader } from "#/kit/AppShell";
import { ModelForm } from "#/kit/ModelForm";
${paid ? `import { payRecord, refundPayment } from "#/generated/payments";\nimport { RecordPayments } from "#/kit/RecordPayments";\n` : ""}${buttons.length > 3 ? 'import { Overflow } from "#/kit/Overflow";\n' : ""}import { w } from "#/kit/words";
${history && !contact ? 'import { currentViewer } from "#/lib/viewer.server";\n' : ""}${tables || favorite ? `import { ${[...(tables ? ["ModelTable"] : []), ...(favorite ? ["SaveButton"] : [])].join(", ")} } from "#/kit/ModelTable";\n` : ""}${contact ? contact.imports : ""}
${contact ? contact.fn : ""}${
  history
    ? `/** The record's lines in the audit log, newest first: administrators only, nobody else. */
const getHistory = createServerFn()
  .validator((id: number) => id)
  .handler(async ({ data: id }) => {
    const viewer = await currentViewer();
    if (viewer?.role !== "admin") return null;
    const people = new Map(db.select({ id: user.id, name: user.name }).from(user).all().map((p) => [p.id, p.name]));${
      keys
        ? `
    // A key's lines name the key ("key:3" is the key made as "Uptime monitor").
    for (const k of db.select({ id: apiKey.id, name: apiKey.name }).from(apiKey).all())
      people.set(\`key:\${k.id}\`, w.keyNamed(k.name));`
        : ""
    }
    return db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.model, ${JSON.stringify(model.name)}), eq(auditLog.recordId, id)))
      .orderBy(desc(auditLog.id))
      .limit(50)
      .all()
      .map((r) => ({
        id: r.id,
        at: r.at,
        who: whoText(r.who, people),
        action: did(r.action),
        fields: fieldTexts(r.fields, ${n.ui}.fields),
        details: detailTexts(r.details, did, r.action),
      }));
  });

`
    : ""
}export const Route = createFileRoute(${JSON.stringify(join(page.route, "$id"))})({
${guard(`pageAccess[${JSON.stringify(page.id)}]`)}  // Never shown from an earlier visit's copy: a save or a delete sends the time of the row it shows,
  // and an older one is refused as changed since.
  gcTime: 0,
  loader: async ({ params }) => {
    const id = Number(params.id);
    if (!Number.isSafeInteger(id)) throw notFound();
    const found = await ${n.get}({ data: id });
    if (!found) throw notFound();
    ${options || rowOptions.length ? "// The choices are for whoever may change it: someone who only reads has the names in the record.\n    " : ""}return { ...found${options ? `, options: found.canWrite ? ${options.expr} : undefined` : ""}${rowOptions.length ? `, rowOptions: { ${rowOptions.join(", ")} }` : ""}${history ? ", history: await getHistory({ data: id })" : ""} };
  },
  head: ({ loaderData }) => {
    const row = loaderData?.row;
    return pageHead(${JSON.stringify(page.id)}, row ? String(${heading}) : undefined);
  },
  component: ${component},
});

function ${component}() {
  const { row, canWrite, canDelete${paid ? ", paid" : ""}${fixed.length ? ", closed" : ""}${keeps ? ", closedAt" : ""}${unsaid.length ? ", saysEmpty" : ""}${sections.some((s) => s.includes("canAdd?.")) ? ", canAdd" : ""}${model.review ? ", review" : ""}${trash ? ", trashed" : ""}${closers.length ? ", listsClosed" : ""}${sections.some((s) => s.includes("closed={closedRows.")) ? ", closedRows" : ""}${inClosed ? ", closedIn" : ""}${options ? ", options" : ""}${favorite ? ", saved" : ""}${history ? ", history" : ""}${rowOptions.length ? ", rowOptions" : ""}${paid ? ", payments" : ""} } = Route.useLoaderData();${viewer ? "\n  const { viewer } = Route.useRouteContext();" : ""}
  const navigate = useNavigate();${asked.map((m) => `\n  ${askPage(m)}`).join("")}${router ? "\n  const router = useRouter();" : ""}${inlines ? "\n  // What is written in the lines below, for the form to wait for.\n  const beside = useRows();" : ""}
  // A copy loaded on hover can be older than what is stored: Save and Delete wait for the fresh one.
  const fetching = useRouterState({ select: (s) => s.matches.some((m) => m.routeId === Route.id && Boolean(m.isFetching)) });
  const back = () => navigate({ to: ${JSON.stringify(page.route)} });${
    favorite
      ? `
  // The heart saves the record for the viewer; a visitor signs in first and comes back.
  const toggleSaved = async () => {
    if (!viewer) {
      await navigate({ to: "/sign-in", search: { redirect: location.pathname } });
      return;
    }
    await ${savedToggle(model)}({ data: row.id });
    await router.invalidate();
  };`
      : ""
  }
  return (
    <>${
      // The way back to the list (A 223); a data page has its own.
      within
        ? ""
        : `
      <BackTo to=${JSON.stringify(page.route)} title={${t.pageTitleOf(page.id)}} />`
    }
      ${
        buttons.length === 1 && favorite
          ? `<PageHeader
        title={${heading}}
        actions={${buttons[0]}}
      />`
          : buttons.length
            ? `<PageHeader
        title={${heading}}
        actions={
          ${buttons.length > 3 ? "<Overflow>" : "<>"}
            ${buttons.join("\n            ")}
          ${buttons.length > 3 ? "</Overflow>" : "</>"}
        }
      />`
            : `<PageHeader title={${heading}} />`
      }${
        headerShown && (figures("header") || summary?.status)
          ? `
      <div className="-mt-2 mb-6">
        ${summaryOf("header")}
      </div>`
          : ""
      }${
        // When it last changed (A 223), and by whom where its history may be read.
        history
          ? `
      ${visitors ? "{viewer && " : ""}<LastChange at={history?.[0]?.at ?? row.updatedAt} who={history?.[0]?.who} app={app} />${visitors ? "}" : ""}`
          : `
      ${visitors ? "{viewer && " : ""}<LastChange at={row.updatedAt} app={app} />${visitors ? "}" : ""}`
      }${
        paid
          ? `
      {payments && (
        <RecordPayments
          payments={payments}
          currency={app.currency}
          timeZone={app.timeZone}
          pay={(entry) => payRecord({ data: { entry, id: row.id } })}
          refund={(payment) => refundPayment({ data: payment })}
          changed={() => router.invalidate()}
        />
      )}`
          : ""
      }${
        model.review
          ? `
      <ReviewNotice notes={review} labels={${JSON.stringify(Object.fromEntries((model.review ?? []).map((f) => [f, t.field(model, model.fields.find((x) => x.name === f) as FieldIR).label ?? humanize(f)])))}} />`
          : ""
      }${
        combined
          ? `
      <CombineNotice key={row.id} model=${attr(model.name)} id={row.id} label={${n.ui}.label} />`
          : ""
      }${splits
        .map(
          (a) => `
      <SplitNotice
        key={\`\${row.id}-${a.name}\`}
        model=${attr(model.name)}
        id={row.id}${
          model.trash
            ? `
        onUndo={async () => {
          const undone = await ${actionNames(a).undoFn}({ data: row.id });
          await navigate({ to: ${JSON.stringify(join(page.route, "$id"))}, params: { id: String(undone.original) } });
          return undone;
        }}`
            : ""
        }
      />`,
        )
        .join("")}${
        trash
          ? `
      {trashed && (
        <TrashedBanner
          {...trashed}
          app={app}
          ui={${n.ui}}
          onRestore={async () => {
            await ${trashNames(model).restore}({ data: [row.id] });
            await router.invalidate();
          }}
        />
      )}`
          : ""
      }${
        model.window
          ? `
      {/* Outside its window, for those who keep it: what visitors see and when (show-window.md §5). */}
      {canWrite && windowBanner(row.windowFrom, row.windowUntil, app.timeZone) && (
        <p role="status" data-part="window-banner" className="mb-6 rounded-md border border-warning bg-warning/10 px-4 py-3 text-sm">
          {windowBanner(row.windowFrom, row.windowUntil, app.timeZone)}
        </p>
      )}`
          : ""
      }
${
  inClosed
    ? `      {closedIn && <p role="status" data-part="record-closed" className="mb-6 text-sm text-muted-foreground">{closedIn}</p>}
`
    : ""
}${
  paid
    ? `      {paid && canWrite && <p role="status" data-part="record-paid" className="mb-6 text-sm text-muted-foreground">{w.paidKept}</p>}
`
    : ""
}${sections
  .filter((_, i) => leading.has(i))
  .map((s) => `${s}\n`)
  .join("")}      ${
    asideShown
      ? `<div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_16rem]">
      `
      : ""
  }<ModelForm
        key={\`\${row.id}-\${new Date(row.updatedAt).getTime()}\`}${trash ? "\n        trash" : ""}
        ui={${n.ui}}
        app={app}
        schema={${n.schema}}${order}
        initial={row}
        readOnly={!canWrite}${visitors ? "\n        bare={!viewer}" : ""}${fixedNow ? `\n        fixed={${fixedNow}}` : ""}
        hold={fetching}${inlines ? "\n        rows={beside}" : ""}${!within && ux.pages[page.id]?.recordPictures ? `\n        pictures=${JSON.stringify(ux.pages[page.id]?.recordPictures)}` : ""}${tells.length ? `\n        tells={${JSON.stringify(tells)}}` : ""}
${options ? `        ${options.prop}\n` : ""}        submitLabel={w.saveChanges}
        onSubmit={async (values) => {
          await ${n.update}({ data: { id: row.id, values, seen: new Date(row.updatedAt).getTime() } });
          await back();
        }}
        onCancel={back}
        onDelete={
          canDelete
            ? async (together?: boolean) => {
                await ${n.remove}({ data: { id: row.id, together, seen: new Date(row.updatedAt).getTime() } });${trash ? `\n                rememberTrashed(${JSON.stringify(model.name)}, row.id, String(${heading}));` : ""}
                await back();
              }
            : undefined
        }${clearsOf(ir, model).deleted ? `\n        clears={() => ${n.cleared}({ data: [row.id] })}` : ""}
      />${
        asideShown
          ? `
        ${summaryOf("aside")}
      </div>`
          : ""
      }
${
  reserve
    ? `      <section className="mt-10 max-w-3xl">
        ${reserve}
      </section>
`
    : ""
}${
  cancelOwn
    ? `      <section className="mt-10 max-w-3xl">
        <CancelOwn id={row.id} load={${cancelNames(model).state}} cancel={${cancelNames(model).cancel}} />
      </section>
`
    : ""
}${
  keeps
    ? `      {closedAt && <PlaceClosed at={closedAt} timeZone={app.timeZone} />}
`
    : ""
}${contact ? `      ${contact.element}\n` : ""}${sections.filter((_, i) => !leading.has(i)).join("\n")}${
  history
    ? `
      {history && history.length > 0 && (
        <section className="mt-10 max-w-3xl">
          <h2 className="mb-3 text-lg">{w.history}</h2>
          <ActivityLog lines={history} app={app} />
        </section>
      )}`
    : ""
}
    </>
  );
}
`;
}

/**
 * Who a change tells, for the form to ask first (A 134): each mail on a change (of its `fields`;
 * without them, of any field) that goes to the records of one of the record's lists, with that
 * list's label. An empty `fields` tells the form any changed field counts.
 */
function changeTells(model: ModelIR, t: Texts, ir: SpecIR) {
  return ir.outgoing.flatMap((o) => {
    const r = o.recipient;
    if (o.to !== "mail" || r?.kind !== "list") return [];
    if (!("event" in o.when) || o.when.event !== "changed" || o.when.model !== model.name)
      return [];
    const list = model.fields.find((f) => f.name === r.list) as FieldIR;
    return [
      {
        fields: o.fields ?? [],
        list: r.list,
        label: t.field(model, list).label ?? humanize(r.list),
      },
    ];
  });
}

/**
 * "Contact the owner" (marketplace.md §2.4): a server function that mails the record's owner (or
 * the user a field names), with the record's title and link in the subject and the sender as
 * reply-to, limited like other writes; the recipient's address never leaves the server. With
 * `keep`, a copy is stored through that model's create rule, also when nobody can be mailed (if it
 * has all the sender wrote); the mail follows it (src/kit/contact.server.ts) by the outbox, with
 * the copy's own fields and link. With `keep` alone it mails nobody: the kept record is made as any
 * other, so the app's own outgoing entries tell of it.
 */
function contactParts(page: PageIR, model: ModelIR, t: Texts, ir: SpecIR, auth?: AuthIR) {
  const contact = page.contact as { to?: string; keep?: string; link?: string };
  const mails = contact.to !== undefined;
  const n = names(model, t);
  const own = t.section(page.id, "contact");
  const field = model.fields.find((f) => f.name === contact.to);
  const key = contact.to === "owner" ? ownerKey(model) : `${contact.to}Id`;
  const recipient = field
    ? (t.field(model, field).label ?? humanize(field.name)).toLowerCase()
    : "owner";
  const title = titleField(model);
  const keep = contact.keep ? modelNamed(ir, contact.keep) : undefined;
  const kn = keep ? names(keep, t) : undefined;
  // A kept copy: the keep model's name, email and message fields, and its one reference to this
  // page's model, which the server fills with the record (never from the request).
  const linkKey = contact.link ? `${contact.link}Id` : undefined;
  const sent = ["name", "email", "message"];
  // A copy without one of them cannot stand in for the mail: with nobody to mail, it is refused.
  const whole = keep && sent.every((f) => keep.fields.some((k) => k.name === f));
  // Fields of its own the sender fills: then the block asks the kept model's form, the landing
  // contact form's (ModelForm, by its rule), with the reference left out.
  const asks = keep ? keepAsks(keep, contact.link) : false;
  // What the mail says beside the message: the fields the sender filled in. Its link is the copy's
  // page, where it has one.
  const more =
    mails && keep && asks ? sendable(keep).filter((f) => asked(keep, contact.link)(f)) : [];
  // The address the mail gives: the copy's page, else this record's, that its recipient may open.
  const ways: string[] = [];
  let reading = false;
  const others = recordPages(model.name, ir).filter((p) => p !== page);
  const tried: [ModelIR, string, PageIR[]][] = [
    ...(keep ? [[keep, "kept", recordPages(keep.name, ir)] as [ModelIR, string, PageIR[]]] : []),
    [model, "row", [page, ...others]],
  ];
  for (const [of, record, pages] of tried) {
    const found =
      auth && hasSignIn(auth)
        ? new Set(auth.roles.map((r) => firstOpen(pages, auth, r.name)))
        : new Set(pages.slice(0, 1));
    const [first] = found;
    if (found.size > 1) {
      const from = of === model ? `, ${JSON.stringify(page.id)}` : "";
      ways.push(`at(pageFor(${JSON.stringify(of.name)}, reader${from}), ${record}.id)`);
      reading = true;
    } else if (first) {
      ways.push(pathTo(first.route, record));
      break;
    }
    if (found.size > 1 && !found.has(undefined)) break;
  }
  const way = reading || !ways.length ? [...ways, '"/"'].join(" ?? ") : ways[0];
  const kept = keep
    ? [
        ...(asks ? ["...fields"] : []),
        ...sent
          .filter((f) => keep.fields.some((k) => k.name === f))
          .map((f) => `${f}: sender.${f}`),
        ...(linkKey ? [`${linkKey}: row.id`] : []),
      ]
    : [];
  const limits =
    "name: z.string().trim().min(1).max(200), email: z.email().max(200), message: z.string().trim().min(1).max(2000)";
  // The submission's id, made by the form: no field is named so, since a field starts with a letter.
  const once = "_once: z.string().max(64).optional()";
  const validator =
    asks && kn
      ? `keptSchema${linkKey ? `.omit({ ${linkKey}: true })` : ""}.extend({ id: z.int(), ${once}, ${limits} })`
      : `z.object({ id: z.int(), ${once}, ${limits} })`;
  // Nobody in particular is written to: the block's own title says so.
  const titled = mails || own.title ? "" : "\n        title={w.contactUs}";
  const texts = (["title", "text", "button", "thanks"] as const)
    .filter((k) => own[k])
    .map((k) => `\n        ${k}=${attr(own[k] as string)}`)
    .join("");
  // Whom it mails, and the mail; with `keep` alone the outgoing entries do both.
  const reaches = mails
    ? `${
        contact.to === "owner" && model.ownerKind === "address"
          ? `    // The owner is the address itself (support-portal-path.md §2).
    const to = row.${key} ? { email: row.${key}${reading ? `, role: db.select({ role: user.role }).from(user).where(eq(user.email, row.${key}.trim().toLowerCase())).get()?.role` : ""} } : undefined;`
          : `    const recipient = ${contact.to === "owner" && creatorOwned(model) ? `${n.data}.ownerOf(viewer, row.id)` : `row.${key}`};
    const to = recipient ? db.select({ email: user.email${reading ? ", role: user.role" : ""} }).from(user).where(eq(user.id, recipient)).get() : undefined;`
      }
${whole ? "" : `    if (!to?.email) throw new Error(w.cannotBeReached(${JSON.stringify(recipient)}));\n`}`
    : "";
  const mail = mails
    ? `${
        reading
          ? `    // The mail's link is on a page its reader may open.
    const reader = to ? { id: "", name: "", email: to.email, role: to.role ?? ${JSON.stringify(auth?.defaultRole)} } : null;
    const at = (page: string | undefined, id: number) => page && \`\${page}\${id}\`;
`
          : ""
      }    const name = ${title === "id" ? `\`${templateText(n.label)} #\${row.id}\`` : `String(row.${title})`};
    // The record's address, or that of the copy that is kept.
    const mail = (path: string${more.length ? ", more: string" : ""}) => ({
      to: to?.email,
      replyTo: \`"\${sender.name.replace(/["\\\\<>\\r\\n]/g, "")}" <\${sender.email}>\`,
      subject: w.contactSubject(name),
      text: \`\${w.contactWrote(\`\${sender.name} (\${sender.email})\`, name)}\\n\\n\${sender.message}\\n\\n${more.length ? "${more}" : ""}\${process.env.BETTER_AUTH_URL ?? ""}\${path}\\n\`,
    });
`
    : "";
  return {
    imports: `import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";
${mails ? 'import { eq } from "drizzle-orm";\n' : ""}import { z } from "zod";
${mails ? 'import { db } from "#/db";\nimport { user } from "#/db/schema";\n' : ""}import { ${n.data} } from "#/generated/${kebab(model.name)}.server";
${kn && keep ? `import { ${kn.data} } from "#/generated/${kebab(keep.name)}.server";\n` : ""}${asks && kn ? `import { ${kn.ui} as keptUi } from "${kn.module}";\nimport { ${kn.schema} as keptSchema } from "${kn.module}.schema";\n` : ""}import { ContactOwner } from "#/kit/ContactOwner";
import { ${more.length ? "fieldLines, " : ""}${mails ? "mailOwner, " : ""}sendOnce } from "#/kit/contact.server";
import { writeAllowed } from "#/kit/limit";
${mails ? 'import { mailConfigured } from "#/kit/mail";\n' : ""}${mails && keep ? 'import { queueContact } from "#/kit/outgoing.server";\n' : ""}import { currentViewer } from "#/lib/viewer.server";
`,
    fn: `
/** A message about this ${inert(n.label.toLowerCase())} ${mails ? `to its ${inert(recipient)}, by mail; their address stays here` : "kept by the app"}. */
const contact${model.name} = createServerFn({ method: "POST" })
  .validator(${validator})
  .handler(async ({ data }) => {
    const viewer = await currentViewer();
    writeAllowed(viewer, getRequestHeaders());
    const row = await ${n.data}.get(viewer, data.id);
    if (!row) throw new Error(w.recordGone(${n.ui}.label));
${reaches}${asks ? "    const { id: _id, _once, ...fields } = data;\n" : ""}    const sender = viewer ? { name: viewer.name, email: viewer.email, message: data.message } : data;
${mail}    await sendOnce(data._once, [${JSON.stringify(page.id)}, row.id, viewer?.id, ${asks ? "{ ...fields, ...sender }" : "sender"}], async () => {${
      kn && keep
        ? `
      ${mails ? "const kept = " : ""}await ${kn.data}.create(viewer, { ${kept.join(", ")} });${
        mails
          ? `
      const about = { model: ${JSON.stringify(keep.name)}, record: kept.id };
      await mailOwner(viewer, mail(${way}${more.length ? `, fieldLines(keptUi, ${JSON.stringify(more.map((f) => f.name))}, kept, app)` : ""}), about, queueContact);`
          : ""
      }`
        : `
      await mailOwner(viewer, mail(${way}));`
    }
    });
    return { sent: true, kept: ${mails ? "!mailConfigured()" : "false"} };
  });

`,
    element: `<ContactOwner
        recipient=${JSON.stringify(recipient)}
        viewer={viewer}${titled}${texts}${
          asks
            ? `
        form={(sent, button, once) => (
          <ModelForm
            ui={keptUi}
            app={app}
            schema={keptSchema${linkKey ? `.omit({ ${linkKey}: true })` : ""}}${linkKey || keep?.window ? `\n            options={{ ${[...(linkKey ? [`${linkKey}: null`] : []), ...(keep?.window ? ["windowFrom: null", "windowUntil: null"] : [])].join(", ")} }}` : ""}
            preset={viewer ? { name: viewer.name, email: viewer.email } : undefined}
            ownDetails
            stickyActions={false}
            submitLabel={button}
            onSubmit={async (values) => sent((await contact${model.name}({ data: { ...values, id: row.id, _once: once } })).kept)}
          />
        )}`
            : `
        onSend={(values, once) => contact${model.name}({ data: { id: row.id, _once: once, ...values } })}`
        }
      />`,
  };
}

/**
 * Whether a contact block's kept model has fields of its own the sender fills (beyond name, email,
 * message and its reference to the record): the ones its form asks (not filled by the app).
 */
function keepAsks(keep: ModelIR, link: string | undefined): boolean {
  return keep.fields.some(asked(keep, link));
}

/** Whether a field of the kept model is one its form asks. */
const asked = (keep: ModelIR, link: string | undefined) => (f: FieldIR) =>
  !f.formula &&
  !f.byApp &&
  f.name !== link &&
  f.name !== keep.ownedBy &&
  !(f.type.kind === "relation" && f.type.many) &&
  !["name", "email", "message"].includes(f.name);

/** A record's path in the generated code. */
const pathTo = (route: string, record: string) =>
  `\`${route === "/" ? "" : route}/\${${record}.id}\``;
