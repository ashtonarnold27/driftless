import type { Box, Point } from './geometry.ts';

/** `x` and `y` are the board position at the top left of the screen. */
export interface Camera {
  readonly x: number;
  readonly y: number;
  readonly zoom: number;
}

export interface Size {
  readonly w: number;
  readonly h: number;
}

export const MIN_ZOOM = 0.02;
export const MAX_ZOOM = 8;

export function clampZoom(zoom: number): number {
  return Math.min(Math.max(zoom, MIN_ZOOM), MAX_ZOOM);
}

export function toBoard(camera: Camera, { x, y }: Point): Point {
  return { x: camera.x + x / camera.zoom, y: camera.y + y / camera.zoom };
}

export function toScreen(camera: Camera, { x, y }: Point): Point {
  return { x: (x - camera.x) * camera.zoom, y: (y - camera.y) * camera.zoom };
}

export function visibleArea(camera: Camera, { w, h }: Size): Box {
  return { x: camera.x, y: camera.y, w: w / camera.zoom, h: h / camera.zoom };
}

/** Zooms while holding the board still under one point of the screen. */
export function zoomAt(camera: Camera, screen: Point, zoom: number): Camera {
  const next = clampZoom(zoom);
  const { x, y } = toBoard(camera, screen);
  return { x: x - screen.x / next, y: y - screen.y / next, zoom: next };
}

export function fitBox(box: Box, view: Size, padding: number, maxZoom = 1): Camera {
  const room = { w: Math.max(view.w - padding * 2, 50), h: Math.max(view.h - padding * 2, 50) };
  const scale = Math.min(room.w / Math.max(box.w, 1), room.h / Math.max(box.h, 1), maxZoom);
  const zoom = clampZoom(scale);
  return {
    x: box.x + box.w / 2 - view.w / zoom / 2,
    y: box.y + box.h / 2 - view.h / zoom / 2,
    zoom,
  };
}
