import { beforeEach, expect, test, vi } from "vitest";
import { startCallAudio } from "./call-audio";
import { type Detector, type Ear, loadDetector, openEar } from "./vad";

vi.mock("./vad", () => ({ loadDetector: vi.fn(), openEar: vi.fn() }));

const microphone = vi.mocked(openEar);
const download = vi.mocked(loadDetector);
const detector: Detector = { kind: "silero", detect: () => 0 };

function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

beforeEach(() => vi.resetAllMocks());

test.each(["microphone", "detector"])(
  "starts both tasks and waits after %s is ready",
  async (first) => {
    const ear = { settings: {}, stop: vi.fn() };
    const capture = deferred<Ear>();
    const model = deferred<Detector>();
    microphone.mockReturnValue(capture.promise);
    download.mockReturnValue(model.promise);
    const controller = new AbortController();
    const onChunk = vi.fn();
    const started = vi.fn();
    const pending = startCallAudio(controller, onChunk).then(started);
    expect(microphone).toHaveBeenCalledWith(onChunk, controller.signal);
    expect(download).toHaveBeenCalledWith(controller.signal);

    if (first === "microphone") capture.resolve(ear);
    else model.resolve(detector);
    await Promise.resolve();
    expect(started).not.toHaveBeenCalled();
    capture.resolve(ear);
    model.resolve(detector);
    await pending;
    expect(started).toHaveBeenCalledWith([ear, detector]);
    expect(ear.stop).not.toHaveBeenCalled();
  },
);

test("a denied microphone cancels the download and explains the permission", async () => {
  microphone.mockRejectedValue(new DOMException("denied", "NotAllowedError"));
  download.mockImplementation(
    (signal) =>
      new Promise((_, reject) =>
        signal?.addEventListener("abort", () => reject(signal.reason), { once: true }),
      ),
  );
  const controller = new AbortController();
  await expect(startCallAudio(controller, vi.fn())).rejects.toThrow(
    "Microphone access was refused",
  );
  expect(controller.signal.aborted).toBe(true);
});

test("a failed download ends the start and releases a microphone that arrives late", async () => {
  const capture = deferred<Ear>();
  const ear = { settings: {}, stop: vi.fn() };
  microphone.mockReturnValue(capture.promise);
  download.mockRejectedValue(new Error("offline"));
  const controller = new AbortController();

  await expect(startCallAudio(controller, vi.fn())).rejects.toThrow(
    "The voice detector could not be downloaded",
  );
  expect(controller.signal.aborted).toBe(true);
  capture.resolve(ear);
  await Promise.resolve();
  expect(ear.stop).toHaveBeenCalledOnce();
});

test("cancelling a start releases the microphone while the detector is still pending", async () => {
  const ear = { settings: {}, stop: vi.fn() };
  microphone.mockResolvedValue(ear);
  download.mockImplementation(
    (signal) =>
      new Promise((_, reject) =>
        signal?.addEventListener("abort", () => reject(signal.reason), { once: true }),
      ),
  );
  const controller = new AbortController();
  const pending = startCallAudio(controller, vi.fn());
  await Promise.resolve();
  controller.abort();
  await expect(pending).rejects.toHaveProperty("name", "AbortError");
  expect(ear.stop).toHaveBeenCalledOnce();
});
