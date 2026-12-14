import type { CustomSectionProps } from "#/generated/custom";
import { Section } from "#/kit/Landing";

const steps = [
  ["Scope", "Included", "Save one guide for offline reading. Shared collections can wait."],
  [
    "Handoff",
    "Ready for review",
    "Turn on airplane mode. Open the saved guide from Library and check that the full text appears.",
  ],
  [
    "Release note",
    "For readers",
    "Choose Save to device before you travel. You can now read the guide in Library without a connection.",
  ],
];

export function ReleasePlan({ name, texts, title, text }: CustomSectionProps) {
  return (
    <Section id={name} texts={texts} title={title} text={text}>
      <style>{`
        @media (min-width: 64rem) and (prefers-reduced-motion: no-preference) {
          @supports (animation-timeline: view()) {
            @keyframes release-focus {
              40%, 60% {
                border-inline-start-color: var(--primary);
                background-color: color-mix(in oklch, var(--primary) 8%, var(--card));
              }
            }
            .release-plan > li > div {
              animation: release-focus auto linear both;
              animation-timeline: view();
              animation-range: cover 38% cover 62%;
            }
          }
        }
      `}</style>
      <ol className="release-plan divide-y divide-border rounded-lg border border-border bg-card text-card-foreground">
        {steps.map(([label, status, detail], index) => (
          <li key={label}>
            <div className="grid gap-3 border-s-4 border-s-transparent p-5 sm:grid-cols-[1fr_2fr] sm:p-8">
              <h3 className="flex items-baseline gap-3 text-xl font-semibold">
                <span className="text-sm tabular-nums text-primary">0{index + 1}</span>
                {label}
              </h3>
              <div>
                <p className="font-semibold text-primary">{status}</p>
                <p className="mt-1 max-w-prose leading-relaxed">{detail}</p>
              </div>
            </div>
          </li>
        ))}
      </ol>
    </Section>
  );
}
