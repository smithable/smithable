### Fixes

- A timer's run that finds, inside its action's write, that its record has moved or that another run took it over is skipped, as intended. It was counted as failed, with an error in the app's log, and tried again (fix `timer-lost-claim`).
