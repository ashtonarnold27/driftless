import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { Doc, UndoManager } from '../src/index.ts';
import { send, syncAll } from './helpers.ts';

describe('undo', () => {
  it('steps back and forward through writes', () => {
    const doc = new Doc(1);
    const undo = new UndoManager(doc);
    for (const v of [1, 2, 3]) doc.set('n', 'v', v);
    undo.undo();
    undo.undo();
    expect(doc.get('n', 'v')).toBe(1);
    undo.undo();
    expect(doc.get('n', 'v')).toBeUndefined();
    while (undo.canRedo) undo.redo();
    expect(doc.get('n', 'v')).toBe(3);
  });

  it('treats a gesture as one step', () => {
    const doc = new Doc(1);
    const undo = new UndoManager(doc);
    doc.set('n', 'at', [0, 0]);
    undo.beginGroup();
    for (let x = 1; x < 50; x++) doc.set('n', 'at', [x, 0]);
    undo.endGroup();
    undo.undo();
    expect(doc.get('n', 'at')).toEqual([0, 0]);
  });

  it("leaves another person's newer write alone", () => {
    const [a, b] = [new Doc(1), new Doc(2)];
    const undo = new UndoManager(a);
    a.set('n', 'color', 'blue');
    a.set('n', 'color', 'red');
    send(a, b);
    b.set('n', 'color', 'green');
    send(b, a);
    undo.undo();
    expect(a.get('n', 'color')).toBe('green');
  });

  it('brings back a deleted thing together with edits made to it meanwhile', () => {
    const [a, b] = [new Doc(1), new Doc(2)];
    a.set('n', 'kind', 'note');
    a.set('n', 'color', 'blue');
    send(a, b);
    const undo = new UndoManager(a);
    a.set('n', 'kind', undefined);
    b.set('n', 'color', 'green');
    syncAll([a, b]);
    expect(b.get('n', 'kind')).toBeUndefined();
    undo.undo();
    send(a, b);
    expect(b.get('n', 'kind')).toBe('note');
    expect(b.get('n', 'color')).toBe('green');
  });

  it('restores deleted text around what somebody else typed', () => {
    const [a, b] = [new Doc(1), new Doc(2)];
    a.insertText('n', 't', 0, 'hello world');
    send(a, b);
    const undo = new UndoManager(a);
    a.removeText('n', 't', 0, 11);
    b.insertText('n', 't', 5, ' big');
    syncAll([a, b]);
    expect(a.text('n', 't')?.toString()).toBe(' big');
    undo.undo();
    send(a, b);
    expect(b.text('n', 't')?.toString()).toBe('hello big world');
    undo.redo();
    expect(a.text('n', 't')?.toString()).toBe(' big');
  });

  it('returns exactly to every earlier state when nobody else is editing', async () => {
    const edit = fc.oneof(
      fc.record({ type: fc.constant('set' as const), v: fc.nat(5) }),
      fc.record({
        type: fc.constant('type' as const),
        at: fc.nat(20),
        text: fc.string({ minLength: 1, maxLength: 4 }),
      }),
      fc.record({
        type: fc.constant('erase' as const),
        at: fc.nat(20),
        length: fc.integer({ min: 1, max: 5 }),
      }),
    );
    await fc.assert(
      fc.property(fc.array(edit, { maxLength: 25 }), (edits) => {
        const doc = new Doc(1);
        const undo = new UndoManager(doc);
        const look = () => [doc.get('n', 'v'), doc.text('n', 't')?.toString() ?? ''];
        const states = [look()];
        for (const e of edits) {
          const { vector } = doc;
          if (e.type === 'set') doc.set('n', 'v', e.v);
          else if (e.type === 'type') doc.insertText('n', 't', e.at, e.text);
          else doc.removeText('n', 't', e.at, e.length);
          if (!doc.vector.equals(vector)) states.push(look());
        }
        for (let round = 0; round < 2; round++) {
          for (let i = states.length - 2; i >= 0; i--) {
            expect(undo.undo()).toBe(true);
            expect(look()).toEqual(states[i]);
          }
          for (let i = 1; i < states.length; i++) {
            expect(undo.redo()).toBe(true);
            expect(look()).toEqual(states[i]);
          }
        }
      }),
      { numRuns: 500 },
    );
  });
});
