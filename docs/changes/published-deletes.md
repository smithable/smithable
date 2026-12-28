### Fixes

- A new version of an app asks before it deletes values people have saved in the published one. Undoing a change that added a field says what the next publish deletes; `smithable deploy` names it and needs the same agreement; the release review lists it; and the app itself does not start on such a version until you agree with the `MIGRATION_DELETES` its log shows (fix `published-deletes`). `smithable release-deletes --from <commit>` tells a hosting service the same.
