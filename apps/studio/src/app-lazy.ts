import { lazy } from "react";

// The Code window (its editor, CodeMirror) and the tour load when first shown, so No code
// starts without them (the main chunk under Vite's 500 kB, backlog A 64).
export const Code = lazy(() => import("./studio/Code").then((m) => ({ default: m.Code })));
export const LookEditorDialog = lazy(() => import("./LookEditorDialog"));
export const Guide = lazy(() => import("./GuideTour").then((m) => ({ default: m.Guide })));

/** How long a walk's line stays before the next stop: time to say it, or to read it. */
export const readingTime = (text: string) => 2500 + 350 * text.split(/\s+/).length;
