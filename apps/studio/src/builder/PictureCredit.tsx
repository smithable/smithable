// A licensed picture's credit: each record's line, then who made it and where it is from.
import type { Credits } from "./picture-suggestions";

const link = (words: string, url: string | undefined) =>
  url ? (
    <a href={url} target="_blank" rel="noreferrer" className="underline">
      {words}
    </a>
  ) : (
    words
  );

export function PictureCredit({ of, label }: { of: Credits; label?: string }) {
  return (
    <p className="text-xs text-quiet" data-picture-credit>
      {label && `${label}: `}
      {of.credits.map((line, at) => (
        <span key={line.text}>
          {at > 0 && " · "}
          {link(line.text, line.url)}
        </span>
      ))}
      {of.author && <> · {of.author}</>}
      {of.sourceUrl && <> · {link("Source", of.sourceUrl)}</>}
    </p>
  );
}
