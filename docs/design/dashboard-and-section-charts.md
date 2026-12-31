# Charts on dashboards and in page sections

**Proposal.** Let an author describe a measure and its groups once, using the same vocabulary on a dashboard tile, a page of sections or a landing page. Offer bars for comparison, a line for change over time, and pie or donut for shares of a whole. A second choice field enables grouped and stacked bars. Draw the new views as the kit's own SVG, as the bars are, with no chart library. Keep today's lightweight bar renderer for existing dashboards that only need simple bars.

## What a generated app can show today

A dashboard already supports more than monthly bars. A date or date-time field gives eight weeks, six months, four quarters or three years. The default window ends at the newest included bucket that is not after today's, so one record dated far ahead does not empty the chart; only when every record is ahead does it end at the newest. A week or month of another year says its year. An explicit dashboard period can change the span. Bucket boundaries use the app time zone. A stored choice on the model, or a choice reached through one single-valued reference, gives categories in declaration order. Null keys and unobserved categories disappear. An empty date bucket within the window contributes zero to a count or sum. The generator filters viewer-readable rows before aggregation and resolves a referenced choice against the referenced model's readable rows. [Dashboard specification](../spec/v0.1.md#dashboards) · [DSL reader](../../packages/core/src/patterns.ts) · [Dashboard generator](../../packages/adapter-tanstack/src/pages/dashboard.ts) · [Bucket functions](../../packages/adapter-tanstack/templates/src/kit/aggregate.ts)

The kit renders a labelled HTML list with numeric values and CSS bar heights in one theme colour. Its height calculation assumes positive values. There is also a correctness issue to address before sharing the calculation. The reader accepts a grouped average, but the chart generator passes each field value to an accumulator that sums it. Two values of 2 and 8 therefore contribute 10 where an average should be 5. The scalar average already excludes missing values. [Dashboard kit](../../packages/adapter-tanstack/templates/src/kit/Dashboard.tsx) · [Aggregate functions](../../packages/adapter-tanstack/templates/src/kit/aggregate.ts)

A page can already consist entirely of named sections or place them around its main content. Landing pages keep their sections under `landing`. Neither vocabulary has a chart section. A custom component can draw one today, leaving each app to supply its own loader, labels and accessible values. [Sections](../spec/v0.1.md#sections) · [Landing generator](../../packages/adapter-tanstack/src/pages/landing.ts) · [Section composition tests](../../packages/adapter-tanstack/src/page-sections.test.ts)

## Three rendering options

The sizes below come from published registry metadata and source files. Registry unpacked size includes all files in that package and excludes its dependencies. The emitted route's compressed transfer size needs a production build of a generated app.

| Source and licence | Size and generated dependencies | Theme and accessibility |
| --- | --- | --- |
| shadcn/ui Chart and Recharts, both MIT | The New York registry entry supplies 10,544 bytes of chart component source and specifies Recharts 3.8.0 (6,701,107 bytes unpacked). It also references Card, the class-name helper and Lucide. Reuse the app's equivalents. Recharts has eleven direct dependencies, including Redux Toolkit and Victory's vendor package, and declares React, React DOM and react-is peers. Resolve matching peers in the app manifest. | Use the documented ChartContainer and chart config with Recharts primitives. Bind series colours to the app's chart tokens. Keep the chart's keyboard accessibility layer and provide exact values in an HTML table for every view. [Component guide](https://ui.shadcn.com/docs/components/chart) · [Registry entry](https://ui.shadcn.com/r/styles/new-york-v4/chart.json) · [Release metadata](https://registry.npmjs.org/recharts/3.8.0) · [shadcn licence](https://github.com/shadcn-ui/ui/blob/main/LICENSE.md) · [Recharts licence](https://github.com/recharts/recharts/blob/main/LICENSE) |
| Chartist 2.4.0, MIT or WTFPL (use MIT) | One runtime dependency, with no dependencies or peers of its own. Published package is 4,495,965 bytes unpacked. Its standalone minified ESM and CSS files are 78,144 and 13,988 bytes before transfer compression. | Import its chart functions and stylesheet. Its React integration draws into a container. Bind its SVG series and label styles to local CSS variables. Provide the HTML caption and data table in the app and check keyboard access for any interactive feature. [Published guide](https://cdn.jsdelivr.net/npm/chartist@2.4.0/README.md) · [Release metadata](https://registry.npmjs.org/chartist/2.4.0) · [Distribution file sizes](https://data.jsdelivr.com/v1/package/npm/chartist@2.4.0/flat) · [MIT licence](https://github.com/chartist-js/chartist/blob/main/LICENSE-MIT) |
| Hand-written SVG in the generated kit, 0BSD | Zero external chart packages or package bytes. Paths, scales, labels, responsive positioning and tests would be app-owned source. Its size depends on implementation. | React can render SVG on the server with the app's CSS variables. Supply the HTML table and caption. The kit would also own signed stacking, arc edge cases and keyboard interaction if added. [App kit licence](../ARCHITECTURE.md) · [Existing chart renderer](../../packages/adapter-tanstack/templates/src/kit/Dashboard.tsx) |

Choose hand-written SVG in the generated kit (decided 2026-12-10, on a measurement in step 2). A page with a line section and a donut section drawn with shadcn/ui Chart and Recharts loaded a route chunk of 439 kB, 124.67 kB compressed (gzip), more than the generated app's whole main chunk (105 kB compressed); Recharts was nearly all of it, too heavy for a landing page. The same page drawn as the kit's own SVG loads 3.9 kB, 1.66 kB compressed, with no new package in the app. The geometry stays small: one scale helper, a line path broken at a missing number, a pie or donut as arcs of one circle's stroke, a native title per mark, a legend beside a pie and the exact numbers in a table under every chart, no animation and no tooltip library. Grouped and stacked bars follow the same choice unless their geometry proves large.

## Proposed spec

A dashboard tile keeps its existing measure, `by`, optional `period` and `where`. A section takes the same mapping under `chart`. The two new options are `view`, which selects the representation, and `series`, which splits each bucket by a second, directly stored choice field. Putting `view` beside the data follows the precedent of a records section's calendar view. The shape determines which data is meaningful. Theme, spacing and colours stay in UX. Titles and translated choice labels stay in content.

```yaml
pages:
  overview:
    dashboard:
      weeklyIntake: { count: Sample, by: receivedOn, period: week, view: line }
      byMethod: { count: Sample, by: method, view: donut }
  report:
    sections:
      comparison:
        chart: { sum: Sample.volume, by: receivedOn, series: method, view: groupedBar }
      composition:
        chart: { count: Sample, by: receivedOn, series: method, view: stackedBar }
  welcome:
    landing:
      breakdown:
        chart: { count: Sample, by: method, view: pie }
```

Here `Sample`, `volume`, `receivedOn` and `method` are illustrative model, numeric, date and choice identifiers. Each reference resolves against the declared schema. Renaming any page, section, model or field has no effect after its references are updated. A section needs no dashboard. Its place in the page and its title follow existing section order and content rules.

| View | Accepted inputs and result |
| --- | --- |
| `bar` (default) | One date or choice axis. Count, sum or average. Draw signed values about zero and keep exact labels. A dashboard measure without grouping remains a scalar. |
| `line` | One date axis in chronological order. Count, sum or average. A missing average leaves a gap. A zero count is a real observation of zero records in the bucket. |
| `pie`, `donut` | One choice axis and a count or sum. Label the category, value and share. If any bucket is negative, show the signed values in the table and explain why shares are unavailable. A zero total has no sectors. For more than five visible categories show the full table and explain that there are too many slices. |
| `groupedBar`, `stackedBar` | A date or choice axis plus a distinct `series` choice. Grouped bars compare measures side by side, including averages. Stacks accept additive counts or sums and accumulate positive and negative values on opposite sides of zero. Accept at most five declared series choices in the first version. |

Validate combinations at the option that caused the error. A chart section requires one measure and one `by`. Reject `period` on a choice axis, a line over categories, pie with a series, stacked averages and `series` without an explicit grouped or stacked view. Apply the existing direct/date and one-hop/choice rules to `by`. Do not infer measures, fields, a second axis or a view from labels. Keep queries, arbitrary record IDs, free-text categories, dual axes and custom tooltips in custom components.

## What the viewer receives

Both placements should call one aggregation path. Apply page and model access, the viewer's record scope and `where` before grouping. Check field access for the measure, filters, axis, series, and both sides of any reference. If the viewer cannot read a required field, omit the chart and its serialized data. An inaccessible referenced row contributes nothing. Use the same rule for an anonymous landing-page request. Any cache of private chart data must be scoped to the viewer and their access. The browser receives aggregate keys, localized labels and values only.

Group on stable schema keys and local calendar buckets. Start with the dashboard's current time windows. Keep choice order and omit missing grouping keys. Construct the series legend from choices observed among eligible rows, preserving their declaration order and palette slot. Within an observed axis and series, an absent count or sum is zero. An average is the sum of present numeric values divided by their count, with an empty denominator represented as missing. Preserve the difference between no eligible records and a legitimate zero total.

Use the enclosing page's five chart tokens, text colours and numeric formatting. Draw a zero baseline for signed axes. Use visible series names and distinguish series by position, markers or patterns as appropriate. Split bars are plain with a thin edge; where the device asks for more contrast (`prefers-contrast: more`, forced colours) and in print, each series after the first also has its own lines or dots, laid over the bar by CSS alone. Place a labelled “Show values” table with the chart, available by keyboard and on touch. Its cells use the same aggregate data as the marks. A tooltip may repeat a value. The accessible name, exact values and empty-state message must also be available without hover, colour or motion. Render the table on the server, support narrow widths and honour reduced motion. [Generated theme tokens](../../packages/adapter-tanstack/templates/src/styles.css)

## Why this belongs in the language

| Architecture §2.4 question | Answer |
| --- | --- |
| Common across applications? | Bookings per week, inventory by category and hours by team all use a measure and a bounded group. The same questions arise on a dedicated dashboard and beside explanatory text. |
| Deterministic? | The declared types select eligible axes. The tables above determine order, windows, empty values, permitted measures and the geometry for signed values. |
| Reduces ambiguity or AI use? | An author states the comparison and its measure once. Generation and Studio can validate it and regenerate the same result without inventing queries or chart code. |
| Technology-neutral? | Count, group, period, series and view are data and presentation concepts. Another adapter can implement the same contract with its own renderer. |
| Materially better than scoped text and custom code? | Both placements inherit access, labels, time zone and regeneration. A one-off bespoke visualization can still use a custom component. |

The five criteria are defined in [Growing the DSL](../ARCHITECTURE.md#24-growing-the-dsl).

## Delivery slices

1. **Share the calculation.** Extract a typed aggregate result from the dashboard path and cover existing choice order, date windows, scoped references and the empty dashboard. Add a grouped-average fixture with 2, 8 and a missing value (expected 5), plus signed and empty buckets. Preserve existing count and sum results.
2. **Ship sections and single-series views.** Extend the reader, IR and section composition, then emit the renderer and its table only in apps that draw a line, pie or donut. Cover a dashboard tile, a sections-only page and a landing page. Verify anonymous and signed-in results independently, including the route payload. Build one new-view app and record the actual compressed route size (done: see the choice above).
3. **Add grouped and stacked bars.** Implement the bounded second group, signed stacks and accessible legends. Test missing cells, a hidden series field, a denied related row, renamed fields, choice order, light/dark themes, narrow viewports and reduced motion. (Done, drawn as the kit's own SVG like the other views. A series is a field of the counted model itself, so a viewer reads it whenever they read the model; one who may not read the model gets no chart. A chart section now follows renamed fields as a tile does.)
4. **Expose the same choices in Studio and the CLI.** Extend tile and section operations, field pickers, previews, validation explanations and spec documentation together. A round trip through either editor must preserve the measure, view, ordering and translations. Demonstrate a line in a section and a categorical donut on a dashboard using two differently named schemas. (Done: `addTile` takes the view and the series, `setChart` changes a tile's or a section's choices and `addChartSection` adds a section, so the command line and Studio's form write the same files; Studio offers the series a chart can take, and a chart section picked in the preview offers its views as drawings. A chart section's title and line are texts of the content file, in each language.)
