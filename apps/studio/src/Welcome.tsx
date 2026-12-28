import { useEffect, useRef, useState } from "react";
import smithWave from "./brand/smith/smith-wave.webp";
import { PhoneIcon, SpeakerIcon, VoiceSettings } from "./speech/SpeechControls";
import type { Speech } from "./speech/useSpeech";
import "./welcome.css";

type Mode = "speech" | "text" | "call";
type Build = "building" | "ready";

export type WelcomeChoice = { mode: Mode; voice: string | undefined; rate: number };

type WelcomeSpeech = Pick<
  Speech,
  | "blocked"
  | "call"
  | "callNote"
  | "callProblem"
  | "canSpeak"
  | "canStartCall"
  | "endCall"
  | "playVoiceSample"
  | "rate"
  | "speaking"
  | "startCall"
  | "stopSpeaking"
  | "voice"
  | "voices"
  | "where"
>;

const modes = [
  { id: "speech", name: "With speech", hint: "I’ll read my replies aloud" },
  { id: "text", name: "Without speech", hint: "Read and type at your pace" },
  { id: "call", name: "As a call", hint: "Talk and listen hands-free" },
] as const;

const focus = "focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent";

export function Welcome({
  build,
  speech,
  onContinue,
  visible = true,
}: {
  build: Build;
  speech: WelcomeSpeech;
  onContinue: (choice: WelcomeChoice) => void;
  visible?: boolean;
}) {
  const [mode, setMode] = useState<Mode>();
  const [draftVoice, setDraftVoice] = useState<string>();
  const [draftRate, setDraftRate] = useState<number>();
  const voice = speech.voices.some((option) => option.value === draftVoice)
    ? draftVoice
    : speech.voice;
  const rate = draftRate ?? speech.rate;
  const greeting = useRef<HTMLHeadingElement>(null);
  const currentSpeech = useRef(speech);
  currentSpeech.current = speech;
  const transferCall = useRef(false);
  const focused = useRef(false);

  useEffect(() => {
    if (!visible) {
      currentSpeech.current.stopSpeaking();
      currentSpeech.current.endCall();
    } else if (!focused.current) {
      greeting.current?.focus();
      focused.current = true;
    }
  }, [visible]);

  useEffect(
    () => () => {
      currentSpeech.current.stopSpeaking();
      if (!transferCall.current) currentSpeech.current.endCall();
    },
    [],
  );

  const choose = (choice: Mode) => {
    if (choice !== "call") speech.endCall();
    if (choice === "speech") speech.playVoiceSample(voice, rate);
    else if (choice !== mode) speech.stopSpeaking();
    setMode(choice);
  };
  const advance = () => {
    const next =
      mode === "call" && speech.call === "active"
        ? "call"
        : mode === "speech" && speech.canSpeak
          ? "speech"
          : "text";
    transferCall.current = next === "call";
    if (!transferCall.current) speech.endCall();
    speech.stopSpeaking();
    onContinue({ mode: next, voice, rate });
  };

  return (
    <section className="smith-welcome" aria-labelledby="smith-welcome-greeting">
      <div className="smith-welcome-layout">
        <header className="smith-welcome-hero">
          <img alt="" src={smithWave} width={410} height={704} />
          <div className="smith-welcome-bubble">
            <h1 id="smith-welcome-greeting" tabIndex={-1} ref={greeting} className="outline-none">
              Hi, I’m Smith.
            </h1>
            <p>I'll help you build your app. How shall we talk?</p>
          </div>
        </header>
        <fieldset className="smith-welcome-choices">
          <legend className="sr-only">How to chat</legend>
          {modes.map(({ id, name, hint }) => (
            <button
              type="button"
              className={`smith-welcome-choice ${focus}`}
              key={id}
              aria-pressed={mode === id}
              onClick={() => choose(id)}
            >
              <ModeIcon mode={id} />
              <span>
                <strong>{name}</strong>
                <small>{hint}</small>
              </span>
              {mode === id && (
                <span className="smith-welcome-tick" aria-hidden="true">
                  ✓
                </span>
              )}
            </button>
          ))}
        </fieldset>
        {mode === "speech" ? (
          <section className="smith-welcome-details" aria-label="Speech sample">
            {speech.canSpeak ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="flex items-center gap-2 font-semibold text-accent" role="status">
                    <SpeakerIcon on />
                    {speech.speaking
                      ? "Playing a sample"
                      : speech.blocked
                        ? "The browser blocked the sample."
                        : "Voice preview"}
                  </p>
                  <button
                    className={`rounded-sm text-sm font-semibold text-accent ${focus}`}
                    type="button"
                    onClick={() => speech.playVoiceSample(voice, rate)}
                  >
                    Play sample
                  </button>
                </div>
                <div className="mt-2 grid grid-cols-[minmax(0,2fr)_minmax(5rem,1fr)] gap-3">
                  <VoiceSettings
                    roomy
                    voices={speech.voices}
                    voice={voice}
                    rate={rate}
                    where={speech.where}
                    onVoice={(name) => {
                      setDraftVoice(name);
                      speech.playVoiceSample(name, rate);
                    }}
                    onRate={(speed) => {
                      setDraftRate(speed);
                      speech.playVoiceSample(voice, speed);
                    }}
                  />
                </div>
                <p className="mt-2 text-fg-soft">Change either to hear it again.</p>
              </>
            ) : (
              <p role="status">A voice isn’t available yet. You can continue in text.</p>
            )}
          </section>
        ) : mode === "call" ? (
          <CallChoice speech={speech} />
        ) : (
          <p className="smith-welcome-note">
            {mode === "text"
              ? "I’ll write my replies. You can turn on speech anytime."
              : "If you skip this choice, I’ll stay quiet."}
          </p>
        )}
        <footer className="smith-welcome-footer">
          <button type="button" className={`smith-welcome-continue ${focus}`} onClick={advance}>
            Continue
            <svg
              aria-hidden="true"
              viewBox="0 0 24 24"
              className="size-5 shrink-0"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
            >
              <path d="M4 12h16m-6-6 6 6-6 6" />
            </svg>
          </button>
          <p className="flex items-center justify-center gap-2 text-sm text-fg-soft" role="status">
            <svg
              aria-hidden="true"
              viewBox="0 0 24 24"
              className="size-4 shrink-0 text-accent"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
            >
              <path d={build === "ready" ? "m4 12 5 5L20 6" : "M12 3a9 9 0 1 1-9 9m9-5v5l3 2"} />
            </svg>
            {build === "ready"
              ? "Your app is ready. Take your time."
              : "Your app is building in the background."}
          </p>
        </footer>
      </div>
    </section>
  );
}

