import { describe, expect, it } from 'vitest';
import { Doc } from '../src/index.ts';
import { fingerprint, send, syncAll } from './helpers.ts';

const read = (doc: Doc) => doc.text('n', 't')?.toString();
const type = (doc: Doc, offset: number, text: string) => doc.insertText('n', 't', offset, text);

describe('shared text', () => {
  it('inserts and deletes like a string', () => {
    const doc = new Doc(1);
    type(doc, 0, 'hello world');
    type(doc, 5, ',');
    doc.removeText('n', 't', 7, 5);
    type(doc, 7, 'there');
    type(doc, 0, '> ');
    expect(read(doc)).toBe('> hello, there');
  });

  it('never interleaves two people typing in the same place', () => {
    const [a, b] = [new Doc(1), new Doc(2)];
    type(a, 0, 'Buy: .');
    send(a, b);
    for (const [i, char] of [...'milk '].entries()) type(a, 5 + i, char);
    for (const [i, char] of [...'eggs '].entries()) type(b, 5 + i, char);
    syncAll([a, b]);
    expect(read(a)).toBe(read(b));
    expect(['Buy: milk eggs .', 'Buy: eggs milk .']).toContain(read(a));
  });

  it('does not interleave text typed backwards either', () => {
    const [a, b] = [new Doc(1), new Doc(2)];
    for (const char of [...'milk'].reverse()) type(a, 0, char);
    for (const char of [...'eggs'].reverse()) type(b, 0, char);
    syncAll([a, b]);
    expect(['milkeggs', 'eggsmilk']).toContain(read(a));
  });

  it('keeps words typed inside a passage that somebody else deleted', () => {
    const [a, b] = [new Doc(1), new Doc(2)];
    type(a, 0, 'one two three');
    send(a, b);
    a.removeText('n', 't', 0, 13);
    type(b, 7, ' and a half');
    syncAll([a, b]);
    expect(read(a)).toBe(' and a half');
    expect(fingerprint(a)).toEqual(fingerprint(b));
  });

  it('agrees when two people delete the same characters', () => {
    const docs = [new Doc(1), new Doc(2), new Doc(3)] as const;
    type(docs[0], 0, 'abcdef');
    syncAll(docs);
    docs[0].removeText('n', 't', 1, 3);
    docs[1].removeText('n', 't', 2, 3);
    syncAll(docs);
    expect(read(docs[2])).toBe('af');
    expect(fingerprint(docs[0])).toEqual(fingerprint(docs[2]));
  });

  it('counts offsets the way a text field does, and never splits an emoji', () => {
    const doc = new Doc(1);
    type(doc, 0, 'a🌲b');
    type(doc, 3, '!');
    expect(read(doc)).toBe('a🌲!b');
    doc.removeText('n', 't', 1, 2);
    expect(read(doc)).toBe('a!b');
  });

  it('holds a caret in place while others type before it', () => {
    const [a, b] = [new Doc(1), new Doc(2)];
    type(a, 0, 'river');
    send(a, b);
    const anchor = a.text('n', 't')?.anchorAt(3) ?? null;
    type(b, 0, 'the ');
    send(b, a);
    expect(a.text('n', 't')?.offsetOf(anchor)).toBe(7);
  });

  it('survives a chain far longer than the call stack', () => {
    const doc = new Doc(1);
    type(doc, 0, 'x'.repeat(50_000));
    const copy = new Doc(2);
    send(doc, copy);
    expect(read(copy)).toHaveLength(50_000);
  });
});
