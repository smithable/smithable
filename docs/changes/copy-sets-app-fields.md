### Fixes

- An action whose `copy` sets a field with `by: app` now gives the copy that value. It was left out without a word, so the copy had the field's default. Fields the app fills that `copy` does not name start afresh, as before. The value is now held to the record's rules: a copy whose status requires a field it does not give is refused, where it used to be made with the default status. Copies made before keep what they have (fix `copy-sets-app-fields`).
