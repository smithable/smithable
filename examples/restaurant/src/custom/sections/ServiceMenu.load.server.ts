import type { Caller } from "#/generated/use/caller.server";
import { todaysMenu } from "./todays-menu.server";

export async function load(caller: Caller | null) {
  return todaysMenu(caller).catch(() => undefined);
}
