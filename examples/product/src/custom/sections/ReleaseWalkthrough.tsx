import type { CustomSectionProps } from "#/generated/custom";
import { Section } from "#/kit/Landing";
import "./release-walkthrough.css";

const steps = [
  {
    label: "Scope",
    caption:
      "Save individual guides for offline reading. Shared collections wait for another release.",
    card: ["Scope sheet", "Offline guides", "Include · Save to device"],
  },
  {
    label: "Handoff",
    caption:
      "Review opens a saved guide in airplane mode. Support repeats that check from Library.",
    card: ["Handoff sheet", "Airplane-mode check", "Review → Support"],
  },
  {
    label: "Release note",
    caption:
      "Readers choose Save to device while connected, then open the saved guide from Library.",
    card: ["Release note", "Read a guide offline", "Library · Saved guides"],
  },
] as const;

function SampleCard({ card }: { card: (typeof steps)[number]["card"] }) {
  const [label, value, detail] = card;
  return (
    <div className="release-walkthrough-card">
      <small>{label}</small>
      <strong>{value}</strong>
      <span>{detail}</span>
    </div>
  );
}

export function ReleaseWalkthrough({ name, texts, title, text }: CustomSectionProps) {
  return (
    <Section
      id={name}
      texts={texts}
      title={title ?? "Follow a release from decision to delivery"}
      text={text}
    >
      <div className="release-walkthrough">
        <ol className="release-walkthrough-steps">
          {steps.map((step) => (
            <li key={step.label}>
              <figure>
                <div className="release-walkthrough-inline" aria-hidden="true">
                  <SampleCard card={step.card} />
                </div>
                <figcaption>
                  <h3>{step.label}</h3>
                  <p>{step.caption}</p>
                </figcaption>
              </figure>
            </li>
          ))}
        </ol>
        <div className="release-walkthrough-stage" aria-hidden="true">
          {steps.map((step) => (
            <SampleCard key={step.label} card={step.card} />
          ))}
        </div>
      </div>
    </Section>
  );
}
