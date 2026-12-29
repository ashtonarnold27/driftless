import type { Editor, Point } from '@driftless/board';
import type { Room } from '@driftless/sync';
import type { PresenceState } from './people.ts';
import type { Profile } from './profile.ts';

const INTERVAL = 40;
const MAX_SELECTION = 100;

/** Tells others where this person's cursor is and what they have selected, 25 times a second at most. */
export class PresenceSender {
  readonly #room: Room;
  readonly #editor: Editor;
  readonly #stop: () => void;
  #profile: Profile;
  #cursor: Point | null = null;
  #timer: ReturnType<typeof setTimeout> | null = null;
  #last = '';

  constructor(room: Room, editor: Editor, profile: Profile) {
    this.#room = room;
    this.#editor = editor;
    this.#profile = profile;
    this.#stop = editor.onChange(() => this.#request());
    this.#send();
  }

  setCursor(cursor: Point | null): void {
    this.#cursor = cursor && { x: Math.round(cursor.x), y: Math.round(cursor.y) };
    this.#request();
  }

  setProfile(profile: Profile): void {
    this.#profile = profile;
    this.#request();
  }

  /** Says everything again, to people who have been told that this person left. */
  resend(): void {
    this.#last = '';
    this.#send();
  }

  stop(): void {
    this.#stop();
    if (this.#timer !== null) clearTimeout(this.#timer);
  }

  #request(): void {
    this.#timer ??= setTimeout(() => {
      this.#timer = null;
      this.#send();
    }, INTERVAL);
  }

  #send(): void {
    const { camera, view, selection, editing } = this.#editor;
    const state: PresenceState = {
      ...this.#profile,
      cursor: this.#cursor,
      selection: [...selection].slice(0, MAX_SELECTION),
      editing,
      camera: {
        x: Math.round(camera.x + view.w / camera.zoom / 2),
        y: Math.round(camera.y + view.h / camera.zoom / 2),
        zoom: Math.round(camera.zoom * 1000) / 1000,
      },
    };
    const text = JSON.stringify(state);
    if (text === this.#last) return;
    this.#last = text;
    this.#room.setPresence(state);
  }
}
