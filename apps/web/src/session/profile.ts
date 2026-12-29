import { COLORS, type ColorName } from '@driftless/board';

export interface Profile {
  readonly name: string;
  readonly color: ColorName;
}

const KEY = 'driftless:profile';
const FIRST = ['Quiet', 'Early', 'Amber', 'Limestone', 'River', 'Oak', 'Misty', 'Upland'];
const SECOND = ['Heron', 'Otter', 'Trout', 'Sandpiper', 'Badger', 'Fox', 'Warbler', 'Owl'];

export function loadProfile(): Profile {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '') as Partial<Profile>;
    if (typeof saved.name === 'string' && COLORS.includes(saved.color as ColorName)) {
      return saved as Profile;
    }
  } catch {
    // Nothing saved yet, or storage is turned off.
  }
  const pick = <T>(list: readonly T[]) => list[Math.floor(Math.random() * list.length)] as T;
  const profile = {
    name: `${pick(FIRST)} ${pick(SECOND)}`,
    // Black is left out, because a black cursor looks like one's own.
    color: pick(COLORS.filter((color) => color !== 'black')),
  };
  saveProfile(profile);
  return profile;
}

export function saveProfile(profile: Profile): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(profile));
  } catch {
    // The name then lasts until the tab closes.
  }
}
