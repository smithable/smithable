### Fixes

- A model whose table would have the name of one of the app's own is refused, with the table named: for example `Upload` in an app with pictures, or `Sequence` in one with numbers counting up. So are two models that would share one table. Such an app was generated before, and then did not build. Where the app has no such table, the name stays free.
