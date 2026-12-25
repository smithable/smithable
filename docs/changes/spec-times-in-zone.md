### Fixes

- A date and time written in the spec (a field's default, what an action, an incoming call or a payment sets, an action's examples) is now the clock's time in the app's zone, `app.timezone`, whatever machine runs the app; UTC where the app names none. A value that names its zone (`2026-09-01T09:30Z`) stays that moment. A published app with such a value gives new records the right time after its next rebuild; records that exist are not changed (`spec-times-in-zone`).
