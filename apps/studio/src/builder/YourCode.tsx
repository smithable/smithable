// The owner's own code, each file with what it is, as `smithable own --list` writes it. Shown with
// Code mode on or off, since where the owner's code is must always be seen. Paths only, never a
// file's content; with Code mode on and the project on the person's own computer, a path opens it
// in their editor.
import { useEffect, useState } from "react";
import { api, type OwnCodeList } from "../api";
import { useCodeModeOn } from "../code-jump";
import { editorLink } from "./EntryTools";

export function YourCode({ dir, changed }: { dir?: string; changed?: unknown }) {
  const [list, setList] = useState<OwnCodeList | { error: string }>();
  const codeMode = useCodeModeOn();
  // biome-ignore lint/correctness/useExhaustiveDependencies: changed is the signal, not an input
  useEffect(() => {
    let current = true;
    api.ownCode().then(
      (found) => current && setList(found),
      (e: unknown) => current && setList({ error: e instanceof Error ? e.message : String(e) }),
    );
    return () => {
      current = false;
    };
  }, [changed]);
  if (!list) return <p className="text-sm text-quiet">Reading…</p>;
  if ("error" in list) return <p className="text-sm text-quiet">{list.error}</p>;
  const editor = codeMode ? dir : undefined;
  const file = (path: string, link: boolean) => {
    const name = <code className="break-all rounded bg-panel px-1">{path}</code>;
    return editor && !link ? (
      <a href={editorLink(editor, path)} className="text-accent underline">
        {name}
      </a>
    ) : (
      name
    );
  };
  return (
    <div data-part="your-code" className="space-y-3 text-sm">
      {editor && list.groups.some((g) => g.kind !== "link") && (
        <p className="text-xs text-muted">Open a file in your editor by its name.</p>
      )}
      {list.groups.map(({ kind, title, note, files }) => (
        <section key={kind} data-kind={kind} className="space-y-1">
          <h3 className="font-medium">{title}</h3>
          <ul className="space-y-1 text-xs">
            {files.map((f) => (
              <li key={f.path}>
                {file(f.path, kind === "link")}
                {f.with.length > 0 && (
                  <ul className="mt-1 space-y-1 pl-4">
                    {f.with.map((path) => (
                      <li key={path}>{file(path, kind === "link")}</li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ul>
          {note && <p className="text-xs text-muted">{note}</p>}
        </section>
      ))}
      {list.packages.length > 0 && (
        <p data-kind="packages" className="break-words">
          Packages you added: {list.packages.join(", ")}
        </p>
      )}
      {list.unknown.map((line) => (
        <p key={line} className="text-muted">
          {line}
        </p>
      ))}
      {list.none && <p>{list.none}</p>}
    </div>
  );
}
