### Fixes

- Deleting a record no longer empties a reference that another record's state requires, such as the client of a sent invoice (`required: { status: sent }`). The delete, or the move to the trash, is refused and says what uses the record, as it already does for a reference that is always required. A record already in the trash stays there while another needs it. Where no record requires it the reference is emptied as before. References that were already emptied stay empty until someone fills them in (fix `delete-required-now`).
