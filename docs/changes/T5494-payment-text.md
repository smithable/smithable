### Fixes

- A payment's `description` can name a referenced record (`Gift to {campaign}`) and `{title}`: the payer reads its name on the provider's page, one made of several parts included, and a description without a placeholder builds (`payment-text-references`). Of another record it shows only the name: `{campaign.goal}` is refused by `validate`, which says to write `{campaign}`.
