// Smithable app kit: the tools an assistant is offered (docs/design/assistant.md §3), as /mcp and
// the app's own panel both describe and check them.
import type { ModelAccess, Viewer } from "./access";
import { BadInput } from "./refusal";

export interface Tool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  /** Reading only, or changing what exists: assistants that ask their user go by these. */
  annotations?: { readOnlyHint: boolean; destructiveHint: boolean };
}

/** What a caller is offered: the tools, and the app's summary as the server's instructions. */
export interface Offer {
  summary: string;
  tools: Tool[];
}

/**
 * The tool, when the offer has it and the call names only the kinds and actions it offers this
 * caller (a narrow key is not told of the rest); otherwise a refusal that says what there is.
 */
export function offered(offer: Offer, name: string, args: Record<string, unknown>): Tool {
  const tool = offer.tools.find((t) => t.name === name);
  if (!tool) throw new BadInput(`There is no tool "${name}".`);
  const properties = tool.inputSchema.properties as Record<string, { enum?: unknown[] }>;
  for (const key of ["kind", "action"]) {
    const allowed = properties?.[key]?.enum;
    if (allowed && !allowed.includes(args[key]))
      throw new BadInput(`"${key}" is one of ${allowed.join(", ")}.`);
  }
  return tool;
}

/** How a number over records is asked for: which field, of which records. */
type Measured = { field?: string; where?: unknown; search?: string };
type How = "count" | "sum" | "average" | "smallest" | "largest";
type Row = { id: number };

/**
 * A kind of record as the tools use it: the same for every kind, whatever its fields are. Without
 * it a tool's kind is any of the app's, each with types of its own, and past some twenty kinds the
 * type check gives up on what they have in common (TS2590).
 */
export interface ToolKind {
  /** The kind's data functions, as its data module has them. */
  data: {
    get(viewer: Viewer | null, id: number): Promise<Row | null | undefined>;
    find(
      viewer: Viewer | null,
      options: { where?: unknown; search?: string; sort?: string; limit?: number; offset?: number },
    ): Promise<{ items: unknown[]; total: number }>;
    whyNone(viewer: Viewer | null, where: unknown): string | undefined;
    titles?(viewer: Viewer | null): string[];
    trash?(viewer: Viewer | null): Promise<(Row & { deletedAt: unknown })[]>;
    measure(viewer: Viewer | null, how: How, options: Measured): Promise<number | null>;
    measureBy(
      viewer: Viewer | null,
      how: How,
      by: string,
      options: Measured,
    ): Promise<{ value: unknown; title?: string; number: number | null }[]>;
    holder(viewer: Viewer | null, how: "smallest" | "largest", options: Measured): Promise<unknown>;
    /** The values are checked by fromApi, so their own type is not said here. */
    create(viewer: Viewer | null, values: never): Promise<object>;
    update(viewer: Viewer | null, id: number, values: never): Promise<object>;
    remove(viewer: Viewer | null, id: number, together?: boolean): Promise<void>;
  };
  // biome-ignore lint/suspicious/noExplicitAny: a row of any kind.
  toApi(row: Record<string, any>): Record<string, unknown>;
  fromApi(values: unknown, current?: Record<string, unknown>): Record<string, unknown>;
  /** The title field, or "$name" for a name of parts. */
  title: string;
  /** Each reference's title field. */
  refs: Record<string, string>;
  searched: string[];
  /** Its lists: the related kind and its reference back. */
  lists: Record<string, { kind: string; ref: string }>;
  label: string;
  named?(viewer: Viewer | null, text: string): { id: number; title: string }[];
}

/** A kind as Ask may change it, each change confirmed by the person. */
export interface ChangeKind extends ToolKind {
  /** Paid to be made, so made on its own page. */
  paid?: true;
  access: ModelAccess;
  /** The column that says whose a record is. */
  owner: string;
  whose?(viewer: Viewer | null, row: Record<string, unknown>): unknown;
  /** The kinds its references are to. */
  targets: Record<string, string>;
}
