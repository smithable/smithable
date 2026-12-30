### Fixes

- An app whose merged records refer to records of the same kind builds again. So does one whose inline rows choose from what the record itself refers to. Their record page imported the choices twice (fix `record-page-double-import`).
