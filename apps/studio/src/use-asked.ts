import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { askedId, readAsked } from "./asked";

type Waiting = { text: string; project: string };

/**
 * The words waiting for Smith's box: the description a starter came instead of, then what an
 * ?ask=<id> link offers (asked.ts). The link's answer is read once and may be slow: one that comes
 * after the person typed, or after another project or another ask id was opened, is dropped. The
 * description waits only until it is sent (`described` is gone then), and so does a line that
 * quotes it. That line is shown in the project whose box it was, and goes when another is opened. What waits belongs to one project (`project`, "" until one is open): an offer to the
 * one it was fetched for, the description to the one that carried it. Either is dropped when another
 * is opened, and is never given to another's box.
 */
export function useAsked(described: string | undefined, read = readAsked, project: string) {
  const [restored, setRestored] = useState<Waiting>();
  const [offer, setOffer] = useState<Waiting>();
  const [kept, setKept] = useState<Waiting & { restored: boolean }>();
  const open = useRef(project);
  // Before the caller's own layout effects, which may call `follow`.
  useLayoutEffect(() => {
    open.current = project;
    // An answer that came before any project was open is for the first one.
    if (project) setOffer((o) => (o && !o.project ? { ...o, project } : o));
  }, [project]);
  useEffect(
    () =>
      setRestored(described === undefined ? undefined : { text: described, project: open.current }),
    [described],
  );
  // Raised by whatever makes an answer still on its way too late.
  const turn = useRef(0);
  const [handlers] = useState(() => ({
    /** A link's ?ask=<id>; an earlier id's answer is no longer wanted. */
    open: (search: string) => {
      const id = askedId(search);
      const opened = ++turn.current;
      if (id)
        void read(id).then((text) => {
          if (turn.current === opened)
            setOffer(text === undefined ? undefined : { text, project: open.current });
        });
    },
    /** Words Studio itself offers for the box, to read and send. */
    offer: (text: string) => {
      turn.current++;
      setOffer({ text, project: open.current });
    },
    /** The person typed or dictated into Smith's box. */
    pass: () => {
      turn.current++;
    },
    /** Another project was opened: its box gets nothing that waited, and no late answer. */
    leave: () => {
      turn.current++;
      setOffer(undefined);
      // The new project's own description may be here already.
      setRestored((r) => (r?.project === open.current ? r : undefined));
      setKept((k) => (k?.project === open.current ? k : undefined));
    },
    /** The open project is the same one under a new identity: a described app arrived. */
    follow: () => {
      setOffer((o) => o && { ...o, project: open.current });
      setRestored((r) => r && { ...r, project: open.current });
      setKept((k) => k && { ...k, project: open.current });
    },
  }));
  // Checked here too: a new project's box takes its words before any effect can drop them.
  const here = (w?: Waiting) => (w && (!w.project || w.project === project) ? w.text : undefined);
  const description = here(restored);
  const asked = description ?? here(offer);
  return {
    ...handlers,
    /** For the box, until it takes them. */
    asked,
    /** Shown instead, the box holding other words. */
    line:
      kept?.project === project && (!kept.restored || kept.text === described)
        ? kept.text
        : undefined,
    closeLine: () => setKept(undefined),
    /** The box took `asked`, or (`put` false) has words of the person's own. */
    taken: (put: boolean) => {
      if (!put && asked !== undefined)
        setKept({ text: asked, restored: description !== undefined, project });
      if (description !== undefined) setRestored(undefined);
      else setOffer(undefined);
    },
  };
}
