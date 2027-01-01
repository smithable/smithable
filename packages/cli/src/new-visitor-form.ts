// The form visitors write to the owner by, in a first build (T5410, T7222): where the draft gave
// none, the step an offer of it takes too (packages/ai visitor-form.ts) puts it on a page visitors
// already open, once who may see what is settled. A record the draft lets visitors add gets its
// form. Another is opened, for adding only, where the owner answered our own question on visitors
// with a form: the answer alone decides that, never the words of a description.
import {
  A_FORM,
  type Assumption,
  unkeptPromises,
  visitorForm,
  visitorsMayLook,
  visitorsMaySend,
  visitorsQuestion,
} from "@smithable/ai";
import { article, humanize, type ProjectFiles } from "@smithable/core";

type Files = Record<string, string>;

/**
 * `teamSendsForm`: the forms the description names are the team's own to send, as a model read it;
 * it never goes against the owner's answer.
 */
export function withVisitorForm(
  files: Files,
  given: string,
  teamSendsForm = false,
): { files: Files; assumption?: Assumption } {
  const answered = visitorsMaySend(given);
  // "No" to the same question: nobody does anything here without signing in.
  const declined = given.includes(visitorsQuestion().question) && !visitorsMayLook(given);
  if (declined || (teamSendsForm && !answered)) return { files };
  const project: ProjectFiles = {
    spec: files["smithable.yml"] ?? "",
    auth: files["smithable.auth.yml"],
    content: files["smithable.content.yml"],
    ux: files["smithable.ux.yml"],
  };
  const promised = () => unkeptPromises(files, given).some((u) => u.what === A_FORM);
  const placed =
    visitorForm(project, { opens: false, draft: true }) ??
    (answered && promised() ? visitorForm(project, { opens: true, draft: true }) : undefined);
  if (!placed) return { files };
  const { spec, auth, content, ux } = placed.files;
  const label = humanize(placed.model).toLowerCase();
  return {
    files: {
      ...files,
      "smithable.yml": spec,
      ...(auth !== undefined ? { "smithable.auth.yml": auth } : {}),
      ...(content !== undefined ? { "smithable.content.yml": content } : {}),
      ...(ux !== undefined ? { "smithable.ux.yml": ux } : {}),
    },
    assumption: {
      part: "visitors",
      question: "What may visitors send without signing in?",
      chosen: `The form on the ${humanize(placed.page).toLowerCase()} page${answered ? ", as you answered" : ""}: it adds ${article(label)}, which visitors cannot read. To close it: Who can, under No code.`,
      options: ["Nothing: close the form"],
    },
  };
}
