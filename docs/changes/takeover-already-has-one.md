### Fixes

- Removing a member and giving their records to someone is refused in words when a value that must be unique would be there twice, such as a desk each person has one of, or a number that both have. It showed the database's own error (fix `takeover-already-has-one`).
