// What the app's own code (src/custom/) may import: the approved surface
// (docs/design/custom-code-surface.md §2). One list, as data: the check in the CLI holds code to
// it, and the README of the app and the instructions of a coder and of MCP's clients say it. What
// is not here is Smithable's own and may change in any version. A name is added with a test that
// names it; one is taken away over two releases of the stack profile (§6).
import {
  type ActionIR,
  type ContentIR,
  emptyContent,
  kebab,
  type ModelIR,
  pascal,
  type SpecIR,
} from "@smithable/core";
import { actionNames } from "./actions/inputs.js";
import { names, texts } from "./shared.js";
import { hasTimerSteps } from "./timer-steps.js";
import { useModule } from "./use.js";

export interface SurfaceEntry {
  /** What it is for, as a heading. */
  group: string;
  /**
   * The module, as an import names it. `<model>`, `<action>` and `<query>` stand for one
   * of the app's own, in the module and in the names; `*` for any file of the folder.
   */
  module: string;
  /** What may be taken from it; everything it exports when left out. */
  names?: readonly string[];
  /** Only for a test. */
  test?: true;
  /** Only for a page or a section of one's own, which a person presses something in. */
  drawn?: true;
  /** When an app has it, where not every app does. */
  when?: string;
  /** The tests of this repository that name its functions (§6); a library's own have none. */
  covered?: readonly string[];
}

const RECORDS = "Records, as the person asking may read and change them";
const TIMER_WORK = "#/kit/timer-work.server";
const ASKING = "Who is asking, and where";
const POINTS = "The types of what your code is given";
const TELLING = "Telling people and services";
const DRAWING = "Drawing";
const LIBRARIES = "Libraries";
const STARTING = "In a page or a section of your own only: starting an action";
const TESTS = "In a test only";

const generator = (file: string) => `packages/adapter-tanstack/src/${file}`;
const cli = (file: string) => `packages/cli/src/${file}`;
const app = (file: string) => `scripts/fixtures/custom-code/src/custom/${file}`;

