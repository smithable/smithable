# Importing a file that lies in the project's folder (design)

Status: 2026-12-25, a proposal. No code yet.

[The import page](../site/import.md) says `smithable import Order orders.csv --dry-run`, then the
same without `--dry-run`. With `orders.csv` in the project's folder both are refused: "Commit or
discard these changes first, so the operation can be undone on its own: ?? orders.csv". A person is
told to commit their customer list to Git, or to delete it.

Done when the documented commands work in a fresh project, the dry run and the real one, the import
can be undone with the file still there, and the file is in no commit.

## 1. What stands in the way

The refusal is one line, but the file would be at risk if only that line let it through. Each of
these works on the whole folder (`packages/cli/src`):

| Where | What it does with an untracked file |
| - | - |
| `uncommittedRefusal`, `beginOp` (git.ts, op-recovery.ts) | refuses; **so does `undo`**, and every later change while the file lies there |
| `ensureRepository` | the first commit of a new history takes every file |
| `undo` with a migration of its own | `git add -A`, then a commit |
| `keepFailed`, `keepTree` | keeps a failed change's files in a commit on a ref of its own |
| `discardChanges` | `git clean -fdq` **deletes** it when the change fails, or was cut off |

An operation's own commit is safe as it is: it takes the files the operation wrote
(`commitWritten`). The rows' own copy, which redo reads, is under `data/.smithable/imports/`.

All five leave alone what Git ignores: `status`, `add -A` and `ls-files --exclude-standard` do not
see such a file, and `clean` without `-x` does not delete it. That is why
`smithable import Order data/orders.csv` works today: a project's `.gitignore` names `data`.

## 2. A dry run asks nothing

A dry run writes nothing, so there is nothing to undo. `importRecords` with `dryRun` skips the
refusal of uncommitted changes, whatever they are, and starts no history in a folder without one. It
answers for the files as they are on disk. Other operations' dry runs are left as they are.

## 3. A real import sets the file aside

**The file named in the command is ignored by this copy of the repository for as long as its
content is what was imported.** Two things are written, both in the repository's own folder, which
is never committed or pushed:

- a line in `.git/info/exclude`, for that one path from the root (`/orders.csv`, with Git's pattern
  characters escaped);
- a record in `.git/smithable-import-files.json`: the path, and the SHA-256 of the bytes that were
  read.

The command reads the file once. The hash and the rows come from the same bytes.

**The name alone never decides.** Before a change asks what is uncommitted, each recorded file is
read again. When its content differs, or it is gone, its line and its record are taken away, and what
is there counts as any other change. A file somebody puts at the same path later is never hidden.
The refusal then says what to do: "orders.csv has changed since it was imported: import it again,
move it out of the project, or commit it." Importing the corrected file records it anew.

**Only what a person names on the command line** is set aside. The command passes it on beside the
operation, not as one of its arguments, so Studio, the assistant and MCP cannot hide a file this way.
And only a file for which all of this holds:

- a regular file inside the project, with no link anywhere in its path;
- untracked: a file that is committed or staged is the project's, and refuses as today;
- not where the project keeps its own: `src/`, `public/`, `drizzle/`, `samples/`, `.smithable/`, a
  `smithable*.yml`;
- its name has no line break, and the project is not a linked worktree, which shares its exclude
  file with others.

Otherwise the import refuses as today and adds: "or keep the file in data/, which is not part of
the project's history". A file Git already ignores needs nothing.

## 4. The order of things

1. Put back a change that was cut off, if there is one. Only then look at the recorded files: the
   clean-up of a cut-off import must still find its file ignored, even when it was edited since.
2. Read the file. Start the history if the project has none: `git init`, **set the file aside**, then
   the first commit.
3. Set the file aside, then ask what is uncommitted. Anything else refuses, as today.
4. Check the rows. When the import is refused, the line and the record go again: a file named by
   mistake is not left hidden.
5. Import and commit. The file stays set aside, so undo, redo and later changes work beside it.

A stop between 3 and 5 leaves a record that is not marked as imported. The next command takes it away,
after step 1.

The answer gets one more line: "orders.csv stays in the folder and is not part of the project's
history. Delete it when you no longer need it."

## 5. What it does not do

- It never deletes, moves or changes the file.
- The file's name is in the history, as today: the import's line there says "Import orders from
  orders.csv". Its content is not.
- `.gitignore` is not touched: that would be a change of the project, and would hold by the name.
- The file is not in the app's image: the Dockerfile copies the build's output, not the folder. The
  build stage does see the folder, as it does any file in it.
- Checkout only. The hosted service has no command line and is not touched. No generated code
  changes, so no built app needs a rebuild and there is no fix file.

## 6. Other ways that were weighed

| Way | Why not |
| - | - |
| Leave the named file out of the refusal only | Undo still refuses, and a failed import deletes the file (§1). |
| Teach each of the five places about the file | Five places to keep right, and the sixth one written later deletes or commits it. |
| Move the file away while the import runs | A stop in the middle leaves a person's file somewhere they do not look. |
| Ignore `*.csv` in every project | By name alone; a CSV that belongs to the project would never be committed. |
| Change the page to say `data/orders.csv` | It works today, and is the advice where §3 refuses. But a person puts the file beside the project's files and meets the same refusal. |

## 7. Tests

In `packages/cli`, on a fresh project with a real repository:

1. the page's two commands, word for word; the file is in no commit on any ref, and still there;
2. a dry run beside other uncommitted files, and in a folder without history, which it does not start;
3. undo and redo with the file there, also an undo that writes a migration;
4. an import that fails after it began, and one cut off in the middle: the file is there byte for
   byte, in no ref, also when it was edited before the next command;
5. another content at the same path counts as a change; the corrected file imports;
6. a refused import, a tracked file, a link, a file under `src/` and names with `*`, `[`, `#`, `!` and
   spaces;
7. a path from Studio or MCP sets nothing aside.

Tests 1, 3 and 4 also show what §1 says of Git's own commands.
