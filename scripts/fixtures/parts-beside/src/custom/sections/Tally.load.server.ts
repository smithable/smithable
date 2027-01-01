import type { Caller } from "#/generated/use/caller.server";

export async function load(caller: Caller | null) {
  return { signedIn: caller !== null };
}
