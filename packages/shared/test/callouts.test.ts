import { describe, expect, it } from 'vitest';
import {
  ALL_LINES,
  LOCK_IN_QUIPS,
  computeCallouts,
  flagCallout,
  lobbyCallout,
  isProfane,
  seededRand,
  type PlayerOutcome,
} from '../src';

const p = (id: string, outcome: PlayerOutcome['outcome'], over: Partial<PlayerOutcome> = {}): PlayerOutcome => ({
  id,
  nickname: `P-${id}`,
  outcome,
  tMs: outcome === 'right' ? 15000 : null, // slow by default, so "fast" has to be asked for
  streak: 0,
  ...over,
});

describe('the callout bank', () => {
  it('is kind: no insults, no swearing, every individual line names the player', () => {
    const unkind =
      /\b(stupid|dumb|idiot|moron|loser|retard|ugly|fat|trash|garbage|worthless|pathetic|clown|noob|failure)\b/i;
    for (const { kind, line } of ALL_LINES) {
      expect(unkind.test(line.text), line.text).toBe(false);
      expect(isProfane(line.text), line.text).toBe(false);
      expect(line.text.length, line.text).toBeLessThanOrEqual(140);
      expect(line.emoji.length).toBeGreaterThan(0);
      if (kind !== 'allCorrect' && kind !== 'allWrong') expect(line.text, line.text).toContain('{name}');
      if (kind === 'streak') expect(line.text).toContain('{streak}');
      if (line.ref)
        expect(line.ref, line.ref).toMatch(/^(Vine|Meme|Sound|Gaming|Trend|Show|Movie|Insta|Slang|Bollywood): /);
    }
  });
  it('is big enough that rounds do not repeat quickly', () => {
    const count = (k: string) => ALL_LINES.filter((l) => l.kind === k).length;
    expect(count('wrong')).toBeGreaterThanOrEqual(40);
    expect(count('none')).toBeGreaterThanOrEqual(18);
    expect(count('fast')).toBeGreaterThanOrEqual(18);
    expect(count('streak')).toBeGreaterThanOrEqual(14);
    expect(count('allCorrect')).toBeGreaterThanOrEqual(8);
    expect(count('allWrong')).toBeGreaterThanOrEqual(8);
    expect(ALL_LINES.filter((l) => l.line.ref?.startsWith('Insta')).length).toBeGreaterThanOrEqual(10);
    expect(ALL_LINES.filter((l) => l.line.ref?.startsWith('Slang')).length).toBeGreaterThanOrEqual(15);
    expect(ALL_LINES.some((l) => l.line.ref?.startsWith('Bollywood'))).toBe(true);
    expect(ALL_LINES.filter((l) => l.line.ref?.startsWith('Vine')).length).toBeGreaterThanOrEqual(4);
    expect(LOCK_IN_QUIPS.length).toBeGreaterThanOrEqual(12);
  });
});

describe('seededRand', () => {
  it('is repeatable for a seed and different across seeds', () => {
    const a = seededRand('x');
    const b = seededRand('x');
    expect([a(), a(), a()]).toEqual([b(), b(), b()]);
    expect(seededRand('x')()).not.toBe(seededRand('y')());
  });
});

