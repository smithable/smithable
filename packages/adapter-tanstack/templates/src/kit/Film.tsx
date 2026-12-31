import { Pause, Play } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { cn } from "#/lib/utils";
import { AiMarked, HeroMark, type PictureKind } from "./AiMark";
import { w } from "./words";

/**
 * A hero's film (docs/design/section-film.md): a short silent loop over its picture, which stays
 * under it and is all that shows until the film plays. It gets its file only while in view, in a
 * visible tab, for a visitor who asked neither for less motion nor to save data and has not paused
 * it; it shows from its first frame played, and on any failure the picture shows again. Written
 * only into an app with a film; the page hands it to the hero.
 */
/**
 * A hero whose film changes while it stays on the page starts again with the new one: a player of
 * its own per address, so neither the old film nor an earlier failure is kept.
 */
export function Film(props: Parameters<typeof FilmPlayer>[0]) {
  return <FilmPlayer key={props.src} {...props} />;
}

function FilmPlayer({
  src,
  smaller,
  generated,
  kind,
  framed,
}: {
  src: string;
  /** A lower rendition of a stored film, for a screen at most 1280 device pixels wide. */
  smaller?: string;
  /** Made by an AI: the film's own origin, marked while it plays where the picture is marked. */
  generated?: boolean;
  kind?: PictureKind;
  /** Over a picture shown whole (split, inset): the film carries its own mark while it plays. */
  framed?: boolean;
}) {
  const video = useRef<HTMLVideoElement>(null);
  // Nothing before the page runs scripts: static pages, print and no-script visitors get the picture.
  const [ready, setReady] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [paused, setPaused] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => setReady(true), []);
  useEffect(() => {
    const v = video.current;
    if (!v || failed) return;
    const less = matchMedia("(prefers-reduced-motion: reduce)");
    // Data saving, where the browser tells it, heard as it changes, as reduced motion is.
    const connection = (navigator as { connection?: EventTarget & { saveData?: boolean } })
      .connection;
    let inView = false;
    const update = () => {
      if (less.matches || connection?.saveData === true) {
        v.pause();
        setPlaying(false);
        return;
      }
      if (inView && !paused && document.visibilityState === "visible") {
        if (!v.getAttribute("src"))
          v.src = smaller && innerWidth * devicePixelRatio <= 1280 ? smaller : src;
        // A play the page itself stopped (paused, scrolled away) is no failure; a blocked or
        // undecodable one is, and the picture shows.
        v.play().catch((error: Error) => error.name !== "AbortError" && setFailed(true));
      } else v.pause();
    };
    const seen = new IntersectionObserver((entries) => {
      inView = entries.at(-1)?.isIntersecting ?? false;
      update();
    });
    seen.observe(v);
    less.addEventListener("change", update);
    connection?.addEventListener?.("change", update);
    document.addEventListener("visibilitychange", update);
    return () => {
      seen.disconnect();
      less.removeEventListener("change", update);
      connection?.removeEventListener?.("change", update);
      document.removeEventListener("visibilitychange", update);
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
      onPlaying={() => setPlaying(true)}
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
      {(playing || paused) && (
        <button
          type="button"
          data-part="film-pause"
          aria-label={paused ? w.playFilm : w.pauseFilm}
          onClick={() => {
            const v = video.current;
            if (paused) setPaused(false);
            else {
              v?.pause();
              setPaused(true);
            }
          }}
          className={cn(
            "absolute bottom-3 z-30 flex size-10 items-center justify-center rounded-full bg-black/70 text-white focus-visible:outline-hidden hover:bg-black/80 focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-black print:hidden",
            // Clear of the picture's mark (bottom right) and of the shortcuts over the hero's foot.
            framed ? "left-3" : "right-3 [[data-shortcuts]_&]:bottom-16",
          )}
        >
          {paused ? (
            <Play aria-hidden className="size-5" />
          ) : (
            <Pause aria-hidden className="size-5" />
          )}
        </button>
      )}
    </>
  );
}
