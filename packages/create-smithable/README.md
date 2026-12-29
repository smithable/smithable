# create-smithable

`npm create smithable` starts a [Smithable](https://smithable.ai) app. It runs `smithable new` for you:

```sh
npm create smithable my-crm                          # a CRM from the starter, with sample data
npm create smithable my-site -- --starter booking    # or marketplace, invoicing and the others: docs.smithable.ai/starters
```

Then `cd my-crm && npx smithable studio` opens the editor in the browser. Smithable needs Node 26 and pnpm (`npm install -g pnpm`).

Agent tools need Smithable installed: `npm install -g smithable`, because an app's `.mcp.json` runs `smithable mcp`.

## Links

- Website: https://smithable.ai
- Documentation: https://docs.smithable.ai
- Source and issues: https://github.com/smithable/smithable

## Licence

Apache-2.0.
