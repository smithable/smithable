# Bring records in from a spreadsheet

An app starts empty, but the records often exist already: customers in a spreadsheet, last year's orders in another tool. A list page's **Import** reads them from a CSV file, which any spreadsheet saves (Save as, then CSV) and checks every row: the rows that fit go in, and the panel lists the ones it left out. This page shows it on the CRM starter. There are two other ways in, with different rules: see [which one to use](#which-one-to-use) before a large import.

## On a list page

**Import** is under the list for every role that may add that kind of record. It asks for a CSV file whose first line names the columns:

```csv
Number,Customer,Status,Total,Placed at
A-1001,Nordvik AB,Placed,"1 250,00",3.11.2026
A-1002,Hansen & Co,Shipped,480.50,2026-11-04
```

- **Columns** are matched to fields by the field's label as the app shows it ("Placed at") or by its name (`placedAt`), in any order. The whole name counts first, so "VAT" and "VAT %" are two columns; after that, spaces and signs are overlooked. A column no field is named after is left out, and the panel says which.
- **A calculated field's column** is left out, and the panel says so: the app works the value out itself. So the calculated columns of a list's own Export CSV may stay in the file.
- **A choice** is matched by its label ("Placed").
- **A reference** is matched by the title of the record it names: "Nordvik AB" is the customer of that name. No such record, or two of them, is a problem on that row.
- **Dates** may be written plainly (`2026-11-04`, `4 Nov 2026`, `Nov 4, 2026`). One in numbers alone (`3.11.2026`) is read in the app's own order of day and month, the day first unless the app writes the month first. When a column has a date that fits only the other order, the panel shows it as a problem and reads none of the column's dates: write them as `2026-11-04`, or set the column to Ignore.
- **Numbers** may be written with a decimal comma (`1 250,00`) or a point.

The preview shows how many rows it can read and lists problems by line and column, including repeated unique values and values already used by records you can read. The app checks each row again when you press **Import 12 records**. Checks such as whether a booking still has room happen as the record is added. A problem with the file itself stops it all, such as a missing required column, two columns for one field, a date column in another order than the app's, a column a file cannot fill (a picture, a person who signs in, or a field only the app fills), or more than ten thousand rows. Fix the file and choose it again.

## Take it back

For a day, **Undo the import** takes the records back. The importer can use it in the panel and can take back records they have permission to delete. On the activity page, an administrator with permission to delete every record of that kind can also undo another person's spreadsheet import. The person undoing the import must have read access to all its records still present. Where there is a trash, the records go there. Without a trash, the app keeps records that have changed since the import. The result names those and any records kept because they are in use. An import is undone once.

Each record goes on the import's line together with the record itself. So when an import stops on the way (the app was restarted, say), what went in can be taken back as well: choose the same file again, and the panel says after how many of its rows the import stopped and offers **Undo the import**. Do that before you import the file again, or those records are added twice. An import that is still going on can be taken back once it has ended.

Where the app does something of its own after a new record (code in `src/custom/hooks.ts`) and that fails, the record is in all the same: it is counted as added, and the panel names its line.

Undo takes back records, not what was sent about them: a mail or a call the import set off stays sent, and one still waiting in the outbox stays in the queue.

## Which one to use

| | The app's **Import** | The [API](api.md#many-at-once), with a list | The project: `smithable import`, or in Studio **All settings**, **Behavior**, **Data**, the kind of record, **Import records from a file…** |
| --- | --- | --- | --- |
| Takes | A CSV file | A JSON list | A CSV file |
| At most, at a time | 10,000 rows | 1,000 records | 10,000 rows |
| Who | A signed-in person whom the list offers it, as their role | A key, as its role | Whoever changes the project; no role's rules are asked |
| A reference is | The other record's name or title | The other record's id | The other record's name or title |
| Checked | As the form checks a new record | As the form checks a new record | The fields: required, type, choices, bounds, references and unique values |
| The app's own rules for a new record (places left, times that may not overlap, closed lists) | Apply | Apply | Not asked |
| What follows a new record (code in `src/custom/hooks.ts`, mail and calls to other services) | Runs for every record added | Runs for every record added | Does not run, and nothing is sent |
| A bad row | A problem with the file stops all; otherwise bad rows are left out and the rest go in | Each record is added or refused on its own, and the answer says which | Nothing goes in, and every problem is listed |
| Take it back | For a day, by the one who imported (who may delete) | For a day, with the key that added them | `smithable undo` |

So a welcome mail written for new customers is queued for each customer that **Import** or the API adds, and for none that the project's import adds. A [timer](timers.md) is not part of this: it reads the records that are there, however they came, and may act on imported ones later.

None of the three notices that a file or a list was sent before: send it twice and the records are added twice, unless a unique value refuses them the second time, or, by **Import** and the API, one of the app's rules does.

## From the command line, and from other programs

On your own machine, the same file goes into the app's own data with

```sh
smithable import Order data/orders.csv --dry-run   # what would go in, and every problem
smithable import Order data/orders.csv
```

Put the file in the project's `data` folder, as here, or anywhere outside the project. `data` is where the app keeps its own database, and it is never part of the project's history; a file among the project's own files would be, so it is refused there.

It checks each value against its field but asks none of the app's own rules, and it adds every record or none: one refused row and nothing goes in, with every problem listed. There, a date must be written `2026-11-04`. The columns of what the app fills itself, a calculated field's among them, are left out and listed, unless `--map` names one to keep its values. The records belong to the first administrator who has signed in, or to the user `SMITHABLE_IMPORT_OWNER` names.

Another program adds many records in one call through the [API](api.md#many-at-once), with an address to take them back. There, too, each record is added or refused on its own, and a reference is the other record's id, not its title.
