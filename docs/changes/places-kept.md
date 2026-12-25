### Fixes

- A record that holds a place or a time takes it again when it comes back: a restore from the trash and a merge check it as a new record is checked, in the same transaction, and the terminal's import counts the file's own rows with those of the database, so `--dry-run` names the line (fix `places-kept`).