export const SURFACE: readonly SurfaceEntry[] = [
  {
    group: RECORDS,
    module: "#/generated/use/<model>.server",
    names: ["<records>", "<Model>Record", "<Model>Values", "<Model>Where", "<Model>Sort"],
    covered: [app("custom-code.test.ts")],
  },
  {
    group: RECORDS,
    module: "#/generated/use/together.server",
    names: ["together", "Use", "Claim"],
    covered: [app("together.test.ts")],
  },
  {
    group: RECORDS,
    module: TIMER_WORK,
    names: ["step"],
    when: "in an app with a clock timer that runs a custom action",
    covered: [cli("surface-check.test.ts")],
  },
  {
    group: ASKING,
    module: "#/generated/use/caller.server",
    names: ["currentCaller", "Caller"],
    covered: [app("custom-code.test.ts")],
  },
  {
    group: ASKING,
    module: "#/kit/page-guard",
    names: ["guardPage"],
    covered: [generator("closed-pages.test.ts")],
  },
  {
    group: ASKING,
    module: "#/generated/pages",
    names: ["pageAccess"],
    covered: [generator("closed-pages.test.ts")],
  },
  {
    group: ASKING,
    module: "#/generated/app",
    names: ["app"],
    covered: [generator("generate.test.ts")],
  },
  {
    group: ASKING,
    module: "#/kit/words",
    names: ["language"],
    covered: [generator("kit-surface.test.ts")],
  },
  {
    group: ASKING,
    module: "#/kit/now",
    names: ["now"],
    covered: [cli("scenario-clock-runtime.test.ts")],
  },
  {
    group: POINTS,
    module: "#/generated/hooks",
    names: ["Hooks", "Hook", "Rows"],
    covered: [generator("hooks.test.ts")],
  },
  {
    group: POINTS,
    module: "#/generated/actions/<action>",
    names: ["<Action>Input", "<Action>Output", "<Action>Touches"],
  },
  { group: POINTS, module: "#/generated/queries/<query>", names: ["<Query>Rows"] },
  {
    group: POINTS,
    module: "#/generated/custom",
    names: ["CustomPageProps", "CustomSectionProps"],
  },
  {
    group: POINTS,
    module: "#/generated/custom",
    names: ["PageInput", "SectionInput"],
    when: "once a page or a section of your own has an `input`",
    covered: [generator("page-input.test.ts")],
  },
  {
    group: TELLING,
    module: "#/kit/tell.server",
    names: ["tell", "tellMail"],
    when: "once the app has an entry under outgoing",
    covered: [generator("outgoing.test.ts"), app("tell.test.ts")],
  },
  {
    group: TELLING,
    module: "#/kit/mail",
    names: ["sendMail", "Mail"],
    covered: [generator("mail.test.ts")],
  },
  {
    group: DRAWING,
    module: "#/kit/AppShell",
    names: ["PageHeader"],
    covered: [generator("custom-parts.test.ts")],
  },
  {
    group: DRAWING,
    module: "#/kit/Landing",
    names: ["Section", "Hero", "TextSection", "MediaText", "RecordCards", "LandingLink"],
    when: "in an app with a landing page",
    covered: [
      generator("page-sections.test.ts"),
      generator("visual-extension.test.ts"),
      generator("landing-loader.test.ts"),
    ],
  },
  {
    group: DRAWING,
    module: "#/kit/AiMark",
    names: ["AiMarked", "PictureKind"],
    covered: [generator("ai-mark.test.ts")],
  },
  {
    group: DRAWING,
    module: "#/kit/SearchBox",
    names: ["SearchBox"],
    when: "in an app with a searched list, or a page or a section that has an `input`",
    covered: [generator("page-input.test.ts")],
  },
  {
    group: DRAWING,
    module: "#/kit/AppLink",
    names: ["AppLink"],
    covered: [cli("contact-href-runtime.test.ts")],
  },
  {
    group: DRAWING,
    module: "#/kit/ModelTable",
    names: ["SaveButton"],
    covered: [generator("pictures.test.ts")],
  },
  {
    group: DRAWING,
    module: "#/kit/contact-href",
    names: ["contactHref"],
    covered: [cli("contact-href-runtime.test.ts")],
  },
  {
    group: DRAWING,
    module: "#/kit/format",
    names: [
      "compactText",
      "dayText",
      "fileSize",
      "instantText",
      "moneyText",
      "nameOf",
      "numberText",
      "percentText",
      "shortWhen",
      "titleOf",
    ],
    covered: [
      generator("formats.test.ts"),
      generator("names.test.ts"),
      generator("kit-surface.test.ts"),
    ],
  },
  {
    group: DRAWING,
    module: "#/kit/time-text",
    names: ["clockText", "dateText", "shownZone", "wallClock", "whenAt", "whenOf", "When"],
    covered: [generator("kit-surface.test.ts")],
  },
  {
    group: DRAWING,
    module: "#/kit/zoned",
    names: ["dayAfter", "instantOf", "isoIn", "wallTime"],
    covered: [
      generator("zoned.test.ts"),
      generator("csv.test.ts"),
      generator("kit-surface.test.ts"),
    ],
  },
  { group: DRAWING, module: "#/components/ui/*" },
  {
    group: STARTING,
    module: "#/generated/actions/<action>",
    names: ["<action>_action"],
    drawn: true,
    covered: [app("page-actions.test.ts")],
  },
  { group: LIBRARIES, module: "react" },
  {
    group: LIBRARIES,
    module: "@tanstack/react-router",
    names: [
      "Link",
      "getRouteApi",
      "useBlocker",
      "useCanGoBack",
      "useLocation",
      "useNavigate",
      "useParams",
      "useRouter",
      "useRouterState",
      "useSearch",
    ],
  },
  { group: LIBRARIES, module: "zod" },
  { group: TESTS, module: "vitest", test: true },
  {
    group: TESTS,
    module: "#/kit/testing",
    names: ["caller"],
    test: true,
    covered: [app("custom-code.test.ts")],
  },
  {
    group: TESTS,
    module: "#/kit/mail",
    names: ["outbox"],
    test: true,
    covered: [generator("mail.test.ts")],
  },
];

