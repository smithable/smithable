### Fixes

- The access tests an app comes with pass for an action that asks for a record, a choice or a file. They offered a member someone else's record, which is rightly refused, and did not pass the type check where a file or a choice was asked for (fix `access-tests-asked`).
