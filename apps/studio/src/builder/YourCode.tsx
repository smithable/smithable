// The owner's own code, each file with what it is (already-tested.md §7), as `smithable own --list`
// writes it. Paths only, never a file's content; a link to the editor where the project is on the
// person's own computer.
import { useEffect, useState } from "react";
import { api, type OwnCodeList } from "../api";
import { editorLink } from "./EntryTools";

export function YourCode({ dir, changed }: { dir?: string; changed?: unknown }) {
  const [list, setList] = useState<OwnCodeList | { error: string }>();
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
  const file = (path: string, link: boolean) => (
    <span className="flex flex-wrap items-baseline gap-2">
      <code className="break-all rounded bg-panel px-1">{path}</code>
      {dir && !link && (
        <a href={editorLink(dir, path)} className="text-accent underline">
          Open in your editor
        </a>
      )}
    </span>
  );
  return (
    <div data-part="your-code" className="space-y-3 text-sm">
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
                      <li key={path}>{file(path, false)}</li>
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
