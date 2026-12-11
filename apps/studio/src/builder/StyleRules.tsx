import { checkStyleRule, type SpecIR } from "@smithable/core";
import { useEffect, useState } from "react";
import { api } from "../api";
import { Button } from "../ui";
import { styleWhereText } from "./StyleBar";

/**
 * Whether an applied rule still reaches anything: a rule whose page or section is gone from the
 * spec, or that no longer reads as a rule, applies to nothing (smith-style-rules.md).
 */
export function styleRuleApplies(css: string, ir: SpecIR): boolean {
  const checked = checkStyleRule(css);
  if (!checked.ok) return false;
  const { where } = checked;
  if (where.kind === "everywhere") return true;
  const page = ir.pages.find((p) => p.id === where.page);
  if (!page) return false;
  return where.kind === "page" || page.sections.some((s) => s.name === where.section);
}

/** The applied style rules under the theme's settings (T3060), each with Remove. */
export function StyleRules({ ir }: { ir: SpecIR }) {
  const [rules, setRules] = useState<{ id: string; css: string }[]>();
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState(false);
  // Read again whenever the spec changes: an applied, removed or undone rule is a change.
  // biome-ignore lint/correctness/useExhaustiveDependencies: ir marks a change
  useEffect(() => {
    let live = true;
    api.styles().then(
      (read) => {
        if (!live) return;
        setRules(read.rules);
        setProblem(read.problem);
      },
      (error: Error) => live && setProblem(error.message),
    );
    return () => {
      live = false;
    };
  }, [ir]);
  if (problem) return <p className="text-sm text-warning">{problem}</p>;
  if (!rules?.length)
    return (
      <p className="text-xs text-muted">
        None. Ask Smith for a look no setting gives, and it proposes one.
      </p>
    );
  return (
    <ul aria-label="Applied style rules" className="space-y-2">
      {rules.map((rule) => {
        const checked = checkStyleRule(rule.css);
        const applies = styleRuleApplies(rule.css, ir);
        return (
          <li key={rule.id} className="space-y-1 rounded border border-line p-2 text-sm">
            <p>
              {checked.ok ? styleWhereText(checked.where) : "A rule"}
              {!applies && <span className="ml-2 text-warning">No longer applies</span>}
            </p>
            <pre className="overflow-x-auto text-xs text-muted">{rule.css}</pre>
            <Button
              variant="ghost"
              disabled={busy}
              onClick={() => {
                setBusy(true);
                api
                  .styleRemove(rule.id)
                  .then(
                    (result) => {
                      if (!result.ok) setProblem(result.output);
                      else setRules((now) => now?.filter((r) => r.id !== rule.id));
                    },
                    (error: Error) => setProblem(error.message),
                  )
                  .finally(() => setBusy(false));
              }}
            >
              Remove
            </Button>
          </li>
        );
      })}
    </ul>
  );
}
