/**
 * What an undo's answer adds when people who signed in to the preview since the change are signed
 * out by it (docs/design/undo-sign-in.md §3), after a space; nothing for none. The CLI and Studio say
 * the same, and Studio adds the counts of several undos up.
 */
export const signInsGoneText = (gone: number | undefined): string =>
  gone
    ? ` ${gone === 1 ? "1 sign-in since the change is" : `${gone} sign-ins since the change are`} gone. Sign in to the preview again.`
    : "";
