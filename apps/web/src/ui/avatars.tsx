import { THEMES, type ThemeName } from '@driftless/board';
import type { Person } from '../session/people.ts';

function initials(name: string): string {
  const words = name.trim().split(/\s+/);
  return words
    .slice(0, 2)
    .map((word) => [...word][0] ?? '')
    .join('')
    .toUpperCase();
}

export function Avatars({
  people,
  theme,
  following,
  onFollow,
}: {
  people: readonly Person[];
  theme: ThemeName;
  following: number | null;
  onFollow: (replica: number | null) => void;
}) {
  if (people.length === 0) return null;
  const shown = people.slice(0, 5);
  return (
    <ul className="avatars" aria-label="People here">
      {shown.map(({ replica, name, color }) => {
        const isFollowed = replica === following;
        return (
          <li key={replica}>
            <button
              type="button"
              aria-pressed={isFollowed}
              aria-label={isFollowed ? `Stop following ${name}` : `Follow ${name}`}
              title={isFollowed ? `Following ${name}` : `Follow ${name}`}
              style={{ '--ink': THEMES[theme].swatches[color].ink }}
              onClick={() => onFollow(isFollowed ? null : replica)}
            >
              {initials(name)}
            </button>
          </li>
        );
      })}
      {people.length > shown.length && (
        <li className="avatars-more">+{people.length - shown.length}</li>
      )}
    </ul>
  );
}
