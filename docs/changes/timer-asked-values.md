### Fixes

- A timer can run an action whose dialog asks for something, such as marking an invoice overdue where the invoice requires a client once it is sent. The app did not pass its type check, its generated access tests did not load, and a run that needed the value was refused although the record had it. The timer now runs the action as if it did not name what it would ask for, so a record keeps the value it has; one that lacks a required value is still refused, and Activity says so after three tries (fix `timer-asked-values`).
