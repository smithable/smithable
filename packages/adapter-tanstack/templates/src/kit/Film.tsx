import { useEffect, useRef, useState } from "react";
import { cn } from "#/lib/utils";
import { AiMarked, HeroMark, type PictureKind } from "./AiMark";
import { MovementButton, watchMovement } from "./Movement";
import { w } from "./words";

/**
 * A hero's film (docs/design/section-film.md): a short silent loop over its picture, which stays
 * under it and is all that shows until the film plays. It gets its file only while in view, in a
 * visible tab, for a visitor who asked neither for less motion nor to save data and has not paused
 * it; it shows from its first frame played, and on any failure the picture shows again. Written
 * only into an app with a film; the page hands it to the hero.
 */
export function Film(props: FilmProps) {
  // A new address resets the decoder and any failure, but keeps the visitor's choice.
  const [paused, setPaused] = useState(false);
  return (
    <FilmPlayer key={props.src} {...props} paused={paused} toggle={() => setPaused(!paused)} />
  );
}

type FilmProps = {
  src: string;
  /** A lower rendition of a stored film, for a screen at most 1280 device pixels wide. */
  smaller?: string;
  /** Made by an AI: the film's own origin, marked while it plays where the picture is marked. */
  generated?: boolean;
  kind?: PictureKind;
  /** Over a picture shown whole (split, inset): the film carries its own mark while it plays. */
  framed?: boolean;
};

function FilmPlayer({
  src,
  smaller,
  generated,
  kind,
  framed,
  paused,
  toggle,
}: FilmProps & { paused: boolean; toggle: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  // Nothing before the page runs scripts: static pages, print and no-script visitors get the picture.
  const [ready, setReady] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [still, setStill] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => setReady(true), []);
  useEffect(() => {
    const v = video.current;
    if (!v || failed) return;
    let attempt = 0;
    let running = false;
    const stop = watchMovement(v, paused, (state) => {
      setStill(state === "still");
      if (state !== "run") {
        running = false;
        attempt++;
        v.pause();
        if (state === "still") setPlaying(false);
        return;
      }
      if (running) return;
      running = true;
      if (!v.getAttribute("src"))
        v.src = smaller && innerWidth * devicePixelRatio <= 1280 ? smaller : src;
      const current = ++attempt;
      v.play().then(
        () => {
          if (attempt === current) setPlaying(true);
        },
        (error) => {
          if (attempt !== current) return;
          // The browser can interrupt playback before the tab reports that it is hidden.
          if (error?.name === "AbortError") running = false;
          else setFailed(true);
        },
      );
    });
    return () => {
      stop();
      attempt++;
      v.pause();
    };
    // ready: the video is there only from the render after it.
  }, [ready, src, smaller, paused, failed]);
  if (!ready || failed) return null;
  const film = (
    <video
      ref={video}
      muted
      loop
      playsInline
      aria-hidden
      tabIndex={-1}
      data-part="film"
      data-photo={framed ? "full" : "tone"}
      data-playing={playing ? "" : undefined}
      onError={() => setFailed(true)}
      className={cn(
        "absolute inset-0 size-full object-cover transition-opacity duration-(--motion-slow) print:hidden",
        // Over the picture and under the wash, also where it comes after the words (Landing.tsx).
        framed ? "rounded-[inherit]" : "-z-10 [[data-placed]_&]:-z-15",
        playing ? "opacity-100" : "opacity-0",
      )}
    />
  );
  return (
    <>
      {framed && generated ? (
        <AiMarked
          generated={generated}
          kind={kind}
          full
          className={cn("absolute inset-0 z-20 print:hidden", !playing && "invisible")}
        >
          {film}
        </AiMarked>
      ) : (
        <>
          {film}
          {playing && (
            <HeroMark generated={generated} kind={kind} besidePause className="print:hidden!" />
          )}
        </>
      )}
      {!still && (playing || paused) && (
        <MovementButton
          box={video}
          paused={paused}
          toggle={toggle}
          framed={framed}
          label={paused ? w.playFilm : w.pauseFilm}
        />
      )}
    </>
  );
}
