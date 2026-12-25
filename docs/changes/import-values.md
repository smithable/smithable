### Fixes

- `smithable import` checks each value as the app's own form does (days of the calendar, bounds, lengths, email, web address, phone, a field required under a condition), names the line and the column, and adds nothing when one does not fit. Sample data with such a value is warned about.
