import { kebab } from "@smithable/core";
import {
  actionInputModule,
  actionModule,
  actionStub,
  customActionServer,
  standardActionModule,
  standardActionServer,
  withEarlierNames,
} from "../../actions.js";
import { examplesTest } from "../../examples.js";
import { mergeActionModule, mergeActionServer } from "../../merge.js";
import { linkedModels } from "../../outgoing.js";
import type { SectionGenerator } from "../../shared.js";
import { splitActionModule, splitActionServer } from "../../split.js";
import { custom, generated } from "../file.js";

export const actions: SectionGenerator = {
  files: ({ ir, t, auth, options }) => {
    // The models whose records may hold links: a merge or split that trashes one ends them.
    const sending = linkedModels(ir, options.content);
    // The spec says it too: the first run is the one that writes such a page's file.
    const own = options.customPages?.length || ir.pages.some((p) => p.pattern.kind === "custom");
    const named = (module: string) => (own ? withEarlierNames(module) : module);
    // A standard action is generated whole; a custom one gets a stub to implement, once.
    return ir.actions.flatMap((action) =>
      action.custom
        ? [
            generated(
              `src/generated/actions/${kebab(action.name)}.ts`,
              named(actionModule(action, ir, auth, t)),
            ),
            generated(
              `src/generated/actions/${kebab(action.name)}.input.ts`,
              actionInputModule(action),
            ),
            generated(
              `src/generated/actions/${kebab(action.name)}.server.ts`,
              customActionServer(action, ir, t, auth),
            ),
            custom(`src/custom/actions/${kebab(action.name)}.ts`, actionStub(action)),
            // Its examples, as the test the app runs its code by (intents.md §6).
            ...(action.examples?.length
              ? [
                  generated(
                    `src/generated/actions/${kebab(action.name)}.test.ts`,
                    examplesTest(action, ir, auth) as string,
                  ),
                ]
              : []),
          ]
        : action.split
          ? [
              generated(
                `src/generated/actions/${kebab(action.name)}.ts`,
                named(splitActionModule(action, ir, auth, t)),
              ),
              generated(
                `src/generated/actions/${kebab(action.name)}.server.ts`,
                splitActionServer(action, ir, auth, t, sending),
              ),
            ]
          : action.merge
            ? [
                generated(
                  `src/generated/actions/${kebab(action.name)}.ts`,
                  named(mergeActionModule(action, ir, auth, t)),
                ),
                generated(
                  `src/generated/actions/${kebab(action.name)}.server.ts`,
                  mergeActionServer(action, ir, auth, t, sending),
                ),
              ]
            : [
                generated(
                  `src/generated/actions/${kebab(action.name)}.ts`,
                  named(standardActionModule(action, ir, auth, t)),
                ),
                generated(
                  `src/generated/actions/${kebab(action.name)}.server.ts`,
                  standardActionServer(action, ir, auth, t),
                ),
              ],
    );
  },
};