describe('computeCallouts', () => {
  const room = [p('a', 'right', { tMs: 1500 }), p('b', 'wrong'), p('c', 'none'), p('d', 'right'), p('e', 'wrong')];

  it('gives every wrong or unanswered player their own line, naming them', () => {
    const r = computeCallouts({ seed: 'g:1', players: room, limitMs: 20000 });
    for (const id of ['b', 'c', 'e']) {
      const c = r.personal.get(id)!;
      expect(c.text).toContain(`P-${id}`);
      expect(c.playerId).toBe(id);
    }
    expect(r.personal.get('b')!.kind).toBe('wrong');
    expect(r.personal.get('c')!.kind).toBe('none');
    expect(r.personal.has('d')).toBe(false); // an ordinary correct answer needs no roast or cheer
  });

  it('is deterministic for the same question, so a re-sent reveal shows the same callout', () => {
    const a = computeCallouts({ seed: 'g:1', players: room, limitMs: 20000 });
    const b = computeCallouts({ seed: 'g:1', players: room, limitMs: 20000 });
    expect(a.spotlight).toEqual(b.spotlight);
  });

  it('picks a spotlight whose subject really had that outcome', () => {
    for (let q = 0; q < 60; q++) {
      const { spotlight } = computeCallouts({ seed: `g:${q}`, players: room, limitMs: 20000 });
      expect(spotlight).not.toBeNull();
      const who = room.find((x) => x.id === spotlight!.playerId)!;
      const expected = { wrong: 'wrong', none: 'none', fast: 'right', streak: 'right' }[
        spotlight!.kind as 'wrong' | 'none' | 'fast' | 'streak'
      ];
      expect(who.outcome).toBe(expected);
    }
  });

  it('varies who gets picked, and avoids the people spotlighted recently', () => {
    const chosen = new Set<string>();
    for (let q = 0; q < 80; q++)
      chosen.add(computeCallouts({ seed: `g:${q}`, players: room, limitMs: 20000 }).spotlight!.playerId!);
    expect(chosen.size).toBeGreaterThanOrEqual(3);
    for (let q = 0; q < 80; q++) {
      const s = computeCallouts({ seed: `h:${q}`, players: room, limitMs: 20000, avoid: ['b', 'c'] }).spotlight!;
      if (s.kind === 'wrong') expect(s.playerId).toBe('e'); // the only wrong player who was not recent
      if (s.kind === 'none') expect(s.playerId).toBe('c'); // nobody else to choose, so repetition is allowed
    }
  });

  it('honours the group moments, which need at least three players', () => {
    const allRight = computeCallouts({
      seed: 's',
      players: [p('a', 'right'), p('b', 'right'), p('c', 'right')],
      limitMs: 20000,
    });
    expect(allRight.spotlight!.kind).toBe('allCorrect');
    expect(allRight.spotlight!.playerId).toBeUndefined();
    const allWrong = computeCallouts({
      seed: 's',
      players: [p('a', 'wrong'), p('b', 'none'), p('c', 'wrong')],
      limitMs: 20000,
    });
    expect(allWrong.spotlight!.kind).toBe('allWrong');
    const tiny = computeCallouts({ seed: 's', players: [p('a', 'right'), p('b', 'right')], limitMs: 20000 });
    expect(tiny.spotlight).toBeNull(); // two correct players: nothing to say, and that is fine
  });

  it('celebrates fast answers and streak milestones', () => {
    const r = computeCallouts({
      seed: 'x',
      players: [
        p('a', 'right', { tMs: 800, streak: 5 }),
        p('b', 'right'), // two players only: no group moment, so the spotlight must go to the streak holder
      ],
      limitMs: 20000,
    });
    expect(r.spotlight!.playerId).toBe('a');
    expect(['fast', 'streak']).toContain(r.spotlight!.kind);
    // the person's own line is always the same as the room's spotlight when they are the spotlight
    expect(r.personal.get('a')).toEqual(r.spotlight);
    // a streak line carries the streak length
    const streakLine = computeCallouts({
      seed: 'x2',
      players: [p('a', 'right', { tMs: 15000, streak: 5 }), p('b', 'right', { tMs: 15000 })],
      limitMs: 20000,
    });
    expect(streakLine.spotlight!.kind).toBe('streak');
    expect(streakLine.spotlight!.text).toContain('5');
  });

  it('ignores voided answers (the flag already told that story)', () => {
    const r = computeCallouts({
      seed: 'x',
      players: [p('a', 'voided'), p('b', 'right'), p('c', 'right')],
      limitMs: 20000,
    });
    expect(r.personal.has('a')).toBe(false);
    expect(r.spotlight).toBeNull();
  });

  it('copes with an empty room', () => {
    expect(computeCallouts({ seed: 'x', players: [], limitMs: 20000 })).toEqual({
      spotlight: null,
      personal: new Map(),
    });
  });
});

