import type { AuthIR, SpecIR } from "@smithable/core";

export interface PhraseOperation {
  op: string;
  args: Record<string, unknown>;
}

export interface Scope {
  ir: SpecIR;
  roles: string[];
  /** smithable.auth.yml, when the caller has it (sign-up requests need it). */
  auth?: AuthIR;
  /** The sample users' names, as samples/people.yml has them. */
  people?: string[];
  /** The request as typed, for words kept as they were written (a persona). */
  said?: string;
}

export interface Rule {
  name: string;
  /**
   * Operations; undefined when the wording is not this rule's; null when it is, but a name in it
   * does not resolve (a model reads it); a refusal when it was read and cannot be done as asked.
   */
  match(text: string, scope: Scope): PhraseOperation[] | { refusal: string } | undefined | null;
}
