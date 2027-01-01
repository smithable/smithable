import { useState } from "react";
import { Button } from "#/components/ui/button";
import { countOrders_action } from "#/generated/actions/count-orders";
import type { CustomPageProps } from "#/generated/custom";
import { PageHeader } from "#/kit/AppShell";

export function Board({ page, title, subtitle }: CustomPageProps) {
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState("");

  async function count() {
    setBusy(true);
    setSaid("");
    try {
      const { orders } = await countOrders_action({ data: { note: null } });
      setSaid(`${orders} orders`);
    } catch {
      setSaid("The orders were not counted. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader page={page} title={title} subtitle={subtitle} />
      <Button onClick={count} disabled={busy}>
        {busy ? "Counting…" : "Count the orders"}
      </Button>
      <p role="status">{said}</p>
    </>
  );
}
