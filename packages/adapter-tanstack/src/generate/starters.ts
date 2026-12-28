import { hooksStub } from "../hooks.js";

/** The files the project gets once, as Smithable writes them: fixed text, the same in every app. */
export const starterSources = (): Record<string, string> => ({
  "src/custom/styles.css": CUSTOM_STYLES,
  "src/custom/hooks.ts": hooksStub(),
});
/** src/custom/styles.css as it starts: a comment and nothing that changes the app. */
export const CUSTOM_STYLES = `/* Your own styles for this app. This file is never overwritten.
   Style the kit's parts through their data-* hooks (listed in the README) and the theme's
   variables, for example:

   [data-kit="model-form"] [data-part="actions"] { justify-content: flex-start; }
   [data-page="home"] [data-section="hero"] { min-height: 70vh; }
*/
`;