/** A module of the surface as one app has it: its names spelled out. */
export interface SurfaceModule {
  module: string;
  names?: readonly string[];
  test?: true;
  drawn?: true;
}

const forModel = (model: ModelIR, records: string) => (name: string) =>
  name === "<records>" ? records : name.replace("<Model>", model.name);

/** The surface of one app: an entry for each of its models, actions and queries. */
export function surfaceOf(ir: SpecIR, content: ContentIR = emptyContent()): SurfaceModule[] {
  const t = texts(content);
  const actionTypes = (action: ActionIR) => {
    const a = actionNames(action);
    return [a.inputType, a.outputType, ...(action.custom && action.touches ? [a.touches] : [])];
  };
  return SURFACE.flatMap(({ module, names: given, test, drawn }): SurfaceModule[] => {
    if (module === TIMER_WORK && !hasTimerSteps(ir)) return [];
    const more = test ? { test } : {};
    if (given?.includes("PageInput")) {
      const names = [
        ...(ir.pages.some((p) => p.input?.length) ? ["PageInput"] : []),
        ...(ir.pages.some((p) => p.sections.some((s) => s.input?.length)) ? ["SectionInput"] : []),
      ];
      return names.length ? [{ module, names }] : [];
    }
    if (module.includes("<model>"))
      return ir.models.map((model) => ({
        module: useModule(model),
        names: given?.map(forModel(model, names(model, t).tableKey)) ?? [],
      }));
    // A standard action's function is its own button's: it takes what that kind of action asks, and
    // some ask a question first. What a page needs of it is a custom action's few lines.
    if (drawn)
      return ir.actions
        .filter((action) => action.custom)
        .map((action) => ({
          module: module.replace("<action>", kebab(action.name)),
          names: [actionNames(action).call],
          drawn,
        }));
    if (module.includes("<action>"))
      return ir.actions.map((action) => ({
        module: module.replace("<action>", kebab(action.name)),
        // A standard action's code is all generated: nothing of it is given to custom code.
        names: action.custom ? actionTypes(action) : [],
      }));
    if (module.includes("<query>"))
      return ir.queries.map((query) => ({
        module: module.replace("<query>", kebab(query.name)),
        names: given?.map((n) => n.replace("<Query>", pascal(query.name))) ?? [],
      }));
    return [{ module, ...(given ? { names: given } : {}), ...more }];
  });
}

/** The model a table or a data module is, for what a use of it is replaced with. */
export function modelOfTable(ir: SpecIR, content: ContentIR | undefined, table: string) {
  const t = texts(content ?? emptyContent());
  const model = ir.models.find((m) => names(m, t).tableKey === table);
  return model && useModule(model);
}

/** The use module of the model whose generated files are `#/generated/<file>`. */
export function modelOfFile(ir: SpecIR, file: string): string | undefined {
  const model = ir.models.find((m) => kebab(m.name) === file.split(".")[0]);
  return model && useModule(model);
}

/** The list in words, one line for each module, under its group. */
export function surfaceText(packages: readonly string[] = []): string {
  const groups = [...new Set(SURFACE.map((e) => e.group))];
  const line = ({ module, names: given, when }: SurfaceEntry) =>
    `- \`${module}\`${when ? ` (${when})` : ""}${given ? `: ${given.map((n) => `\`${n}\``).join(", ")}` : ""}`;
  return groups
    .map((group) => {
      const lines = SURFACE.filter((e) => e.group === group).map(line);
      if (group === LIBRARIES) lines.push(...packages.map((name) => `- \`${name}\``));
      return `${group}:\n\n${lines.join("\n")}\n`;
    })
    .join("\n");
}
