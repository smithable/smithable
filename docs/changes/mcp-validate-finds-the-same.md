### Fixes

- An agent that calls `smithable_validate` is told what `smithable validate` tells a person: also about code in `src/custom/` that uses what it may not, a missing privacy page, and pictures and films that are missing or break a rule. It was told only about the spec, so an app could be "valid" and its next change refused.
