// The voice detector in the browser (docs/design/smith-speech.md §4.1, §4.2): Silero through
// onnxruntime's WebAssembly runtime, whose two large files are fetched only when automatic mode
// starts, from Studio's own host when it serves them (hosted) and else from docs.smithable.ai,
// each checked against the hash Studio's build carries. The diagnostic can use a simple detector
// offline. A call needs the downloaded detector. Nothing comes from anyone else.
import { simpleDetector } from "./vad-core";

declare const __VAD__: { version: string; integrity: Record<string, string> } | undefined;
const ASSETS = typeof __VAD__ === "undefined" ? undefined : __VAD__;

async function fetchChecked(name: string, signal?: AbortSignal): Promise<ArrayBuffer> {
  if (!ASSETS) throw new Error("This build carries no voice detector files.");
  const integrity = ASSETS.integrity[name];
  let failure: unknown;
  for (const base of [
    `/vad/${ASSETS.version}/`,
    `https://docs.smithable.ai/vad/${ASSETS.version}/`,
  ])
    try {
      signal?.throwIfAborted();
      const response = await fetch(`${base}${name}`, {
        integrity,
        mode: "cors",
        signal: signal ?? null,
      });
      if (response.ok) return await response.arrayBuffer();
    } catch (error) {
      // A wrong hash or a host that does not answer: the next one.
      failure = error;
    }
  signal?.throwIfAborted();
  throw failure ?? new Error(`${name} could not be fetched.`);
}

export interface Detector {
  /** Silero, or the simple detector when Silero's files could not be had. */
  kind: "silero" | "simple";
  /** The probability that a 16 kHz frame of 512 samples is speech. */
  detect: (frame: Float32Array) => Promise<number> | number;
}

type Ort = typeof import("onnxruntime-web/wasm");
type Runtime = { ort: Ort; session: import("onnxruntime-web/wasm").InferenceSession };
let loaded: Runtime | undefined;
let loading: Promise<Runtime> | undefined;
let initialization = Promise.resolve();
// One session for the page; its runs one at a time (the runtime refuses two at once).
let runs: Promise<unknown> = Promise.resolve();

/**
 * A detector with its own state, for one listening (automatic mode, or one test): Silero, whose
 * files are reused after loading. The speech test can fall back to a simple detector. A call
 * supplies an abort signal and requires the downloaded detector.
 */
export async function loadDetector(signal?: AbortSignal): Promise<Detector> {
  try {
    signal?.throwIfAborted();
    let runtime = loaded;
    if (!runtime) {
      if (signal) runtime = await silero(signal);
      else {
        loading ??= silero();
        runtime = await loading;
      }
    }
    const { ort, session } = runtime;
    signal?.throwIfAborted();
    // Silero v5: a frame with the last 64 samples of the one before, and a state carried along.
    const sr = new ort.Tensor("int64", BigInt64Array.from([16000n]));
    let state = new ort.Tensor("float32", new Float32Array(256), [2, 1, 128]);
    let context = new Float32Array(64);
    return {
      kind: "silero",
      detect: async (frame) => {
        const input = new Float32Array(64 + frame.length);
        input.set(context);
        input.set(frame, 64);
        context = frame.slice(-64);
        const run = runs.then(() =>
          session.run({ input: new ort.Tensor("float32", input, [1, input.length]), state, sr }),
        );
        runs = run.catch(() => undefined);
        const out = await run;
        if (out.stateN) state = out.stateN as typeof state;
        return Number(out.output?.data[0] ?? 0);
      },
    };
  } catch (error) {
    if (signal) throw error;
    loading = undefined;
    return { kind: "simple", detect: simpleDetector() };
  }
}

async function silero(signal?: AbortSignal): Promise<Runtime> {
  const [ort, glue, wasm, model] = await Promise.all([
    import("onnxruntime-web/wasm"),
    import("onnxruntime-web/ort-wasm-simd-threaded.mjs?raw"),
    fetchChecked("ort-wasm-simd-threaded.wasm", signal),
    fetchChecked("silero_vad_v5.onnx", signal),
  ]);
  const runtime = initialization.then(async () => {
    signal?.throwIfAborted();
    if (loaded) return loaded;
    // The diagnostic and a call can finish downloading together. Only one configures the runtime.
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.wasmBinary = wasm;
    const loader = URL.createObjectURL(new Blob([glue.default], { type: "text/javascript" }));
    ort.env.wasm.wasmPaths = { mjs: loader };
    try {
      const session = await ort.InferenceSession.create(model);
      if (signal?.aborted) {
        await session.release();
        signal.throwIfAborted();
      }
      loaded = { ort, session };
      return loaded;
    } finally {
      URL.revokeObjectURL(loader);
    }
  });
  initialization = runtime.then(
    () => undefined,
    () => undefined,
  );
  return runtime;
}

export interface Ear {
  /** What the browser gave for the three constraints (§4.1), for the test mode. */
  settings: MediaTrackSettings;
  stop: () => void;
}

const WORKLET = `registerProcessor("smithable-ear", class extends AudioWorkletProcessor {
  process(inputs) { const c = inputs[0] && inputs[0][0]; if (c) this.port.postMessage(c.slice(0)); return true; }
});`;

/** Opens the microphone with the echo canceller, noise suppression and gain control on. */
export async function openEar(
  onChunk: (chunk: Float32Array, rate: number) => void,
  signal?: AbortSignal,
): Promise<Ear> {
  signal?.throwIfAborted();
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
  });
  let context: AudioContext | undefined;
  let stopped = false;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    for (const track of stream.getTracks()) track.stop();
    void context?.close().catch(() => undefined);
  };
  signal?.addEventListener("abort", stop, { once: true });
  try {
    signal?.throwIfAborted();
    const audio = new AudioContext();
    context = audio;
    // Safari can start the context suspended after the permission prompt.
    await audio.resume();
    signal?.throwIfAborted();
    const url = URL.createObjectURL(new Blob([WORKLET], { type: "text/javascript" }));
    try {
      await audio.audioWorklet.addModule(url);
    } finally {
      URL.revokeObjectURL(url);
    }
    signal?.throwIfAborted();
    const node = new AudioWorkletNode(audio, "smithable-ear");
    node.port.onmessage = (e: MessageEvent<Float32Array>) => onChunk(e.data, audio.sampleRate);
    // Pulled by the output at no volume, so the browser keeps it running.
    const silent = audio.createGain();
    silent.gain.value = 0;
    audio.createMediaStreamSource(stream).connect(node).connect(silent).connect(audio.destination);
  } catch (error) {
    stop();
    throw error;
  } finally {
    signal?.removeEventListener("abort", stop);
  }
  return { settings: stream.getAudioTracks()[0]?.getSettings() ?? {}, stop };
}
