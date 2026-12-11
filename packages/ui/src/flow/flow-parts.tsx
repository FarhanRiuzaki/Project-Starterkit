import { useReactFlow, useViewport } from "@xyflow/react";
import { useSyncExternalStore } from "react";
import { Button } from "../ui/button";

const coarsePointer = "(pointer: coarse)";
function observePointer(change: () => void) {
  const query = window.matchMedia(coarsePointer);
  query.addEventListener("change", change);
  return () => query.removeEventListener("change", change);
}

/** Keep zoomed touch controls at their minimum physical size. */
export function useMinimumZoom() {
  const coarse = useSyncExternalStore(observePointer, () => window.matchMedia(coarsePointer).matches, () => true);
  return coarse ? 1 : 0.5;
}

export const initialViewport = { x: 24, y: 24, zoom: 1 };
export const maximumZoom = 2;

export function CanvasControls({ minZoom, onReset }: { minZoom: number; onReset: () => void }) {
  const flow = useReactFlow();
  const { zoom } = useViewport();
  return <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Canvas view">
    <Button type="button" size="sm" variant="secondary" disabled={zoom >= maximumZoom} onClick={() => void flow.zoomIn()}>Zoom in</Button>
    <Button type="button" size="sm" variant="secondary" disabled={zoom <= minZoom} onClick={() => void flow.zoomOut()}>Zoom out</Button>
    <Button type="button" size="sm" variant="secondary" onClick={() => { onReset(); void flow.setViewport(initialViewport); }}>Reset layout</Button>
  </div>;
}
