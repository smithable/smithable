/** The audit log's words for what the sign-in code writes by itself (auth.ts writes them). */
export const SIGN_IN_LINES = {
  made: "account created",
  invited: "invitation accepted",
  refused: "sign-in refused",
  in: "signed in",
  out: "signed out",
} as const;

/**
 * The rows a sign-in to the preview writes by itself, nobody's work: an undo does not ask about
 * them (docs/design/undo-sign-in.md §2). As stored, beside the code that makes the tables
 * (authTables, AUDIT_TABLE) and tested against it. A table is one of them by its name and these
 * columns together; no model's table has such a name, since they are singular.
 */
export const SIGN_IN_ROWS = {
  session: { columns: ["id", "token", "user_id", "expires_at"] },
  account: { columns: ["id", "account_id", "provider_id", "user_id"] },
  verification: { columns: ["id", "identifier", "value", "expires_at"] },
  /** A new user is a sign-in's own; in one that was there, what a provider tells each time. */
  user: {
    columns: ["id", "email", "email_verified", "role"],
    told: ["name", "image", "email_verified", "updated_at"],
  },
  audit_log: {
    columns: ["id", "who", "action", "model"],
    lines: Object.values(SIGN_IN_LINES),
  },
};

export type SignInRows = typeof SIGN_IN_ROWS;
