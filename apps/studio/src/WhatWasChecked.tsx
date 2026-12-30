// Review's "What was checked": what the newest change was verified with, and the app's rules as
// they stand now. Only what was run or worked out is said; the rest is said not to be known.
import type { Verification } from "@smithable/core";
import { useState } from "react";
import type { CheckedRule, CheckedRules } from "./rules-checked";
import { Button } from "./ui";
import { TestIt, useVerified, Verified } from "./Verified";

/** A rule's sentence, and for a blocked one the way to it. */
function Rule({ rule }: { rule: CheckedRule }) {
  return (
    <>
      <p>{rule.text}</p>
      {rule.steps.length > 0 && (
        <ol className="list-decimal pl-5 text-muted">
          {rule.steps
            // By its place on the way: two steps may read the same.
            .map((step, at) => ({ step, at }))
            .map(({ step, at }) => (
              <li key={at}>{step}</li>
            ))}
        </ol>
      )}
    </>
  );
}

/** The blocked rules as an item of Review, each with the way to have it mended. */
export function BlockedRules({
  rules,
  onMend,
}: {
  rules: CheckedRule[];
  onMend: (rule: CheckedRule) => void;
}) {
  return (
    <div className="space-y-3">
      {rules.map((rule) => (
        <div key={rule.key} className="space-y-1">
          <Rule rule={rule} />
          <Button onClick={() => onMend(rule)}>Mend it with Smith</Button>
        </div>
      ))}
    </div>
  );
}

/** More than this many rules that hold are folded to a count. */
const SHOWN = 5;

function Rules({ rules }: { rules: CheckedRules }) {
  if (!rules) return <p>The rules could not be checked.</p>;
  if (!rules.length) return null;
  // A blocked rule stands whole in its own item above; here it is only answered.
  const blocked = rules.filter((rule) => rule.verdict === "blocked").length;
  const others = rules.filter((rule) => rule.verdict !== "blocked");
  const holds = others.filter((rule) => rule.verdict === "holds");
  const list = (shown: CheckedRule[]) => (
    <ul className="list-disc space-y-1 pl-5">
      {shown.map((rule) => (
        <li key={rule.key} data-rule={rule.verdict}>
          <Rule rule={rule} />
        </li>
      ))}
    </ul>
  );
  const rest = holds.length > SHOWN ? others.filter((rule) => rule.verdict !== "holds") : others;
  return (
    <div className="space-y-1">
      <h4 className="font-semibold">Can a record get stuck?</h4>
      {blocked > 0 && <p>Yes, {blocked === 1 ? "one" : blocked} can: see above.</p>}
      {rest.length > 0 && list(rest)}
      {holds.length > SHOWN && (
        <details>
          <summary className="cursor-pointer">{holds.length} rules where the way is open</summary>
          {list(holds)}
        </details>
      )}
      <p className="text-muted">
        This looks at new records made in the app. It does not cover records already there or code
        of your own.
      </p>
    </div>
  );
}

export function WhatWasChecked({ newest, rules }: { newest?: string; rules: CheckedRules }) {
  const [verified, setVerified, answered] = useVerified(newest ? [newest] : []);
  // Tested here with no result kept before: shown as it came.
  const [first, setFirst] = useState<Verification>();
  const verification = (newest ? verified[newest] : undefined) ?? first;
  return (
    <section data-what-was-checked className="space-y-2 rounded-md border border-line p-3 text-sm">
      <h3 className="font-semibold">What was checked</h3>
      {verification ? (
        <Verified
          verification={verification}
          newest
          inReview
          onTested={(v) => (newest && verified[newest] ? setVerified(newest, v) : setFirst(v))}
        />
      ) : newest && !answered ? (
        <p className="text-muted">Reading…</p>
      ) : (
        <div className="space-y-1">
          <p>This version has not been checked yet.</p>
          <TestIt depth="tests" of={newest} onTested={setFirst} />
        </div>
      )}
      <Rules rules={rules} />
    </section>
  );
}
