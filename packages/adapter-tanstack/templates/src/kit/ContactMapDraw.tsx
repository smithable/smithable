// Smithable app kit: ContactMap's drawing. Leaflet's canvas (BSD-2-Clause,
// public/maps/NOTICES.txt), in the theme's colours, again whenever the theme changes. The data is
// a GeoJSON feature collection from the cutter: each feature's "kind" (water, green, building,
// road, major, path, rail) picks its look, and a point with a "name" is a label shown from its
// "minzoom". Wheel zoom is off, so the page scrolls past; the zoom buttons are labelled.

import "leaflet/dist/leaflet.css";
import L from "leaflet";
import { useEffect, useRef, useState } from "react";
import { w } from "./words";

type Props = {
  src: string;
  sha256: string;
  point: { lat: number; lon: number };
  bounds: { south: number; west: number; north: number; east: number };
  place: string;
};

const hex = (bytes: ArrayBuffer) =>
  [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");

/** The theme's colours now; read again on every change of appearance. */
function palette() {
  const css = getComputedStyle(document.documentElement);
  const v = (name: string) => css.getPropertyValue(name).trim();
  return {
    land: v("--muted"),
    water: v("--accent"),
    green: v("--secondary"),
    building: v("--border"),
    road: v("--background"),
    major: v("--card"),
    line: v("--muted-foreground"),
    text: v("--foreground"),
    halo: v("--background"),
    pin: v("--primary"),
    button: v("--card"),
    buttonText: v("--card-foreground"),
  };
}

type Palette = ReturnType<typeof palette>;

function look(kind: unknown, p: Palette): L.PathOptions {
  switch (kind) {
    case "water":
      return { stroke: false, fill: true, fillColor: p.water, fillOpacity: 1 };
    case "green":
      return { stroke: false, fill: true, fillColor: p.green, fillOpacity: 1 };
    case "building":
      return { stroke: false, fill: true, fillColor: p.building, fillOpacity: 1 };
    case "major":
      return { color: p.major, weight: 6, fill: false };
    case "road":
      return { color: p.road, weight: 4, fill: false };
    case "rail":
      return { color: p.line, weight: 1.5, dashArray: "4 3", fill: false };
    default:
      return { color: p.line, weight: 1, fill: false };
  }
}

export default function ContactMapDraw({ src, sha256, point, bounds, place }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const element = box.current;
    if (!element) return;
    let map: L.Map | undefined;
    let stopped = false;
    const off: (() => void)[] = [];
    (async () => {
      const response = await fetch(src, {
        mode: "same-origin",
        credentials: "same-origin",
        redirect: "error",
      });
      if (!response.ok) throw new Error(String(response.status));
      const bytes = await response.arrayBuffer();
      // Only the data the app was built with: a changed or swapped file draws nothing.
      if (hex(await crypto.subtle.digest("SHA-256", bytes)) !== sha256) throw new Error("digest");
      const data = JSON.parse(new TextDecoder().decode(bytes)) as GeoJSON.FeatureCollection;
      if (stopped) return;
      const area = L.latLngBounds([bounds.south, bounds.west], [bounds.north, bounds.east]);
      map = L.map(element, {
        renderer: L.canvas(),
        scrollWheelZoom: false,
        // One finger scrolls the page; two move the map.
        dragging: !L.Browser.mobile,
        zoomControl: false,
        attributionControl: false,
        maxBounds: area.pad(0.1),
        minZoom: 14,
        maxZoom: 19,
      }).setView([point.lat, point.lon], 16);
      const zoom = L.control.zoom({ zoomInTitle: w.mapZoomIn, zoomOutTitle: w.mapZoomOut });
      zoom.addTo(map);
      const shapes = data.features.filter((f) => f.geometry?.type !== "Point");
      const labels = data.features.filter(
        (f) => f.geometry?.type === "Point" && typeof f.properties?.name === "string",
      );
      const layer = L.geoJSON(shapes as GeoJSON.Feature[], { interactive: false }).addTo(map);
      const names = L.layerGroup().addTo(map);
      const pin = L.circleMarker([point.lat, point.lon], {
        radius: 9,
        weight: 3,
        fillOpacity: 1,
        interactive: false,
      }).addTo(map);

      const paint = () => {
        const p = palette();
        element.style.background = p.land;
        layer.setStyle((f) => look(f?.properties?.kind, p));
        pin.setStyle({ color: p.halo, fillColor: p.pin });
        // Leaflet's zoom buttons are white in its own CSS: the theme's card instead.
        zoom.getContainer()?.style.setProperty("border-color", p.building);
        for (const a of zoom.getContainer()?.querySelectorAll("a") ?? []) {
          a.style.background = p.button;
          a.style.color = p.buttonText;
          a.style.borderColor = p.building;
        }
        drawLabels(p);
      };
      // Only labels for this zoom, inside the view, none over another (first come, first kept).
      const drawLabels = (p: Palette) => {
        if (!map) return;
        names.clearLayers();
        const view = map.getBounds();
        const z = map.getZoom();
        const taken: L.Bounds[] = [];
        for (const f of labels) {
          const [lon, lat] = (f.geometry as GeoJSON.Point).coordinates;
          if (Number(f.properties?.minzoom ?? 0) > z || !view.contains([lat, lon])) continue;
          const name = String(f.properties?.name);
          const at = map.latLngToContainerPoint([lat, lon]);
          const half = L.point(name.length * 3.5 + 4, 9);
          const room = L.bounds(at.subtract(half), at.add(half));
          if (taken.some((t) => t.intersects(room))) continue;
          taken.push(room);
          const label = document.createElement("span");
          label.textContent = name;
          label.style.cssText = `color:${p.text};text-shadow:0 0 3px ${p.halo},0 0 3px ${p.halo};font:500 12px system-ui,sans-serif;white-space:nowrap;transform:translate(-50%,-50%);display:inline-block`;
          names.addLayer(
            L.marker([lat, lon], {
              interactive: false,
              keyboard: false,
              icon: L.divIcon({ html: label, className: "", iconSize: [0, 0] }),
            }),
          );
        }
      };
      paint();
      map.on("moveend zoomend", () => drawLabels(palette()));
      const media = window.matchMedia("(prefers-color-scheme: dark)");
      const repaint = () => requestAnimationFrame(paint);
      window.addEventListener("sm-appearance", repaint);
      window.addEventListener("storage", repaint);
      media.addEventListener("change", repaint);
      off.push(() => {
        window.removeEventListener("sm-appearance", repaint);
        window.removeEventListener("storage", repaint);
        media.removeEventListener("change", repaint);
      });
    })().catch(() => {
      if (!stopped) setFailed(true);
    });
    return () => {
      stopped = true;
      for (const f of off) f();
      map?.remove();
    };
  }, [src, sha256, point.lat, point.lon, bounds.south, bounds.west, bounds.north, bounds.east]);

  if (failed)
    return (
      <p className="flex h-full items-center p-5 text-sm text-muted-foreground">{w.mapFailed}</p>
    );
  return <div ref={box} className="h-full w-full" title={w.mapOf(place)} />;
}
