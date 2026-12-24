/**
 * What `backup` and `restore` refuse before any data is read or written: an option that the form of
 * the command asked for does not use would otherwise be dropped, and more or other data than was
 * named would be saved or replaced.
 */
type Values = Record<string, unknown>;

const given = (values: Values, options: string[]) =>
  options.filter((option) => values[option] !== undefined && values[option] !== false);

/** An option with nothing after it, as `--container "$NAME"` with no NAME, is not one left out. */
const empty = (values: Values, options: string[]) =>
  options
    .filter((option) => typeof values[option] === "string" && !(values[option] as string).trim())
    .map((option) => `--${option} is empty: give it a value, or leave it out.`)[0];

/** The names in a list like "Customer,Order". */
export const namesIn = (list: string | undefined): string[] | undefined =>
  list
    ?.split(",")
    .map((name) => name.trim())
    .filter(Boolean);

export function backupMisuse(values: Values): string | undefined {
  const none = empty(values, ["to", "container", "data"]);
  if (none) return none;
  if (values.container === undefined) return undefined;
  if (values.continuous)
    return "backup --continuous streams a data folder: name it with --data, not --container.";
  if (values.data !== undefined)
    return "backup takes --container or --data, not both: a container's data is in its own volume.";
  return undefined;
}

export function restoreMisuse(values: Values): string | undefined {
  const lists = ["bring-back", "undo-changes"];
  const none = empty(values, ["from", "backup", "container", "at", "data", ...lists]);
  if (none) return none;
  const wrong = given(
    values,
    values.at === undefined ? [...lists, "data", "yes"] : ["backup", "container"],
  ).map((option) => `--${option}`);
  if (wrong.length)
    return values.at === undefined
      ? `${wrong.join(" and ")} only go${wrong.length > 1 ? "" : "es"} with --at <time>. Without it restore puts a whole backup in the place of all data. Nothing was replaced.`
      : `${wrong.join(" and ")} do${wrong.length > 1 ? "" : "es"} not go with --at, which reads a stream of backup --continuous and writes into the data folder of --data. Nothing was written.`;
  for (const option of lists)
    if (namesIn(values[option] as string | undefined)?.length === 0)
      return `--${option} names no kind of record: give names like Customer,Order.`;
  return undefined;
}
