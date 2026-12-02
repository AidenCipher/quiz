import { describe, expect, it } from 'vitest';
import { makeHint } from '../src';

describe('makeHint', () => {
  it('shows the first letter of each word and a gap for every other letter', () => {
    expect(makeHint('Mumbai')).toEqual({ pattern: 'M _ _ _ _ _', spoken: '6 letters, starts with M' });
    expect(makeHint('New Delhi')!.pattern).toBe('N _ _   D _ _ _ _');
    expect(makeHint('New Delhi')!.spoken).toBe('2 words, 8 letters, starts with N');
  });
  it('keeps punctuation, lower-case first letters become capitals, and numbers say digits', () => {
    expect(makeHint("o'clock")!.pattern).toBe("O ' C _ _ _ _");
    expect(makeHint('1947')).toEqual({ pattern: '1 _ _ _', spoken: '4 digits, starts with 1' });
  });
  it('gives only the length for one- or two-character answers, and nothing for empty ones', () => {
    expect(makeHint('Au')).toEqual({ pattern: '_ _', spoken: '2 letters' });
    expect(makeHint('7')).toEqual({ pattern: '_', spoken: '1 digit' });
    expect(makeHint('   ')).toBeNull();
  });
});
