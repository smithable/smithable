### Fixes

- An action that only adds a record (`add` without `set`) works. It failed with an error each time, for one record and for a selection, unless the model had an owner field of its own (fix `action-only-adds`).
