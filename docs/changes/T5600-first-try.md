### Fixes

- A mail or a call is tried for a day from its first try, also when it waited longer than that for an address or for the app to start again (fix `outbox-day-from-first-try`).
- Activity has a line when a call's first try fails, "call not made yet", as it has for a mail.
- A mail to an address that the mail server says does not exist is given up at once, with Send again, instead of after a day.
