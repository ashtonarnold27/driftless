import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { Doc, fade, type Step, Timeline } from '../src/index.ts';
import { fingerprint } from './helpers.ts';

/** Two people write, and a recorder takes down what changed at certain moments. */
const history = fc.array(
  fc.record({
    by: fc.nat(1),
    id: fc.constantFrom('a', 'b', 'c'),
    at: fc.nat(9),
    take: fc.boolean(),
  }),
  { minLength: 1, maxLength: 50 },
);

function record(edits: typeof history extends fc.Arbitrary<infer T> ? T : never) {
  const people = [new Doc(1), new Doc(2)] as const;
  const recorder = new Doc(3);
  const steps: Step[] = [];
  const looks: unknown[] = [];
  let before = recorder.vector;
  edits.forEach(({ by, id, at, take }, i) => {
    const doc = people[by] as Doc;
    if (at % 3 === 0) doc.removeText(id, 't', at, 2);
    else doc.insertText(id, 't', at, String(i));
    doc.set(id, 'v', i);
    recorder.merge(doc.deltaSince(recorder.vector));
    if (!take) return;
    steps.push({ at: i, delta: recorder.deltaSince(before) });
    looks.push(fingerprint(recorder));
    before = recorder.vector;
  });
  return { timeline: new Timeline(steps), looks };
}

describe('timeline', () => {
  it('shows the document as it was at every moment', async () => {
    await fc.assert(
      fc.property(history, (edits) => {
        const { timeline, looks } = record(edits);
        looks.forEach((look, i) => {
          expect(fingerprint(timeline.docAt(i))).toEqual(look);
        });
      }),
    );
  });

  it('shows the moments that are left just the same after thinning', async () => {
    await fc.assert(
      fc.property(
        history,
        fc.array(fc.boolean(), { minLength: 50, maxLength: 50 }),
        (edits, keep) => {
          const { timeline, looks } = record(edits);
          const thin = timeline.thin((_, index) => keep[index] === true);
          expect(thin.end.equals(timeline.end)).toBe(true);
          thin.steps.forEach(({ at }, i) => {
            const place = timeline.steps.findIndex((step) => step.at === at);
            expect(fingerprint(thin.docAt(i))).toEqual(looks[place]);
          });
        },
      ),
    );
  });

  it('forgets the details of long ago first', () => {
    const now = 100 * 24 * 3600e3;
    const times: number[] = [];
    for (let at = now - 90 * 24 * 3600e3; at < now; at += 30_000) times.push(at);
    const flags = fade(times, now);
    const left = times.filter((_, i) => flags[i]);
    expect(times.length).toBeGreaterThan(250_000);
    expect(left.length).toBeLessThan(600);
    expect(left.at(-1)).toBe(times.at(-1));
    expect(left.filter((at) => now - at < 3600e3).length).toBeGreaterThan(115);
    // Thinning again a moment later hardly changes anything.
    expect(fade(left, now).filter((flag) => !flag)).toHaveLength(0);
  });
});
