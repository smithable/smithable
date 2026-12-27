import { expect, test } from "vitest";
import { TRY_ONS } from "./studio-routes-op.js";

// What Look writes at once is a change Cancel can take back (T4298): the studio route returns its
// change and revision only for these operations.
test("every write Look makes inside its session is a try-on", () => {
  for (const op of [
    "setTheme",
    "resetThemeOverride",
    "setSiteHeader",
    "setBuiltWith",
    "setMenuLayout",
    "setChrome",
    "setMenuActive",
    "setMenuPlacement",
    "setMenuTone",
    "setAppLook",
    "addTheme",
    "removeLookOverride",
  ])
    expect(TRY_ONS).toContain(op);
});
