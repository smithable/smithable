import type { CustomSectionProps } from "#/generated/custom";
import { Section } from "#/kit/Landing";
import "./booking-guide.css";

const steps = [
  {
    label: "Choose a class",
    caption: "Foundations teaches the basic postures in a 60-minute class.",
    card: ["Class", "Foundations", "Beginner · 60 minutes"],
  },
  {
    label: "Pick a session",
    caption: "The schedule shows when that class meets. In this example, choose Tuesday at ten.",
    card: ["Session", "Tuesday", "10:00–11:00"],
  },
  {
    label: "Find your booking",
    caption: "After you book, open My bookings to see the class and time together.",
    card: ["My bookings", "Foundations", "Tuesday · 10:00"],
  },
] as const;

function SampleCard({ card }: { card: (typeof steps)[number]["card"] }) {
  const [label, value, detail] = card;
  return (
    <div className="booking-guide-card">
      <small>{label}</small>
      <strong>{value}</strong>
      <span>{detail}</span>
    </div>
  );
}

export function BookingGuide({ name, texts, title, text }: CustomSectionProps) {
  return (
    <Section id={name} texts={texts} title={title ?? "How to book a class"} text={text}>
      <div className="booking-guide">
        <ol className="booking-guide-steps">
          {steps.map((step) => (
            <li key={step.label}>
              <figure>
                <div className="booking-guide-inline" aria-hidden="true">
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
        <div className="booking-guide-stage" aria-hidden="true">
          {steps.map((step) => (
            <SampleCard key={step.label} card={step.card} />
          ))}
        </div>
      </div>
    </Section>
  );
}
