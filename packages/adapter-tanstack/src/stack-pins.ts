import { sha256Hex } from "@smithable/core";
import { STACK_INSTALL_INPUTS } from "./stack.js";

type InstallInput = string | Readonly<Record<string, string>> | readonly string[];
type InstallInputs = Readonly<Record<keyof typeof STACK_INSTALL_INPUTS, InstallInput>>;

/** Stable across pin-map order and usable in the browser as well as the CLI. */
export function stackPinsHash(inputs: InstallInputs = STACK_INSTALL_INPUTS): string {
  const sections = (Object.keys(STACK_INSTALL_INPUTS) as (keyof InstallInputs)[]).sort();
  return sha256Hex(
    JSON.stringify(
      sections.map((name) => {
        const value = inputs[name];
        return [
          name,
          typeof value === "string"
            ? value
            : Array.isArray(value)
              ? [...new Set(value)].sort()
              : Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
        ];
      }),
    ),
  );
}

export const STACK_PINS_HASH = stackPinsHash();
