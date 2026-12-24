// Smithable app kit: a sound on a record, chosen as a document is and played on its page. It is
// stored as one too (src/kit/FileInput.tsx, src/kit/uploads.ts), and the browser's own player takes
// it from the record's address, so it is heard exactly by whoever may read the record.
import { FileInput, type FileValue } from "./FileInput";
import { versioned } from "./file-address";
import { fileSize } from "./format";
import type { FieldControlProps } from "./model";
import { w } from "./words";

/** The sounds the server takes, by name (it reads the kind from the first bytes). */
const ACCEPT = ".mp3,.m4a,.ogg,.oga,.opus";

/** Whether a stored file is a sound: a field that once held documents may still hold one. */
const isSound = (value: { file?: string }) => /\.(mp3|m4a|ogg)$/.test(value.file ?? "");

/** The player: it reads only the length until it is started, and stops the page's other sounds. */
function Player({ value, href }: { value: Partial<FileValue>; href: string }) {
  return (
    // biome-ignore lint/a11y/useMediaCaption: a person's own sound; no captions are stored with it.
    <audio
      controls
      preload="metadata"
      src={versioned(href, value)}
      aria-label={value.name}
      className="w-full max-w-md"
      onPlay={(e) => {
        for (const other of document.querySelectorAll("audio"))
          if (other !== e.currentTarget) other.pause();
      }}
    />
  );
}

/** A stored sound as a reader has it: the player, the file as a link, and whether an AI made it. */
export function Sound({ value, href }: { value: Partial<FileValue>; href: string }) {
  return (
    <div data-part="sound" className="space-y-1">
      {isSound(value) && <Player value={value} href={href} />}
      <p>
        <a href={versioned(href, value)} className="underline underline-offset-4">
          {value.name}
        </a>{" "}
        <span className="text-muted-foreground">{fileSize(Number(value.size ?? 0))}</span>
        {value.generated && <span className="text-muted-foreground"> · {w.aiGenerated}</span>}
      </p>
    </div>
  );
}

/** The sound input for one field of `model`, bound for the form's `input` hook. */
export function bindSound(model: string, field: string) {
  return (props: FieldControlProps) => <SoundInput {...props} model={model} field={field} />;
}

function SoundInput(props: FieldControlProps & { model: string; field: string }) {
  const { id, value, onChange } = props;
  const current = value ? (JSON.parse(value) as FileValue) : undefined;
  return (
    <div className="space-y-2">
      <FileInput
        {...props}
        accept={ACCEPT}
        choose={w.chooseSound}
        player={(sound, href) => (isSound(sound) ? <Player value={sound} href={href} /> : null)}
      />
      {current && (
        <label htmlFor={`${id}-generated`} className="flex items-center gap-2 text-sm">
          <input
            id={`${id}-generated`}
            type="checkbox"
            checked={current.generated === true}
            onChange={(e) => {
              const { generated: _was, ...sound } = current;
              onChange(JSON.stringify(e.target.checked ? { ...sound, generated: true } : sound));
            }}
          />
          {w.aiGenerated}
        </label>
      )}
      <p className="text-sm text-muted-foreground">{w.soundAsItIs}</p>
    </div>
  );
}
