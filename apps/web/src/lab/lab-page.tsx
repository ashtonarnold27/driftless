import { useCallback, useEffect, useRef, useState } from 'react';
import { Outline } from '../stage/narrator.tsx';
import { Stage } from '../stage/stage.tsx';
import { Icon, Logo } from '../ui/icons.tsx';
import { toggleTheme, useTheme } from '../ui/theme.ts';
import { ToolRail } from '../ui/tool-rail.tsx';
import { Inspector } from './inspector.tsx';
import { type Copy, EXPERIMENTS, type Experiment, Lab, type Side } from './lab.ts';
import { Wire } from './wire.tsx';

type Phase = 'free' | 'running' | 'apart' | 'merged';

export function LabPage() {
  const theme = useTheme();
  const [lab, setLab] = useState<Lab | null>(null);
  const [experiment, setExperiment] = useState<Experiment | null>(null);
  const [phase, setPhase] = useState<Phase>('free');
  const [watched, setWatched] = useState<string | null>(null);
  const [latency, setLatency] = useState(150);
  const [side, setSide] = useState<Side>('left');
  const [, setVersion] = useState(0);
  const latest = useRef({ latency, lab });
  latest.current = { latency, lab };

  /** Starts again with two empty copies. */
  const reset = useCallback((): Lab => {
    latest.current.lab?.dispose();
    const next = new Lab(latest.current.latency);
    setLab(next);
    return next;
  }, []);

  const start = useCallback(
    async (chosen: Experiment) => {
      const next = reset();
      setExperiment(chosen);
      setPhase('running');
      const id = chosen.prepare(next.left);
      next.left.editor.undoManager.clear();
      setWatched(id);
      await until(next, () => next.right.doc.get(id, 'kind') !== undefined && next.isSame);
      await wait(500);
      if (next.isDisposed) return;
      next.setOnline(false);
      await chosen.run(next, id);
      if (!next.isDisposed) setPhase('apart');
    },
    [reset],
  );

  useEffect(() => {
    void start(EXPERIMENTS[0] as Experiment);
    return () => latest.current.lab?.dispose();
  }, [start]);

  useEffect(() => {
    if (!lab) return;
    // Many writes can arrive in one frame, and showing the last of them is enough.
    let request = 0;
    const refresh = () => {
      request ||= requestAnimationFrame(() => {
        request = 0;
        setVersion((version) => version + 1);
      });
    };
    const stops = [
      lab.onChange(refresh),
      lab.left.editor.onChange(refresh),
      lab.right.editor.onChange(refresh),
    ];
    return () => {
      cancelAnimationFrame(request);
      for (const stop of stops) stop();
    };
  }, [lab]);

  if (!lab) return null;
  const isSame = lab.isSame;
  if (phase === 'apart' && lab.isOnline && isSame) setPhase('merged');
  const copy = side === 'left' ? lab.left : lab.right;
  const [selected] = copy.editor.selection;

  return (
    <div className="lab">
      <header className="lab-bar">
        <a href="#/" className="home-link" aria-label="All boards">
          <Logo />
        </a>
        <h1>The lab</h1>
        <p>Two real copies of one board, joined by a wire you control. Draw on either one.</p>
        <button
          type="button"
          className="quiet"
          aria-label="Switch between day and night"
          onClick={toggleTheme}
        >
          <Icon name={theme === 'day' ? 'moon' : 'sun'} size={18} />
        </button>
      </header>

      <nav className="experiments" aria-label="Experiments">
        {EXPERIMENTS.map((each) => (
          <button
            key={each.id}
            type="button"
            aria-pressed={each === experiment}
            disabled={phase === 'running'}
            onClick={() => void start(each)}
          >
            {each.title}
          </button>
        ))}
        <button
          type="button"
          aria-pressed={experiment === null}
          disabled={phase === 'running'}
          onClick={() => {
            reset();
            setExperiment(null);
            setWatched(null);
            setPhase('free');
          }}
        >
          Blank boards
        </button>
      </nav>

      <main className="through">
        <div className="bench">
          <ToolRail editor={copy.editor} />
          <CopyPanel
            copy={lab.left}
            lab={lab}
            isActive={side === 'left'}
            onEnter={() => setSide('left')}
          />
          <Wire
            lab={lab}
            latency={latency}
            isUrgent={phase === 'apart' && !lab.isOnline}
            onLatency={(value) => {
              setLatency(value);
              lab.wire.conditions.latency = value;
            }}
          />
          <CopyPanel
            copy={lab.right}
            lab={lab}
            isActive={side === 'right'}
            onEnter={() => setSide('right')}
          />
        </div>

        <section className="lab-notes">
          <div className="lab-story" aria-live="polite">
            <Story phase={phase} experiment={experiment} isOnline={lab.isOnline} isSame={isSame} />
          </div>
          <Inspector lab={lab} id={selected ?? watched} />
        </section>
      </main>
    </div>
  );
}

function CopyPanel({
  copy,
  lab,
  isActive,
  onEnter,
}: {
  copy: Copy;
  lab: Lab;
  isActive: boolean;
  onEnter: () => void;
}) {
  const theme = useTheme();
  const { editor, room, presence, letter } = copy;
  return (
    <section
      className="copy-panel"
      data-active={isActive || undefined}
      aria-label={`Copy ${letter}`}
      onPointerEnter={onEnter}
      onPointerDownCapture={onEnter}
    >
      <h2>
        Copy {letter}
        <span>{lab.isOnline ? 'Online' : 'Offline'}</span>
      </h2>
      <div className="sheet">
        <Stage
          editor={editor}
          room={room}
          theme={theme}
          label={`Copy ${letter}`}
          ownsKeyboard={isActive}
          onCursor={(point) => presence.setCursor(point)}
          onReady={() => {
            const { w, h } = editor.view;
            const zoom = Math.min(w / 760, h / 520, 1);
            editor.setCamera({ x: -w / zoom / 2, y: -h / zoom / 2, zoom });
          }}
        />
        <Outline editor={editor} label={`What is on copy ${letter}`} />
      </div>
    </section>
  );
}

function Story({
  phase,
  experiment,
  isOnline,
  isSame,
}: {
  phase: Phase;
  experiment: Experiment | null;
  isOnline: boolean;
  isSame: boolean;
}) {
  if (!experiment || phase === 'free') {
    return (
      <>
        <h2>{isOnline ? 'Connected' : isSame ? 'Cut, and still the same' : 'Drifting apart'}</h2>
        <p>
          {isOnline
            ? 'Whatever you draw on one copy appears on the other. Cut the wire, change both, then join it again.'
            : 'Each copy carries on by itself. Join the wire when you want to see them merge.'}
        </p>
      </>
    );
  }
  if (phase === 'merged') {
    return (
      <>
        <h2>The same again</h2>
        <p>{experiment.after}</p>
      </>
    );
  }
  return (
    <>
      <h2>{phase === 'apart' ? 'Two different boards' : 'The wire is cut'}</h2>
      <p>
        {experiment.during}
        {phase === 'apart' && ' Join the wire to merge them.'}
      </p>
    </>
  );
}

function wait(duration: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, duration));
}

async function until(lab: Lab, isTrue: () => boolean): Promise<void> {
  while (!lab.isDisposed && !isTrue()) await wait(30);
}