describe('variety', () => {
  const room = [p('a', 'right'), p('b', 'wrong'), p('c', 'none'), p('d', 'right'), p('e', 'wrong')];

  it('never repeats a player’s personal line on consecutive questions, or within a full bank walk', () => {
    const seen: string[] = [];
    for (let q = 0; q < 30; q++) {
      const r = computeCallouts({ seed: '123456', index: q, players: room, limitMs: 20000 });
      seen.push(r.personal.get('b')!.text.replace('P-b', '{name}'));
    }
    for (let i = 1; i < seen.length; i++) expect(seen[i]).not.toBe(seen[i - 1]);
    expect(new Set(seen).size).toBeGreaterThanOrEqual(26); // almost no repeats in thirty questions
  });

  it('never plays the same spotlight line twice in a row across a game', () => {
    let prev = '';
    for (let q = 0; q < 40; q++) {
      const s = computeCallouts({ seed: '123456', index: q, players: room, limitMs: 20000 }).spotlight!;
      const text = s.text.replace(/P-[a-e]/, '{name}');
      if (s.kind === 'wrong') {
        expect(text).not.toBe(prev);
        prev = text;
      }
    }
  });

  it('only calls out a streak at milestones, not on every question of it', () => {
    const streakFor = (n: number) =>
      computeCallouts({
        seed: 'g',
        index: n,
        players: [p('a', 'right', { streak: n }), p('b', 'right'), p('c', 'right', { tMs: 15000 })],
        limitMs: 20000,
      });
    for (const n of [1, 2, 4, 6, 8, 9, 11, 12, 13, 14])
      expect(streakFor(n).personal.has('a'), `streak ${n}`).toBe(false);
    for (const n of [3, 5, 7, 10, 15, 20]) expect(streakFor(n).personal.get('a')!.kind, `streak ${n}`).toBe('streak');
  });

  it('shuffles differently for different games', () => {
    const lines = ['111111', '222222', '333333', '444444'].map(
      (seed) => computeCallouts({ seed, index: 0, players: room, limitMs: 20000 }).personal.get('b')!.text,
    );
    expect(new Set(lines).size).toBeGreaterThan(1);
  });
});

describe('lobbyCallout', () => {
  it('names the player everywhere the line mentions them, and walks the bank without repeats', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 16; i++) {
      const c = lobbyCallout('123456', i, 'Riya', 'p1');
      expect(c.kind).toBe('lobby');
      expect(c.playerId).toBe('p1');
      expect(c.text).toContain('Riya');
      expect(c.text).not.toContain('{name}');
      seen.add(c.text);
    }
    expect(seen.size).toBe(16);
  });
  it('fills every {name} in a line, not just the first', () => {
    // "Stocks in {name}" uses the name twice; walking the whole bank must never leave a placeholder.
    expect(ALL_LINES.some(({ line }) => line.text.split('{name}').length > 2)).toBe(true);
    for (let i = 0; i < 40; i++) expect(lobbyCallout('9', i, 'Riya', 'p').text).not.toMatch(/\{name\}/);
  });
});

describe('flagCallout', () => {
  it('pairs every flag line with an animated meme scene, and nothing else gets one', () => {
    for (const { kind, line } of ALL_LINES) {
      if (kind === 'flag') expect(line.meme, line.text).toBeTruthy();
      else expect(line.meme, line.text).toBeUndefined();
    }
    for (const sev of ['minor', 'moderate', 'major'] as const) {
      for (let i = 0; i < 12; i++) expect(flagCallout(sev, 'Riya', 'p', `f${i}`).meme).toBeTruthy();
    }
  });
  it('has lines for every severity and names the player', () => {
    for (const s of ['minor', 'moderate', 'major'] as const) {
      const c = flagCallout(s, 'Riya', 'p1', 'f0');
      expect(c.kind).toBe('flag');
      expect(c.text).toContain('Riya');
      expect(c.playerId).toBe('p1');
    }
  });
});
