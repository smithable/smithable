import { type Ear, loadDetector, openEar } from "./vad";

export const callStartingNote =
  "Preparing the microphone and voice detector. The call has not started yet.";

const detectorFailure =
  "The voice detector could not be downloaded. Check your connection and try again. You can type instead.";

/** Start both tasks from the phone press, releasing the microphone if either task fails. */
export async function startCallAudio(
  controller: AbortController,
  onChunk: Parameters<typeof openEar>[0],
) {
  const { signal } = controller;
  signal.throwIfAborted();
  let opened: Ear | undefined;
  const stop = () => opened?.stop();
  signal.addEventListener("abort", stop, { once: true });
  try {
    return await Promise.all([
      openEar(onChunk, signal).then(
        (ear) => {
          if (signal.aborted) {
            ear.stop();
            signal.throwIfAborted();
          }
          opened = ear;
          return ear;
        },
        (error: unknown) => {
          signal.throwIfAborted();
          throw new Error(
            error instanceof DOMException && error.name === "NotAllowedError"
              ? "Microphone access was refused. Allow the microphone for this Studio address in your browser's site settings, then try again. You can type instead."
              : "The microphone could not be opened. Check that it is connected and allowed, then try again. You can type instead.",
            { cause: error },
          );
        },
      ),
      loadDetector(signal).catch((error: unknown) => {
        signal.throwIfAborted();
        throw new Error(detectorFailure, { cause: error });
      }),
    ]);
  } catch (error) {
    controller.abort();
    throw error;
  } finally {
    signal.removeEventListener("abort", stop);
  }
}