function ModeIcon({ mode }: { mode: Mode }) {
  if (mode === "speech") return <SpeakerIcon on className="size-6 shrink-0 text-accent" />;
  if (mode === "call") return <PhoneIcon active={false} className="size-6 shrink-0 text-accent" />;
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className="size-6 shrink-0 text-accent"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinejoin="round"
    >
      <path d="M3 4h18v13H9l-5 4v-4H3zM7 9h10m-10 4h6" />
    </svg>
  );
}

function CallChoice({ speech }: { speech: WelcomeSpeech }) {
  const refused = speech.callProblem === "refused";
  const unavailable = !speech.canStartCall || speech.callProblem === "unavailable";
  const starting = speech.call === "starting";
  const active = speech.call === "active";
  const available = !unavailable && speech.canSpeak;
  return (
    <section className="smith-welcome-details" aria-label="Call settings">
      {starting || active ? (
        <>
          <p role="status">{starting ? speech.callNote : "The call is on."}</p>
          {starting && <p>{speech.where}</p>}
        </>
      ) : unavailable ? (
        <div role="status">
          <strong>No microphone is available.</strong>
          <p>Check that it is connected and allowed by your system.</p>
          <p>You can still choose speech or continue in text.</p>
        </div>
      ) : refused ? (
        <div role="status">
          <strong>Microphone access was refused.</strong>
          <p>
            Allow the microphone for this Studio address in your browser’s site settings, then try
            again.
          </p>
          <p>Continue keeps the chat in text.</p>
        </div>
      ) : (
        <>
          <strong>Start a call with Smith?</strong>
          <p>{speech.where}</p>
          <p>
            {speech.callNote ??
              (available
                ? "Start call asks for microphone access. Continue skips the call."
                : "A voice is needed for a call. You can continue in text.")}
          </p>
        </>
      )}
      {(starting || active || available) && (
        <button
          type="button"
          className={`mt-3 inline-flex min-h-9 items-center gap-2 rounded-sm font-semibold text-accent ${focus}`}
          onClick={starting || active ? speech.endCall : speech.startCall}
        >
          <PhoneIcon active={active} />
          {starting
            ? "Cancel call start"
            : active
              ? "End call"
              : refused
                ? "Try again"
                : "Start call"}
        </button>
      )}
    </section>
  );
}
