### Fixes

- An app that is asked to stop finishes the mail, call, push or text it is sending and begins no other; the rest goes at its next start (fix `outbox-calm-stop`).
- Every mail from the outbox keeps one Message-ID, so a mail that goes twice after a stop is the same mail to its receiver's mail program.
