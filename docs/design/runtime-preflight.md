# A checked runtime update before an app edit

A project records the engine version, kit revision, stack profile and dependency pins used to generate it. When a known engine version, kit revision or pins hash differs on the same stack profile, a write that needs generation first updates the runtime in its own commit. The user’s change starts from that commit. Undoing the user’s change keeps the checked runtime.

## The write boundary

- Run preflight inside the existing per-project mutation lock, before building the operation plan or taking its database snapshot. Check the original request preconditions and any completed-request replay first. Build the operation plan against the resulting project state. The shared `generate` used by create and explicit upgrade stays a generation primitive.
- Compare the recorded values in [maintenance](../../packages/cli/src/maintenance.ts) with the installed engine, kit and pins. A missing pins hash in an old lock is unknown. A known engine or kit mismatch can still trigger preflight. If the lock cannot establish a compatible profile, direct the user to the explicit, checked `smithable upgrade` path before changing the runtime.
- Regenerate the committed app using its existing authored inputs and the installed runtime. Reuse the checks from [upgrade](../../packages/cli/src/upgrade.ts), including the candidate’s dependencies, `pnpm typecheck` and `pnpm test`. Use an isolated candidate for checks that write data. If regeneration requires authored changes or a database migration, use the explicit upgrade path. Commit only tracked outputs of the runtime step after all checks pass. Record the runtime transition in Changes as its own entry.
- Preserve the user’s staged, unstaged and untracked work. This includes local edits around Apply Theme, which can accept a dirty tree today. If preflight cannot isolate and publish its outputs without touching those edits, stop before changing the tree and tell the user which paths need attention and how to retry. Check the original HEAD and authored inputs, including files outside the revision fingerprint, against changes made while checks ran.
- [`projectRevision`](../../packages/cli/src/project-revision.ts) includes HEAD. Move an accepted `expectedRevision` to the new HEAD only after establishing that the runtime commit is the sole intervening change and the authored inputs are byte-for-byte unchanged. Recheck the request’s project and conflict guards. If an earlier confirmation no longer matches the rebuilt plan, show the new plan for confirmation. A runtime commit that has already passed stays in history if the user’s edit then fails, is cancelled or needs confirmation.

## Studio and startup

- Show “Checking runtime update” while the checks run. On success, report the runtime commit independently of the edit, and refresh Changes, the project revision and the preview even if the edit stops. Keep the pending edit available when a retry or confirmation is needed.
- If generation, install, type checking, tests or publication fails, name the failed step and show the relevant diagnostic. Leave the user’s edit unapplied. Restore the original generated files, lockfiles, index and installed dependencies, or discard the isolated candidate. If recovery itself fails, report that and prevent another write until the prior runtime is usable.
- Hosted startup opens the recorded runtime from the project’s existing files and dependency inputs. The first qualifying write runs preflight. For the CLI, `generate` and the shared `run`/`preview` preparation path must use the same preflight before writing generated files, or stop with instructions to perform a checked upgrade. Start the server only after the preparation path succeeds.

## Checks for implementation

Cover unchanged and legacy locks, each known mismatch, separate commit ordering and undo, failed install/type check/tests, and recovery after interruption. Exercise stale requests, Apply Theme with local edits and edits made while checks run. Verify that Studio refreshes after a runtime-only commit and that hosted startup keeps the recorded runtime until the first qualifying write.
