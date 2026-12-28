import type { ManualView, SlotContent, WindowId } from "./windows";

/** The windows a slot holds (the view with No code and Code: the one it shows, chosen by the caller). */
export const windowsIn = (content: SlotContent, manual: ManualView = "nocode"): WindowId[] =>
  content === "smith+changes" ? ["smith", "changes"] : content === "manual" ? [manual] : [content];

/** A slot's grid area. */
export const area = (slot: number | undefined) => (slot === undefined ? undefined : "abcdef"[slot]);
