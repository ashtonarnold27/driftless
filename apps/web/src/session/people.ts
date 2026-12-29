import { type Camera, COLORS, type ColorName, clampZoom, type Point } from '@driftless/board';
import type { ReplicaId } from '@driftless/crdt';
import type { Room } from '@driftless/sync';

/** What each person tells the others while a board is open. */
export interface PresenceState {
  readonly name: string;
  readonly color: ColorName;
  readonly cursor: Point | null;
  readonly selection: readonly string[];
  readonly editing: string | null;
  /** The middle of what they are looking at, and how closely, for following them. */
  readonly camera: Camera;
}

export interface Person extends PresenceState {
  readonly replica: ReplicaId;
}

/** Everyone else on the board. Presence comes from other machines, so each field is checked. */
export function readPeople(room: Room): Person[] {
  const people: Person[] = [];
  for (const [replica, raw] of room.presence.others) {
    if (typeof raw !== 'object' || raw === null) continue;
    const state = raw as Record<string, unknown>;
    people.push({
      replica,
      name: typeof state.name === 'string' ? state.name.slice(0, 40) : 'Someone',
      color: COLORS.find((color) => color === state.color) ?? 'blue',
      cursor: readPoint(state.cursor),
      selection: Array.isArray(state.selection)
        ? state.selection.filter((id) => typeof id === 'string').slice(0, 200)
        : [],
      editing: typeof state.editing === 'string' ? state.editing : null,
      camera: readCamera(state.camera),
    });
  }
  return people.sort((a, b) => a.replica - b.replica);
}

function readPoint(value: unknown): Point | null {
  const { x, y } = (value ?? {}) as Partial<Point>;
  return Number.isFinite(x) && Number.isFinite(y) ? { x: x as number, y: y as number } : null;
}

function readCamera(value: unknown): Camera {
  const point = readPoint(value) ?? { x: 0, y: 0 };
  const { zoom } = (value ?? {}) as Partial<Camera>;
  return { ...point, zoom: clampZoom(Number.isFinite(zoom) ? (zoom as number) : 1) };
}
