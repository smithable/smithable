// The release review opened from the top bar, and the check before publishing.
import { type Dispatch, type SetStateAction, useRef, useState } from "react";
import { api, type Project } from "./api";
import { keepWaiting } from "./keep-waiting";
import { useReleaseReview } from "./ReleaseReview";
import { type BrokenRule, needsLook, newlyBroken, trustedRelease } from "./release-review";
import type { Hint } from "./StudioHints";

export function usePublishCheck({
  project,
  hint,
  reveal,
  setProject,
}: {
  project?: Project;
  hint: { dismiss: (hint: Hint) => void };
  reveal: (hint: Hint) => void;
  setProject: Dispatch<SetStateAction<Project | undefined>>;
}) {
  const [releaseView, setReleaseView] = useState<
    "review" | { revision: string; projectId?: string }
  >();
  const [releaseNotice, setReleaseNotice] = useState<string>();
  const [checkingPublish, setCheckingPublish] = useState(false);
  const publishCheck = useRef(0);
  const release = useReleaseReview(project, Boolean(project && !project.making));
  const closeRelease = () => {
    hint.dismiss("publish-opened");
    publishCheck.current++;
    setCheckingPublish(false);
    setReleaseView(undefined);
    setReleaseNotice(undefined);
  };
  const checkPublish = async (
    confirmed?: { revision: string; projectId?: string },
    agreed: BrokenRule[] = [],
  ) => {
    if (checkingPublish) return;
    const mine = ++publishCheck.current;
    setCheckingPublish(true);
    const backToReview = (notice: string) => {
      setReleaseNotice(notice);
      setReleaseView("review");
      if (!confirmed) reveal("publish-opened");
    };
    try {
      const before = await api.project();
      if (mine !== publishCheck.current) return;
      if (!before.revision)
        return backToReview("The current revision could not be checked. Retry before publishing.");
      if (
        confirmed &&
        (before.revision !== confirmed.revision || before.lookProject !== confirmed.projectId)
      ) {
        setProject((shown) => keepWaiting(shown, before));
        void release.reload(true);
        return backToReview(
          "The app changed since this review. Check the current version before publishing.",
        );
      }
      const evidence = await release.reload(true);
      const after = await api.project();
      if (mine !== publishCheck.current) return;
      setProject((shown) => keepWaiting(shown, after));
      if (!evidence) return backToReview("Check the review items before continuing to publishing.");
      if (before.revision !== after.revision || before.lookProject !== after.lookProject)
        return backToReview(
          "The app changed during review. Check the current version before publishing.",
        );
      if (needsLook(evidence, { hosted: Boolean(after.home) }) > 0)
        return backToReview("Look at the open items before publishing.");
      if (!confirmed) {
        setReleaseNotice(undefined);
        setReleaseView({ revision: before.revision, projectId: before.lookProject });
        reveal("publish-opened");
        return;
      }
      // The dialog stays, and names the rule that was found broken after the yes.
      if (newlyBroken(evidence, agreed)) return;
      const saved = trustedRelease(after.beta?.release, after.home);
      const destination = saved?.url ?? after.home;
      if (destination) window.location.assign(destination);
      else backToReview("Review complete. Open the self-hosting guide to continue.");
    } catch {
      if (mine === publishCheck.current)
        backToReview("The current version could not be checked. Retry before publishing.");
    } finally {
      if (mine === publishCheck.current) setCheckingPublish(false);
    }
  };
  return {
    releaseView,
    setReleaseView,
    releaseNotice,
    checkingPublish,
    release,
    closeRelease,
    checkPublish,
  };
}
