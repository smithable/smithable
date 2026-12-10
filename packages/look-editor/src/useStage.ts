import { useEffect, useRef, useState } from "react";

export const PHONE = 390;
const GAP = 16;

export function useStage({
  width,
  beside,
  setWidth,
}: {
  width: number;
  beside: boolean;
  setWidth: (width: number) => void;
}) {
  // The frame at 100 %, scaled down only as much as the stage needs (both frames alike), and as
  // tall as the stage; its right edge drags the width.
  const stage = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState({ width: 1200, height: 700 });
  useEffect(() => {
    const element = stage.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setRoom({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const scale = Math.min(1, (room.width - GAP * 2) / (width + (beside ? PHONE + GAP : 0)));
  const height = Math.round(room.height / scale);
  const drag = (down: React.PointerEvent<HTMLDivElement>) => {
    const from = down.clientX;
    const was = width;
    const edge = down.currentTarget;
    edge.setPointerCapture(down.pointerId);
    const move = (event: PointerEvent) =>
      setWidth(Math.round(Math.min(1920, Math.max(320, was + (event.clientX - from) / scale))));
    const up = () => {
      edge.removeEventListener("pointermove", move);
      edge.removeEventListener("pointerup", up);
    };
    edge.addEventListener("pointermove", move);
    edge.addEventListener("pointerup", up);
  };
  return { stage, room, scale, height, drag };
}
