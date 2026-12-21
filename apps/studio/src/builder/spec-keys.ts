import type { EditableFile } from "@smithable/core";
import { parse } from "yaml";
import type { Project } from "../api";
import type { Run } from "./ChangeForms";
import { choicesFor, operationFor, renameFor } from "./spec-form";

export const read = (text: string | undefined): unknown => {
  try {
    return text ? parse(text) : undefined;
  } catch {
    return undefined;
  }
};

export type Path = (string | number)[];

/** Writes one key: through its own operation when it has one, else editSpec with its path. */
const writeKey = (
  run: Run,
  file: EditableFile,
  path: Path,
  value: unknown,
  whole?: unknown,
  onRead?: (read: number) => void,
) => {
  const own = operationFor(file, path, value, whole);
  const [name, args] = own ?? [
    "editSpec",
    { file, path, value: value === undefined ? null : value },
  ];
  return onRead ? run(name, args, undefined, undefined, undefined, { onRead }) : run(name, args);
};

export const renamerOf = (run: Run, file: EditableFile) => (path: Path) => {
  const op = (to: string) => renameFor(file, path, to);
  return op(" ")
    ? (to: string) => run(...(op(to) as [string, Record<string, unknown>]))
    : undefined;
};

export const choicesOf = (files: Project["files"], file: EditableFile) => {
  const spec = read(files.spec);
  return (path: Path) => choicesFor(file, path, spec);
};

export { writeKey };
