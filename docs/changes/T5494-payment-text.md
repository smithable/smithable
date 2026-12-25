### Fixes

- A payment's `description` can name a referenced record (`Gift to {campaign}`), a field of one (`{project.title}`) and `{title}`, as the reference says: the payer reads their values on the provider's page. A record named by several parts is shown by its name there, and a description without a placeholder builds (`payment-text-references`).
