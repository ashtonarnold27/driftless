import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import type { Replay } from '../session/replay.ts';
import { Icon } from '../ui/icons.tsx';

/** Playing the whole past takes about this long, however much of it there is. */
const PLAYING_TIME = 9000;
const [FASTEST, SLOWEST] = [50, 500];

/** The controls for looking back: when, how much happened then, and a way to return to it. */
export function HistoryBar({ replay, onClose }: { replay: Replay; onClose: () => void }) {
  const index = useSyncExternalStore(
    (listener) => replay.onChange(listener),
    () => replay.index,
  );
  const { moments } = replay;
  const last = moments.length - 1;
  const [isPlaying, setIsPlaying] = useState(false);

  useEffect(() => {
    if (!isPlaying) return;
    const pace = Math.min(Math.max(PLAYING_TIME / moments.length, FASTEST), SLOWEST);
    const timer = setInterval(() => {
      replay.show(replay.index + 1);
      if (replay.index >= last) setIsPlaying(false);
    }, pace);
    return () => clearInterval(timer);
  }, [isPlaying, replay, moments.length, last]);

  useEffect(() => {
    const onKey = ({ key }: KeyboardEvent) => key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const play = () => {
    if (!isPlaying && index >= last) replay.show(0);
    setIsPlaying(!isPlaying);
  };
  const moment = moments[index];
  const isNow = index >= last;

  return (
    <section className="history" aria-label="History">
      <button
        type="button"
        className="quiet"
        aria-label={isPlaying ? 'Pause' : 'Play'}
        disabled={last < 1}
        onClick={play}
      >
        <Icon name={isPlaying ? 'pause' : 'play'} />
      </button>
      <div className="history-track">
        <Profile moments={moments} index={index} />
        <input
          type="range"
          aria-label="Moment"
          aria-valuetext={moment && formatMoment(moment.at)}
          min={0}
          max={Math.max(last, 0)}
          value={Math.max(index, 0)}
          disabled={last < 1}
          onChange={(event) => {
            setIsPlaying(false);
            replay.show(event.target.valueAsNumber);
          }}
        />
      </div>
      <p className="history-time">
        <strong>{moment ? formatMoment(moment.at) : 'Nothing yet'}</strong>
        <small>
          {!moment
            ? 'What you draw is remembered here'
            : isNow
              ? 'The latest version'
              : `${index + 1} of ${moments.length}`}
        </small>
      </p>
      <button
        type="button"
        className="primary"
        disabled={isNow}
        onClick={() => {
          replay.restore();
          onClose();
        }}
      >
        Restore
      </button>
      <button type="button" className="quiet" aria-label="Back to now" onClick={onClose}>
        <Icon name="close" size={18} />
      </button>
    </section>
  );
}

const [WIDTH, HEIGHT] = [1000, 34];

/** The past drawn like the profile of a walk: high where a lot changed, and flat where little did. */
function Profile({
  moments,
  index,
}: {
  moments: readonly { readonly changed: number }[];
  index: number;
}) {
  const line = useMemo(() => {
    const most = Math.max(...moments.map(({ changed }) => changed), 1);
    const points = moments.map(({ changed }, i) => {
      const x = moments.length > 1 ? (i / (moments.length - 1)) * WIDTH : 0;
      // Opening a file changes hundreds of shapes at once, next to which nothing else would show.
      const height = Math.log1p(changed) / Math.log1p(most);
      return `${x.toFixed(1)} ${(HEIGHT - 2 - height * (HEIGHT - 6)).toFixed(1)}`;
    });
    return points.length > 1 ? points : ['0 20', `${WIDTH} 20`];
  }, [moments]);
  const share = moments.length > 1 ? index / (moments.length - 1) : 1;
  return (
    <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} preserveAspectRatio="none" aria-hidden="true">
      <clipPath id="history-past">
        <rect width={share * WIDTH} height={HEIGHT} />
      </clipPath>
      <path className="profile-rest" d={`M${line.join('L')}`} />
      <g clipPath="url(#history-past)">
        <path className="profile-area" d={`M0 ${HEIGHT}L${line.join('L')}L${WIDTH} ${HEIGHT}z`} />
        <path className="profile-line" d={`M${line.join('L')}`} />
      </g>
    </svg>
  );
}

function formatMoment(at: number): string {
  const date = new Date(at);
  const isToday = date.toDateString() === new Date().toDateString();
  const time: Intl.DateTimeFormatOptions = { hour: 'numeric', minute: '2-digit' };
  if (isToday) return date.toLocaleTimeString(undefined, { ...time, second: '2-digit' });
  return date.toLocaleString(undefined, { ...time, day: 'numeric', month: 'short' });
}
