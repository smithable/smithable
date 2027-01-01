import { useState } from "react";
import { Button } from "#/components/ui/button";
import { tidyOrder_action } from "#/generated/actions/tidy-order";
import type { CustomSectionProps } from "#/generated/custom";
import { Section } from "#/kit/Landing";

export function TidyOne({ name, texts, title, text }: CustomSectionProps) {
  const [said, setSaid] = useState("");
  const tidy = () =>
    tidyOrder_action({ data: { order: 1 } }).then(
      () => setSaid("Tidied."),
      () => setSaid("The order was not tidied."),
    );
  return (
    <Section id={name} texts={texts} title={title} text={text}>
      <Button onClick={tidy}>Tidy the first order</Button>
      <p role="status">{said}</p>
    </Section>
  );
}
