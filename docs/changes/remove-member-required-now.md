### Fixes

- Removing a member no longer empties a field that a record's state requires, such as the assignee of a closed case (`required: { status: closed }`). The remove dialog waits until an administrator chooses who takes the records over, as it already does for a field that is always required, and the server refuses the removal without it. Where no record requires it the field is emptied as before. Records that already lost their value keep it empty until someone fills it in (fix `remove-member-required-now`).
