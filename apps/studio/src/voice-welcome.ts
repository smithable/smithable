import type { Making } from "./api";

const KEY = "smithable:voice-welcome";

export function readVoiceWelcome(storage?: Pick<Storage, "getItem">): string | undefined {
  try {
    const saved = (storage ?? localStorage).getItem(KEY);
    return saved || undefined;
  } catch {
    return undefined;
  }
}

export function completeVoiceWelcome(key: string, storage?: Pick<Storage, "setItem">): void {
  try {
    (storage ?? localStorage).setItem(KEY, key);
  } catch {
    // Studio also remembers Continue in the open page.
  }
}

const PROJECT = "smithable:voice-welcome-project";

/** The ready project's name can differ from the construction placeholder's. */
export function readVoiceWelcomeProject(): string | undefined {
  try {
    return localStorage.getItem(PROJECT) || undefined;
  } catch {
    return undefined;
  }
}

export function linkVoiceWelcomeProject(project: string): void {
  try {
    localStorage.setItem(PROJECT, project);
  } catch {
    // The open page also keeps this project.
  }
}

export function voiceWelcome({
  completed,
  key,
  making,
  asMade,
  known,
  enabled,
}: {
  completed: string | undefined;
  key: string;
  making: Making | undefined;
  asMade: boolean;
  known: boolean;
  enabled: boolean;
}) {
  const pending = enabled && !completed && Boolean(making || (asMade && !known));
  const actionable =
    making?.stage === "failed" || (making?.stage === "asking" && Boolean(making.questions?.length));
  return {
    pending,
    visible: pending && !actionable,
    // For the project introduced on this screen, the look comes before its presentation.
    lookFirst: enabled && completed === key,
  };
}

/** A transferred call waits until the first presentation, walk and guide have handed off. */
export function welcomeInputPaused({
  presented,
  walking,
  overlaid,
  guideStarted,
}: {
  presented: boolean;
  walking: boolean;
  overlaid: boolean;
  guideStarted: boolean;
}): boolean {
  return !presented || walking || overlaid || !guideStarted;
}
