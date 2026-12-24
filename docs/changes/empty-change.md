### Fixes

- A change of one record that gives no value, by an API call, an action whose answers are all left out or an app's own code, goes through and changes no field. It failed with "Something went wrong" on most models (fix `empty-change`).
