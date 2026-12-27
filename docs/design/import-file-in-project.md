# Importing a file that lies in the project's folder (design)

Status: 2026-12-25, chosen: the narrow way (§2). Built with this note.

[The import page](../site/import.md) said `smithable import Order orders.csv --dry-run`, then the
same without `--dry-run`. With `orders.csv` in the project's folder both were refused: "Commit or
discard these changes first, so the operation can be undone on its own: ?? orders.csv". A person was
told to commit their customer list to Git, or to delete it.

## 1. What stands in the way

The refusal is one line, but the file would be at risk if only that line let it through. Each of
these works on the whole folder (`packages/cli/src`):

| Where | What it does with an untracked file |
| - | - |
| `uncommittedRefusal`, `beginOp` (git.ts, op-recovery.ts) | refuses; so does `undo`, and every later change while the file lies there |
| `ensureRepository` | the first commit of a new history takes every file |
| `undo` with a migration of its own | `git add -A`, then a commit |
| `keepFailed`, `keepTree` | keeps a failed change's files in a commit on a ref of its own |
| `discardChanges` | `git clean -fdq` deletes it when the change fails, or was cut off |

All of them leave alone what Git ignores, and a project's `.gitignore` names `data`, where the app
keeps its database. So a file in `data/` is safe from each, and so is one outside the folder.

## 2. What is done

- **A dry run of an import asks nothing.** It writes nothing, so there is nothing to undo: it skips
  the refusal of uncommitted changes, whatever they are, starts no history in a folder without one,
  and makes no runtime update. It answers for the files as they are on disk. Other operations' dry
  runs are as they were.
- **A real import refuses a file among the project's own files**, one that Git sees and does not
  have, and says what to do: "orders.csv lies among the project's own files, where it could end up in
  the project's history. Keep it in data/ or outside the project's folder and import it from there."
  It is said before a folder without a history gets its first commit, which would take the file.
- **The page shows a path that works**, `data/orders.csv`, and says why. A test runs its commands as
  they stand there, the dry run and the real one, and undoes the import with the file still there.

Checkout only: the hosted service has no command line. No generated code changes, so there is no fix
file.

## 3. Other ways that were weighed

| Way | Why not |
| - | - |
| Set the file aside: a line in `.git/info/exclude` for the file named in the command, held for as long as its SHA-256 is that of what was imported | State kept in the repository's folder, a hash read again before every change and a new order in the recovery of a cut-off change, all to save a person one move of a file that the refusal can name. Each is a new way to lose or hide a person's file. To be taken up if people still stumble. |
| Leave the named file out of the refusal only | Undo still refuses, and a failed import deletes the file (§1). |
| Move the file away while the import runs | A stop in the middle leaves a person's file somewhere they do not look. |
| Ignore `*.csv` in every project | By name alone; a CSV that belongs to the project would never be committed. |
