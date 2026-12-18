import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";
import { Welcome } from "./Welcome";

test.each([
  ["building", "Your app is building in the background."],
  ["ready", "Your app is ready. Take your time."],
] as const)(
  "the %s welcome starts in quiet mode with Continue and three named choices",
  (build, message) => {
    const startCall = vi.fn();
    const playVoiceSample = vi.fn();
    const html = renderToStaticMarkup(
      <Welcome
        build={build}
        speech={{
          blocked: false,
          call: "idle",
          canSpeak: true,
          canStartCall: true,
          endCall: vi.fn(),
          playVoiceSample,
          rate: 1,
          speaking: false,
          startCall,
          stopSpeaking: vi.fn(),
          voices: [{ value: "Daniel", label: "Voice 1" }],
          voice: "Daniel",
          where: "Your voice is written out on this computer.",
        }}
        onContinue={vi.fn()}
      />,
    );
    expect(html).toContain("Hi, I’m Smith.");
    expect(html).toContain("With speech");
    expect(html).toContain("Without speech");
    expect(html).toContain("As a call");
    expect(html).toContain("Continue");
    expect(html.match(/aria-pressed="false"/g)).toHaveLength(3);
    expect(html).toMatch(new RegExp(`role="status"[^>]*>.*${message}`));
    expect(html).not.toContain("Start call");
    expect(startCall).not.toHaveBeenCalled();
    expect(playVoiceSample).not.toHaveBeenCalled();
  },
);
