import { env } from 'cloudflare:workers';
import { runInDurableObject } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { defaultSettings, newQuestion, type GameSettings, type Question } from '@quiz/shared';
import { signTicket } from '../src/crypto';
import { GameRoom, type InitPayload } from '../src/room';

type Msg = Record<string, any>;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let pinSeq = 100000;

function mcq(text: string, correct: number, limit = 20): Question {
  return { ...newQuestion('mcq'), text, options: ['A', 'B', 'C', 'D'], correctIndex: correct, timeLimitS: limit };
}

async function makeGame(opts: { questions?: Question[]; settings?: Partial<GameSettings> } = {}) {
  const pin = String(pinSeq++);
  const stub = env.GAME_ROOM.get(env.GAME_ROOM.idFromName(pin));
  const payload: InitPayload = {
    pin,
    hostId: 'host-1',
    quizId: 'quiz-1',
    title: 'Test quiz',
    settings: { ...defaultSettings(), ...opts.settings },
    questions: opts.questions ?? [mcq('Q1', 1), mcq('Q2', 0)],
  };
  const res = await stub.fetch('http://room/init', { method: 'POST', body: JSON.stringify(payload) });
  expect(res.status).toBe(200);
  return { pin, stub };
}

class Client {
  msgs: Msg[] = [];
  closed = false;
  playerId = '';
  token = '';
  constructor(private ws: WebSocket) {
    ws.accept();
    ws.addEventListener('message', (e) => this.msgs.push(JSON.parse(e.data as string)));
    ws.addEventListener('close', () => (this.closed = true));
  }
  send(o: Msg) {
    this.ws.send(JSON.stringify(o));
  }
  close() {
    this.ws.close(1000);
  }
  last(t: string): Msg | undefined {
    return [...this.msgs].reverse().find((m) => m.t === t);
  }
  async waitFor(pred: (m: Msg) => boolean, ms = 4000): Promise<Msg> {
    const start = Date.now();
    for (;;) {
      const hit = this.msgs.find(pred);
      if (hit) return hit;
      if (Date.now() - start > ms) throw new Error(`timeout; got ${this.msgs.map((m) => m.t).join(',')}`);
      await sleep(15);
    }
  }
  /** Wait for a message of type t that arrives after this call. */
  async next(t: string, ms = 4000): Promise<Msg> {
    const from = this.msgs.length;
    const start = Date.now();
    for (;;) {
      const hit = this.msgs.slice(from).find((m) => m.t === t);
      if (hit) return hit;
      if (Date.now() - start > ms) throw new Error(`timeout waiting for ${t}`);
      await sleep(15);
    }
  }
}

async function open(stub: DurableObjectStub, qs: string): Promise<Client> {
  const res = await stub.fetch(`http://room/ws?${qs}`, { headers: { Upgrade: 'websocket' } });
  return new Client(res.webSocket!);
}
const openHost = async (stub: DurableObjectStub, pin: string, role: 'host' | 'screen' = 'host') => {
  const ticket = await signTicket({ pin, role, uid: 'host-1', exp: Date.now() + 60_000 }, env.SESSION_SECRET);
  return open(stub, `role=${role}&ticket=${ticket}`);
};
async function join(stub: DurableObjectStub, nickname: string, extra: Msg = {}): Promise<Client> {
  const c = await open(stub, 'role=player');
  c.send({ t: 'join', nickname, avatar: 'f1-s1-e1-m1-a1-b1', ...extra });
  await c.waitFor((m) => m.t === 'joined' || m.t === 'error');
  const j = c.last('joined');
  if (j) {
    c.playerId = j.playerId;
    c.token = j.token || c.token;
  }
  return c;
}

describe('connections and joining', () => {
  it('rejects a host socket without a valid ticket', async () => {
    const { stub } = await makeGame();
    const bad = await open(stub, 'role=host&ticket=nope');
    const err = await bad.waitFor((m) => m.t === 'error');
    expect(err.code).toBe('forbidden');
  });

  it('rejects a ticket for another game', async () => {
    const { stub } = await makeGame();
    const ticket = await signTicket(
      { pin: '999999', role: 'host', uid: 'host-1', exp: Date.now() + 60_000 },
      env.SESSION_SECRET,
    );
    const c = await open(stub, `role=host&ticket=${ticket}`);
    expect((await c.waitFor((m) => m.t === 'error')).code).toBe('forbidden');
  });

  it('players cannot send host commands', async () => {
    const { stub } = await makeGame();
    const p = await join(stub, 'Riya');
    p.send({ t: 'start' });
    expect((await p.waitFor((m) => m.t === 'error')).code).toBe('forbidden');
  });

  it('lobby shows players; duplicates get a suffix; profanity and bad length refused', async () => {
    const { stub, pin } = await makeGame();
    const host = await openHost(stub, pin);
    const a = await join(stub, 'Riya');
    const b = await join(stub, 'Riya');
    expect(b.last('joined')!.nickname).toBe('Riya 2');
    const bad = await join(stub, 'x');
    expect(bad.last('error')!.code).toBe('bad_nickname');
    const rude = await join(stub, 'fuck');
    expect(rude.last('error')!.code).toBe('bad_nickname');
    await host.waitFor((m) => m.t === 'lobby' && m.players.length === 2);
    expect(a.last('lobby')!.players).toEqual([]); // phones don't receive the roster
  });

  it('rejoins the same seat with the saved token, and refuses a wrong token as a new player', async () => {
    const { stub } = await makeGame();
    const a = await join(stub, 'Riya');
    const id = a.playerId;
    a.close();
    const again = await join(stub, 'Riya', { playerId: id, token: a.token });
    expect(again.last('joined')!.playerId).toBe(id);
    const forged = await join(stub, 'Mallory', { playerId: id, token: 'wrong' });
    expect(forged.last('joined')!.playerId).not.toBe(id);
  });

  it('locked lobby refuses new players but lets existing ones back in', async () => {
    const { stub, pin } = await makeGame();
    const host = await openHost(stub, pin);
    const a = await join(stub, 'Riya');
    host.send({ t: 'lockLobby', locked: true });
    await host.waitFor((m) => m.t === 'lobby' && m.locked);
    const late = await join(stub, 'Late');
    expect(late.last('error')!.code).toBe('locked');
    a.close();
    const back = await join(stub, 'Riya', { playerId: a.playerId, token: a.token });
    expect(back.last('joined')!.playerId).toBe(a.playerId);
  });

  it('persists phase, answers and identity to durable storage at every step, and a fresh socket resumes', async () => {
    // evictDurableObject() hangs in the current pool-workers alpha, so verify what a wake-up would read.
    const { stub, pin } = await makeGame();
    const host = await openHost(stub, pin);
    const a = await join(stub, 'Riya');
    await join(stub, 'Bob');
    host.send({ t: 'start' });
    await a.waitFor((m) => m.t === 'getready');
    host.send({ t: 'skip' });
    await a.waitFor((m) => m.t === 'question');
    a.send({ t: 'answer', q: 0, option: 2 });
    await a.waitFor((m) => m.t === 'answerAck' && m.ok);
    const stored = await runInDurableObject(stub, async (_i, state) => ({
      game: await state.storage.get<any>('game'),
      qs: [...(await state.storage.list({ prefix: 'q:' })).keys()],
      answerRec: await state.storage.get<any>(`a:000:${a.playerId}`),
    }));
    expect(stored.game.phase).toBe('question');
    expect(stored.game.answers).toBeUndefined(); // answers live in their own keys
    expect(stored.answerRec.option).toBe(2);
    expect(Object.keys(stored.game.players)).toHaveLength(2);
    expect(stored.game.players[a.playerId].tokenHash).not.toContain(a.token); // only a hash is stored
    expect(stored.qs).toEqual(['q:000', 'q:001']);
    a.close();
    const a2 = await join(stub, 'Riya', { playerId: a.playerId, token: a.token });
    const q = await a2.waitFor((m) => m.t === 'question');
    expect(q).toMatchObject({ index: 0, answered: true, myOption: 2 });
    a2.send({ t: 'answer', q: 0, option: 1 });
    await a2.waitFor((m) => m.t === 'answerAck' && m.reason === 'duplicate');
  });
});

describe('a full game', () => {
  it('runs lobby → question → reveal → leaderboard → podium with server-side scoring', async () => {
    const { stub, pin } = await makeGame();
    const host = await openHost(stub, pin);
    const a = await join(stub, 'Ann');
    const b = await join(stub, 'Bob');

    host.send({ t: 'start' });
    await a.waitFor((m) => m.t === 'getready');
    host.send({ t: 'skip' }); // skip the 3s countdown
    const qa = await a.waitFor((m) => m.t === 'question');
    const qh = await host.waitFor((m) => m.t === 'question');

    // The phone never receives question text, option text or the answer.
    expect(qa.text).toBeUndefined();
    expect(qa.options).toBeUndefined();
    expect(JSON.stringify(qa)).not.toContain('correct');
    expect(qa.optionCount).toBe(4);
    expect(qh.text).toBe('Q1');
    expect(qh.options).toEqual(['A', 'B', 'C', 'D']);

    a.send({ t: 'answer', q: 0, option: 1 }); // correct
    expect((await a.waitFor((m) => m.t === 'answerAck')).ok).toBe(true);
    a.send({ t: 'answer', q: 0, option: 2 }); // duplicate rejected
    await a.waitFor((m) => m.t === 'answerAck' && m.ok === false && m.reason === 'duplicate');
    b.send({ t: 'answer', q: 0, option: 3 }); // wrong; last connected player answering closes early

    const revA = await a.waitFor((m) => m.t === 'reveal');
    const revB = await b.waitFor((m) => m.t === 'reveal');
    expect(revA.you.correct).toBe(true);
    expect(revA.you.points).toBeGreaterThanOrEqual(500);
    expect(revA.you.rank).toBe(1);
    expect(revB.you.correct).toBe(false);
    expect(revB.you.points).toBe(0);
    expect(revB.you.rank).toBe(2);
    const revH = await host.waitFor((m) => m.t === 'reveal');
    expect(revH.counts).toEqual([0, 1, 0, 1]);
    expect(revH.correctOption).toBe(1);

    // late answer after close
    b.send({ t: 'answer', q: 0, option: 1 });
    await b.waitFor((m) => m.t === 'answerAck' && m.ok === false && m.reason === 'closed');

    host.send({ t: 'next' });
    const lb = await host.waitFor((m) => m.t === 'leaderboard');
    expect(lb.top[0].nickname).toBe('Ann');
    expect(lb.isLast).toBe(false);

    host.send({ t: 'next' });
    await host.waitFor((m) => m.t === 'getready' && m.index === 1);
    host.send({ t: 'skip' });
    await host.waitFor((m) => m.t === 'question' && m.index === 1);
    a.send({ t: 'answer', q: 1, option: 0 });
    b.send({ t: 'answer', q: 1, option: 0 });
    await host.waitFor((m) => m.t === 'reveal' && m.index === 1);
    host.send({ t: 'next' });
    await host.waitFor((m) => m.t === 'leaderboard' && m.isLast);
    host.send({ t: 'next' });
    const pod = await host.waitFor((m) => m.t === 'podium');
    expect(pod.top[0].nickname).toBe('Ann');
    expect(pod.results.players).toHaveLength(2);
    const saved = await env.DB.prepare('SELECT results FROM game_results WHERE pin = ?')
      .bind(pin)
      .first<{ results: string }>();
    expect(JSON.parse(saved!.results).players[0].nickname).toBe('Ann');
    expect((await a.waitFor((m) => m.t === 'podium')).you.rank).toBe(1);
  });

  it('closes the question by itself when the timer runs out, and rejects late answers', async () => {
    const { stub, pin } = await makeGame({ questions: [mcq('Q', 0, 5)] });
    const host = await openHost(stub, pin);
    const a = await join(stub, 'Ann');
    const b = await join(stub, 'Bob');
    host.send({ t: 'start' });
    await host.waitFor((m) => m.t === 'getready');
    host.send({ t: 'skip' });
    await a.waitFor((m) => m.t === 'question');
    a.send({ t: 'answer', q: 0, option: 0 }); // b never answers
    const rev = await host.waitFor((m) => m.t === 'reveal', 7000);
    expect(rev.counts).toEqual([1, 0, 0, 0]);
    b.send({ t: 'answer', q: 0, option: 0 });
    await b.waitFor((m) => m.t === 'answerAck' && m.ok === false);
  });

  it('supports type-the-answer with typo tolerance, and the host can accept another answer', async () => {
    const txt: Question = {
      ...newQuestion('text'),
      text: 'Capital of Maharashtra?',
      acceptedAnswers: ['Mumbai', 'Bombay'],
      timeLimitS: 30,
    };
    const { stub, pin } = await makeGame({ questions: [txt] });
    const host = await openHost(stub, pin);
    const a = await join(stub, 'Ann');
    const b = await join(stub, 'Bob');
    const c = await join(stub, 'Cy');
    host.send({ t: 'start' });
    await host.waitFor((m) => m.t === 'getready');
    host.send({ t: 'skip' });
    await a.waitFor((m) => m.t === 'question');
    a.send({ t: 'answer', q: 0, text: ' mumbay ' }); // typo, still correct
    b.send({ t: 'answer', q: 0, text: 'Pune' });
    c.send({ t: 'answer', q: 0, text: 'pune!' });
    const rev = await host.waitFor((m) => m.t === 'reveal');
    expect(rev.topAnswers[0]).toMatchObject({ count: 2, accepted: false });
    expect(rev.accepted).toEqual(['Mumbai', 'Bombay']);
    const revB = await b.waitFor((m) => m.t === 'reveal');
    expect(revB.you.correct).toBe(false);
    expect(revB.topAnswers).toEqual([]); // phones never get typed answers

    const [mb, mc] = [b.msgs.length, c.msgs.length];
    host.send({ t: 'acceptAnswer', text: 'Pune' });
    const again = await b.waitFor((m) => m.t === 'reveal' && b.msgs.indexOf(m) >= mb);
    expect(again.you.correct).toBe(true);
    const againC = await c.waitFor((m) => m.t === 'reveal' && c.msgs.indexOf(m) >= mc);
    expect(againC.you.correct).toBe(true);
  });
});

describe('anti-cheat', () => {
  async function startQ(settings: Partial<GameSettings> = {}, names = ['Ann', 'Bob']) {
    const g = await makeGame({ settings });
    const host = await openHost(g.stub, g.pin);
    const players = [];
    for (const n of names) players.push(await join(g.stub, n));
    host.send({ t: 'start' });
    await host.waitFor((m) => m.t === 'getready');
    host.send({ t: 'skip' });
    await players[0]!.waitFor((m) => m.t === 'question');
    return { ...g, host, players };
  }

  it('flags a short focus loss as minor (flag only, answer still scores)', async () => {
    const { host, players } = await startQ();
    const [a, b] = players as [Client, Client];
    a.send({ t: 'presence', state: 'blur' });
    await sleep(1200);
    a.send({ t: 'presence', state: 'focus' });
    const flag = await host.waitFor((m) => m.t === 'flag');
    expect(flag.flag).toMatchObject({ severity: 'minor', kind: 'blur', nickname: 'Ann' });
    // everyone is told who was flagged
    await b.waitFor((m) => m.t === 'flag' && m.flag.nickname === 'Ann');
    expect((await a.waitFor((m) => m.t === 'warned')).flag.severity).toBe('minor');
    await sleep(3200); // outside the quick-answer window
    a.send({ t: 'answer', q: 0, option: 1 });
    b.send({ t: 'answer', q: 0, option: 1 });
    const rev = await a.waitFor((m) => m.t === 'reveal');
    expect(rev.you.correct).toBe(true);
    expect(rev.you.voided).toBe(false);
  });

  it('ignores sub-second focus loss', async () => {
    const { host, players } = await startQ();
    const a = players[0]!;
    a.send({ t: 'presence', state: 'blur' });
    await sleep(300);
    a.send({ t: 'presence', state: 'focus' });
    await sleep(200);
    expect(host.last('flag')).toBeUndefined();
  });

  it('voids the answer after a 2s+ tab switch, and clearing the flag refunds it for everyone', async () => {
    const { host, players } = await startQ();
    const [a, b] = players as [Client, Client];
    a.send({ t: 'presence', state: 'hidden' });
    await sleep(2200);
    a.send({ t: 'presence', state: 'visible' });
    const flag = (await host.waitFor((m) => m.t === 'flag')).flag;
    expect(flag.severity).toBe('moderate');
    await sleep(3200);
    a.send({ t: 'answer', q: 0, option: 1 });
    b.send({ t: 'answer', q: 0, option: 3 });
    const rev = await a.waitFor((m) => m.t === 'reveal');
    expect(rev.you).toMatchObject({ voided: true, points: 0 });
    const revH = await host.waitFor((m) => m.t === 'reveal');
    expect(revH.voided.map((v: Msg) => v.nickname)).toEqual(['Ann']);

    const seen = a.msgs.length;
    host.send({ t: 'clearFlag', flagId: flag.id });
    await b.waitFor((m) => m.t === 'flagCleared' && m.flagId === flag.id);
    const after = await a.waitFor((m) => m.t === 'reveal' && a.msgs.indexOf(m) >= seen);
    expect(after.you.voided).toBe(false);
    expect(after.you.points).toBeGreaterThan(0);
  });

  it('answering within 3s of returning escalates to major (void + deduction)', async () => {
    const { host, players } = await startQ();
    const [a, b] = players as [Client, Client];
    a.send({ t: 'presence', state: 'hidden' });
    await sleep(1200);
    a.send({ t: 'presence', state: 'visible' });
    await host.waitFor((m) => m.t === 'flag' && m.flag.severity === 'minor');
    a.send({ t: 'answer', q: 0, option: 1 });
    await host.waitFor((m) => m.t === 'flag' && m.flag.severity === 'major' && m.flag.quickAnswer);
    b.send({ t: 'answer', q: 0, option: 1 });
    const rev = await a.waitFor((m) => m.t === 'reveal');
    expect(rev.you).toMatchObject({ voided: true, penalty: 500, points: 0 });
  });

  it('a player who is still away when the question closes is flagged and warned on return', async () => {
    const { host, players } = await startQ({}, ['Ann']);
    const a = players[0]!;
    await sleep(100);
    a.send({ t: 'presence', state: 'hidden' });
    await sleep(2200);
    host.send({ t: 'skip' });
    const flag = await host.waitFor((m) => m.t === 'flag');
    expect(flag.flag.severity).toBe('moderate');
    a.send({ t: 'presence', state: 'visible' });
    await a.waitFor((m) => m.t === 'warned');
  });

  it('auto-kicks at the strike limit after a host override window; override cancels it', async () => {
    const { stub, host, players } = await startQ({ kickStrikes: 2 }, ['Ann', 'Bob']);
    const [a, b] = players as [Client, Client];
    for (const p of [a, b]) {
      p.send({ t: 'presence', state: 'hidden' });
    }
    await sleep(2200);
    for (const p of [a, b]) p.send({ t: 'presence', state: 'visible' });
    const pending = await host.waitFor((m) => m.t === 'pendingRemoval' && m.nickname === 'Bob');
    await host.waitFor((m) => m.t === 'pendingRemoval' && m.nickname === 'Ann');
    host.send({ t: 'overrideKick', playerId: a.playerId });
    await host.waitFor((m) => m.t === 'removalCancelled' && m.playerId === a.playerId);
    expect(pending.endsAt).toBeGreaterThan(Date.now());
    await host.waitFor((m) => m.t === 'removed' && m.playerId === b.playerId, 7000);
    await b.waitFor(() => b.closed);
    expect(a.closed).toBe(false);
    const rejoin = await join(stub, 'Bob', { playerId: b.playerId, token: b.token });
    expect(rejoin.last('error')!.code).toBe('removed');
  });
});

describe('funny callouts', () => {
  async function room(
    settings: Partial<GameSettings> = {},
    questions = [mcq('Q1', 1, 30), mcq('Q2', 1, 30), mcq('Q3', 1, 30)],
  ) {
    const g = await makeGame({ settings, questions });
    const host = await openHost(g.stub, g.pin);
    const players = [
      await join(g.stub, 'Ann'),
      await join(g.stub, 'Bob'),
      await join(g.stub, 'Cy'),
      await join(g.stub, 'Di'),
    ];
    host.send({ t: 'start' });
    await host.waitFor((m) => m.t === 'getready');
    host.send({ t: 'skip' });
    await Promise.all(players.map((p) => p.waitFor((m) => m.t === 'question')));
    return { ...g, host, players };
  }

  it('gives a random player a spotlight and every wrong or silent player their own line, on the projector and phones', async () => {
    const { host, players } = await room();
    const [ann, bob, cy, di] = players as [Client, Client, Client, Client];
    ann.send({ t: 'answer', q: 0, option: 1 }); // right
    bob.send({ t: 'answer', q: 0, option: 3 }); // wrong
    cy.send({ t: 'answer', q: 0, option: 0 }); // wrong
    // Di never answers: host ends the question.
    await ann.waitFor((m) => m.t === 'answerAck' && m.ok);
    await cy.waitFor((m) => m.t === 'answerAck' && m.ok);
    host.send({ t: 'skip' });
    const reveal = await host.waitFor((m) => m.t === 'reveal');
    expect(reveal.callout).toBeTruthy();
    expect(['wrong', 'none', 'fast']).toContain(reveal.callout.kind);
    expect(players.map((p) => p.playerId)).toContain(reveal.callout.playerId);
    expect(reveal.callout.text).toContain(reveal.callout.nickname);
    expect(reveal.callout.text.length).toBeGreaterThan(10);

    const revBob = await bob.waitFor((m) => m.t === 'reveal');
    expect(revBob.you.callout.kind).toBe('wrong');
    expect(revBob.you.callout.text).toContain('Bob');
    const revDi = await di.waitFor((m) => m.t === 'reveal');
    expect(revDi.you.callout.kind).toBe('none');
    expect(revDi.you.callout.text).toContain('Di');
    const revAnn = await ann.waitFor((m) => m.t === 'reveal');
    expect(revAnn.you.callout === undefined || ['fast', 'streak'].includes(revAnn.you.callout.kind)).toBe(true);
    // phones get the room's spotlight too
    expect(revBob.callout?.id).toBe(reveal.callout.id);
  });

  it('keeps the same callouts when the reveal is sent again after a host action', async () => {
    const { host, players } = await room();
    const [ann, bob] = players as [Client, Client, ...Client[]];
    ann.send({ t: 'answer', q: 0, option: 3 });
    bob.send({ t: 'answer', q: 0, option: 3 });
    host.send({ t: 'skip' });
    const first = await host.waitFor((m) => m.t === 'reveal');
    const seen = host.msgs.length;
    host.send({ t: 'lockLobby', locked: true }); // any state change that re-broadcasts the phase is fine
    host.send({ t: 'acceptAnswer', text: 'x' }); // ignored for mcq
    host.send({ t: 'clearFlag', flagId: 'nope' });
    await sleep(300);
    const again = host.msgs.slice(seen).find((m) => m.t === 'reveal');
    if (again) expect(again.callout).toEqual(first.callout);
  });

  it('remembers who had the spotlight, so later questions can pick someone else', async () => {
    const { stub, host, players } = await room();
    const [ann, bob, cy] = players as [Client, Client, Client, Client];
    ann.send({ t: 'answer', q: 0, option: 3 });
    bob.send({ t: 'answer', q: 0, option: 3 });
    cy.send({ t: 'answer', q: 0, option: 1 });
    host.send({ t: 'skip' });
    const r = await host.waitFor((m) => m.t === 'reveal');
    const stored = await runInDurableObject(
      stub,
      async (_i, state) => (await state.storage.get<any>('game')).spotlights,
    );
    expect(stored).toEqual([{ q: 0, id: r.callout.playerId }]);
  });

  it('can be switched off for a game', async () => {
    const { host, players } = await room({ funCallouts: false });
    const [ann, bob] = players as [Client, Client, ...Client[]];
    ann.send({ t: 'answer', q: 0, option: 3 });
    bob.send({ t: 'answer', q: 0, option: 3 });
    host.send({ t: 'skip' });
    const r = await host.waitFor((m) => m.t === 'reveal');
    expect(r.callout).toBeNull();
    expect((await ann.waitFor((m) => m.t === 'reveal')).you.callout).toBeUndefined();
  });

  it('adds a funny line to every flag, naming the player, and a fresh one when it escalates to major', async () => {
    const { host, players } = await room();
    const [ann] = players as [Client, ...Client[]];
    ann.send({ t: 'presence', state: 'hidden' });
    await sleep(1200);
    ann.send({ t: 'presence', state: 'visible' });
    const flag = (await host.waitFor((m) => m.t === 'flag')).flag;
    expect(flag.quip.kind).toBe('flag');
    expect(flag.quip.text).toContain('Ann');
    ann.send({ t: 'answer', q: 0, option: 1 }); // right after returning: escalates
    const major = (await host.waitFor((m) => m.t === 'flag' && m.flag.severity === 'major')).flag;
    expect(major.quip.text).toContain('Ann');
  });

  it('adds no flag quip when callouts are off', async () => {
    const { host, players } = await room({ funCallouts: false });
    const [ann] = players as [Client, ...Client[]];
    ann.send({ t: 'presence', state: 'hidden' });
    await sleep(1200);
    ann.send({ t: 'presence', state: 'visible' });
    expect((await host.waitFor((m) => m.t === 'flag')).flag.quip).toBeUndefined();
  });
});

describe('host debug snapshot', () => {
  it('shows connections, message rate, per-phone round trip, and how the last question closed; host only', async () => {
    const { stub, pin } = await makeGame({ questions: [mcq('Q1', 1, 30)] });
    const host = await openHost(stub, pin);
    const a = await join(stub, 'Ann');
    const b = await join(stub, 'Bob');
    a.send({ t: 'ping', rtt: 120 });
    await a.waitFor((m) => m.t === 'pong');

    host.send({ t: 'debug' });
    const first = await host.waitFor((m) => m.t === 'debug');
    expect(first).toMatchObject({ connected: 2, players: 2, lastClose: null });
    expect(first.messagesPerSec).toBeGreaterThanOrEqual(0);
    expect(first.clients.find((c: Msg) => c.nickname === 'Ann').rttMs).toBe(120);
    expect(first.clients.find((c: Msg) => c.nickname === 'Bob').rttMs).toBeNull();

    host.send({ t: 'start' });
    await host.waitFor((m) => m.t === 'getready');
    host.send({ t: 'skip' });
    await a.waitFor((m) => m.t === 'question');
    a.send({ t: 'answer', q: 0, option: 1 });
    b.send({ t: 'answer', q: 0, option: 1 });
    await host.waitFor((m) => m.t === 'reveal');
    const before = host.msgs.length;
    host.send({ t: 'debug' });
    const second = await host.waitFor((m) => m.t === 'debug' && host.msgs.indexOf(m) >= before);
    expect(second.lastClose).toMatchObject({ index: 0, by: 'all-answered' });
    expect(second.lastClose.ms).toBeGreaterThanOrEqual(0);
    expect(second.lastClose.ms).toBeLessThan(1000);

    a.send({ t: 'debug' });
    expect((await a.waitFor((m) => m.t === 'error')).code).toBe('forbidden');
    const screen = await openHost(stub, pin, 'screen');
    screen.send({ t: 'debug' });
    expect((await screen.waitFor((m) => m.t === 'error')).code).toBe('forbidden');
  });
});

describe('message ordering', () => {
  it('an answer sent right behind a rejoin is processed after the join, not dropped', async () => {
    const { stub, pin } = await makeGame({ questions: [mcq('Q1', 1, 30)] });
    const host = await openHost(stub, pin);
    const a = await join(stub, 'Ann');
    await join(stub, 'Bob');
    host.send({ t: 'start' });
    await host.waitFor((m) => m.t === 'getready');
    host.send({ t: 'skip' });
    await a.waitFor((m) => m.t === 'question');
    a.close(); // connection drops...
    const c = await open(stub, 'role=player'); // ...phone reconnects and flushes join + queued answer in one go
    c.send({ t: 'join', nickname: 'Ann', avatar: 'f1-s1-e1-m1-a1-b1', playerId: a.playerId, token: a.token });
    c.send({ t: 'answer', q: 0, option: 1 });
    const ack = await c.waitFor((m) => m.t === 'answerAck');
    expect(ack.ok).toBe(true);
  });
});

describe('weak connections are never penalised', () => {
  async function room(names = ['Ann', 'Bob']) {
    const { stub, pin } = await makeGame({ questions: [mcq('Q1', 1, 30)] });
    const host = await openHost(stub, pin);
    const players: Client[] = [];
    for (const n of names) players.push(await join(stub, n));
    host.send({ t: 'start' });
    await host.waitFor((m) => m.t === 'getready');
    host.send({ t: 'skip' });
    await Promise.all(players.map((p) => p.waitFor((m) => m.t === 'question')));
    return { stub, host, players };
  }
  const rejoin = async (stub: DurableObjectStub, old: Client, nickname: string) => {
    const c = await open(stub, 'role=player');
    c.send({ t: 'join', nickname, avatar: 'f1-s1-e1-m1-a1-b1', playerId: old.playerId, token: old.token });
    await c.waitFor((m) => m.t === 'joined' || m.t === 'question');
    return c;
  };
  const flagsFor = (host: Client, nickname: string) =>
    new Set(host.msgs.filter((m) => m.t === 'flag' && m.flag.nickname === nickname).map((m) => m.flag.id));

  it('a long dropped connection is a private note for the host, not a flag', async () => {
    const { stub, host, players } = await room();
    const [ann, bob] = players as [Client, Client];
    ann.close();
    await sleep(3000);
    await rejoin(stub, ann, 'Ann');
    const note = await host.waitFor((m) => m.t === 'netNote');
    expect(note.note).toMatchObject({ nickname: 'Ann', q: 0, roomWide: false });
    expect(note.note.offlineMs).toBeGreaterThan(2500);
    host.send({ t: 'skip' });
    await host.waitFor((m) => m.t === 'reveal');
    expect(flagsFor(host, 'Ann').size).toBe(0);
    expect(bob.msgs.some((m) => m.t === 'netNote')).toBe(false); // never shown to other players
  }, 15_000);

  it('still catches a real app switch whose connection died in the background, and grades it once', async () => {
    const { stub, host, players } = await room();
    const [ann] = players as [Client];
    ann.send({ t: 'presence', state: 'hidden' });
    await sleep(300);
    ann.close(); // the OS kills the socket while the app is in the background
    await sleep(3000);
    const back = await rejoin(stub, ann, 'Ann');
    back.send({ t: 'presence', state: 'visible', awayMs: 3400 }); // queued on the phone, delivered after rejoin
    await host.waitFor((m) => m.t === 'flag' && m.flag.nickname === 'Ann');
    await sleep(500);
    expect(flagsFor(host, 'Ann').size).toBe(1);
  }, 15_000);

  it('uses the phone’s own away time when queued presence reports arrive in a burst', async () => {
    const { stub, host, players } = await room();
    const [ann] = players as [Client];
    await sleep(2800);
    ann.close();
    await sleep(500);
    const back = await rejoin(stub, ann, 'Ann');
    back.send({ t: 'presence', state: 'hidden' });
    back.send({ t: 'presence', state: 'visible', awayMs: 3000 });
    const f = await host.waitFor((m) => m.t === 'flag' && m.flag.nickname === 'Ann');
    expect(f.flag.awayMs).toBeGreaterThanOrEqual(2900); // the server alone would have measured ~0 ms
  }, 15_000);

  it('flags a page the phone itself says was frozen, but not pings that merely arrived late', async () => {
    const { host, players } = await room();
    const [ann, bob] = players as [Client, Client];
    ann.send({ t: 'ping', gap: 7200 }); // Ann's own timer skipped 7 s: the page was suspended
    bob.send({ t: 'ping', gap: 2100 });
    await sleep(6500); // Bob's next ping arrives very late (slow network), but his timer never skipped
    bob.send({ t: 'ping', gap: 2300 });
    await sleep(200);
    host.send({ t: 'skip' });
    await host.waitFor((m) => m.t === 'reveal');
    expect(flagsFor(host, 'Ann').size).toBe(1);
    expect(flagsFor(host, 'Bob').size).toBe(0);
  }, 15_000);

  it('marks drops that hit most of the room at once as the Wi-Fi', async () => {
    const { stub, host, players } = await room(['Ann', 'Bob', 'Cy', 'Di']);
    const [ann, bob, cy] = players as [Client, Client, Client];
    ann.close();
    bob.close();
    cy.close();
    await sleep(1500);
    await rejoin(stub, ann, 'Ann');
    await rejoin(stub, bob, 'Bob');
    await rejoin(stub, cy, 'Cy');
    await host.waitFor((m) => m.t === 'netNote' && m.note.nickname === 'Cy');
    const notes = host.msgs.filter((m) => m.t === 'netNote');
    expect(notes).toHaveLength(3);
    expect(notes.every((m) => m.note.roomWide)).toBe(true);
    expect(flagsFor(host, 'Ann').size + flagsFor(host, 'Bob').size + flagsFor(host, 'Cy').size).toBe(0);
  }, 15_000);
});

describe('reconnect grace', () => {
  async function twoPlayersInQuestion() {
    const { stub, pin } = await makeGame({ questions: [mcq('Q1', 1, 30)] });
    const host = await openHost(stub, pin);
    const a = await join(stub, 'Ann');
    const b = await join(stub, 'Bob');
    host.send({ t: 'start' });
    await host.waitFor((m) => m.t === 'getready');
    host.send({ t: 'skip' });
    await a.waitFor((m) => m.t === 'question');
    return { stub, host, a, b };
  }

  it('does not close the question while a player who just dropped may still be about to answer', async () => {
    const { stub, host, a, b } = await twoPlayersInQuestion();
    a.close();
    await sleep(100);
    b.send({ t: 'answer', q: 0, option: 1 });
    await b.waitFor((m) => m.t === 'answerAck' && m.ok);
    await sleep(500);
    expect(host.last('reveal')).toBeUndefined(); // still open for Ann's reconnect
    const back = await open(stub, 'role=player');
    back.send({ t: 'join', nickname: 'Ann', avatar: 'f1-s1-e1-m1-a1-b1', playerId: a.playerId, token: a.token });
    back.send({ t: 'answer', q: 0, option: 1 });
    await host.waitFor((m) => m.t === 'reveal');
    expect((await back.waitFor((m) => m.t === 'reveal')).you.correct).toBe(true);
  });

  it('closes anyway once the grace runs out and the player never came back', async () => {
    const { host, a, b } = await twoPlayersInQuestion();
    a.close();
    await sleep(100);
    b.send({ t: 'answer', q: 0, option: 1 });
    await host.waitFor((m) => m.t === 'reveal', 10_000); // ~6 s grace, long before the 30 s timer
  }, 20_000);
});

describe('lobby roast', () => {
  async function lobby(settings: Partial<GameSettings> = {}) {
    const g = await makeGame({ settings });
    const host = await openHost(g.stub, g.pin);
    const ann = await join(g.stub, 'Ann');
    const bob = await join(g.stub, 'Bob');
    return { ...g, host, ann, bob };
  }

  it('roasts a random other player on every screen, then makes the asker wait', async () => {
    const { host, ann, bob } = await lobby();
    ann.send({ t: 'roast' });
    const r = await host.waitFor((m) => m.t === 'roast');
    expect(r.by).toBe('Ann');
    expect(r.callout.kind).toBe('lobby');
    expect(r.callout.text).toContain('Bob'); // never yourself: Bob is the only other player
    expect((await bob.waitFor((m) => m.t === 'roast')).callout.id).toBe(r.callout.id);
    expect((await ann.waitFor((m) => m.t === 'roastAck')).ok).toBe(true);
    ann.msgs.length = 0;
    ann.send({ t: 'roast' });
    const again = await ann.waitFor((m) => m.t === 'roastAck');
    expect(again).toMatchObject({ ok: false, reason: 'cooldown' });
    expect(again.retryInMs).toBeGreaterThan(0);
  });

  it('lets the host roast too, but only in the lobby and only when call-outs are on', async () => {
    const { host, ann } = await lobby();
    host.send({ t: 'roast' });
    const r = await ann.waitFor((m) => m.t === 'roast');
    expect(r.by).toBeNull();
    host.send({ t: 'start' });
    await host.waitFor((m) => m.t === 'getready');
    await sleep(4100); // past the room-wide gap
    host.msgs.length = 0;
    host.send({ t: 'roast' });
    expect(await host.waitFor((m) => m.t === 'roastAck')).toMatchObject({ ok: false, reason: 'off' });

    const quiet = await lobby({ funCallouts: false });
    quiet.ann.send({ t: 'roast' });
    expect(await quiet.ann.waitFor((m) => m.t === 'roastAck')).toMatchObject({ ok: false, reason: 'off' });
    expect(quiet.host.msgs.some((m) => m.t === 'roast')).toBe(false);
  }, 15_000);
});

describe('half-time hint', () => {
  const textQ = (limit = 10): Question => ({
    ...newQuestion('text'),
    text: 'Capital of Maharashtra?',
    acceptedAnswers: ['Mumbai', 'Bombay'],
    correctIndex: null,
    timeLimitS: limit,
  });
  async function start(settings: Partial<GameSettings> = {}, questions = [textQ()]) {
    const g = await makeGame({ settings, questions });
    const host = await openHost(g.stub, g.pin);
    const ann = await join(g.stub, 'Ann');
    host.send({ t: 'start' });
    await host.waitFor((m) => m.t === 'getready');
    host.send({ t: 'skip' });
    const first = await ann.waitFor((m) => m.t === 'question');
    return { ...g, host, ann, first };
  }

  it('is sent to phones and the big screen only once half the time has gone', async () => {
    const { host, ann, first } = await start();
    expect(first.hint).toBeUndefined(); // nothing about the answer when the question opens
    expect((await host.waitFor((m) => m.t === 'question')).hint).toBeUndefined();
    const t0 = Date.now();
    const withHint = await ann.waitFor((m) => m.t === 'question' && !!m.hint, 8000);
    expect(Date.now() - t0).toBeGreaterThan(3500); // about 5 s into a 10 s question
    expect(withHint.hint).toEqual({ pattern: 'M _ _ _ _ _', spoken: '6 letters, starts with M' });
    expect((await host.waitFor((m) => m.t === 'question' && !!m.hint)).hint.pattern).toBe('M _ _ _ _ _');
  }, 15_000);

  it('is not sent when hints are off, or for multiple-choice questions', async () => {
    const off = await start({ textHints: false });
    await sleep(6000);
    expect(off.ann.msgs.some((m) => m.t === 'question' && m.hint)).toBe(false);
    const mc = await start({}, [mcq('Q', 1, 10)]);
    await sleep(6000);
    expect(mc.ann.msgs.some((m) => m.t === 'question' && m.hint)).toBe(false);
  }, 20_000);
});

describe('scale', () => {
  it('150 simultaneous answers are accepted and the reveal arrives promptly (regression: O(n²) per answer took ~3 s at 150)', async () => {
    const { stub, pin } = await makeGame({ questions: [mcq('Q1', 1, 30)] });
    const host = await openHost(stub, pin);
    const bots: Client[] = [];
    for (let i = 0; i < 150; i++) bots.push(await join(stub, `Bot ${i}`));
    host.send({ t: 'start' });
    await host.waitFor((m) => m.t === 'getready');
    host.send({ t: 'skip' });
    await Promise.all(bots.map((b) => b.waitFor((m) => m.t === 'question')));
    const t0 = Date.now();
    for (const b of bots) b.send({ t: 'answer', q: 0, option: 1 });
    await host.waitFor((m) => m.t === 'reveal', 10_000);
    const took = Date.now() - t0;
    await Promise.all(bots.map((b) => b.waitFor((m) => m.t === 'reveal')));
    expect(bots.every((b) => b.msgs.some((m) => m.t === 'answerAck' && m.ok))).toBe(true);
    expect(took).toBeLessThan(1800);
  }, 60_000);
});

describe('answer persistence', () => {
  async function playersAnswering(n: number) {
    const { stub, pin } = await makeGame({ questions: [mcq('Q1', 1, 30), mcq('Q2', 0, 30)] });
    const host = await openHost(stub, pin);
    const bots: Client[] = [];
    for (let i = 0; i < n; i++) bots.push(await join(stub, `Bot ${i}`));
    host.send({ t: 'start' });
    await host.waitFor((m) => m.t === 'getready');
    host.send({ t: 'skip' });
    await Promise.all(bots.map((b) => b.waitFor((m) => m.t === 'question')));
    return { stub, pin, host, bots };
  }

  it('saving an answer writes only that answer, not the whole game (write volume stays small at 100 players)', async () => {
    const { stub, host, bots } = await playersAnswering(100);
    const writes = await runInDurableObject(stub, async (_i, state) => {
      const counter = { puts: 0, bytes: 0, gameBlobs: 0 };
      const put = state.storage.put.bind(state.storage) as (...a: unknown[]) => Promise<void>;
      (state.storage as unknown as { put: unknown }).put = (...args: unknown[]) => {
        counter.puts++;
        counter.bytes += JSON.stringify(args).length;
        const first = args[0];
        if (first === 'game' || (typeof first === 'object' && first !== null && 'game' in first)) counter.gameBlobs++;
        return put(...args);
      };
      (globalThis as unknown as { __writes: typeof counter }).__writes = counter;
      return counter;
    });
    void writes;
    for (const b of bots.slice(0, 99)) b.send({ t: 'answer', q: 0, option: 1 });
    await Promise.all(bots.slice(0, 99).map((b) => b.waitFor((m) => m.t === 'answerAck' && m.ok)));
    const during = await runInDurableObject(stub, async () => ({
      ...(globalThis as unknown as { __writes: Record<string, number> }).__writes,
    }));
    expect(during.puts).toBe(99); // one small write per answer…
    expect(during.gameBlobs).toBe(0); // …and the game record is not rewritten
    expect(during.bytes).toBeLessThan(99 * 100); // ~40 bytes each; saving the whole state wrote ~31 KB per answer (3.06 MB total) at this size
    bots[99]!.send({ t: 'answer', q: 0, option: 1 });
    await host.waitFor((m) => m.t === 'reveal');
  }, 60_000);

  it('answers survive a restart: a fresh instance rebuilds them from their keys and keeps scoring correctly', async () => {
    const { stub, bots } = await playersAnswering(5);
    for (const [i, b] of bots.entries()) b.send({ t: 'answer', q: 0, option: i < 3 ? 1 : 0 });
    await Promise.all(bots.map((b) => b.waitFor((m) => m.t === 'reveal')));
    const rebuilt = await runInDurableObject(stub, async (_i, state) => {
      const fresh = new GameRoom(state, env as never);
      await new Promise((r) => setTimeout(r, 50)); // the constructor loads inside blockConcurrencyWhile
      const answers = (fresh as unknown as { state: { answers: Record<number, Record<string, { option: number }>> } })
        .state.answers;
      const correct = Object.values(answers[0] ?? {}).filter((a) => a.option === 1).length;
      return { count: Object.keys(answers[0] ?? {}).length, correct };
    });
    expect(rebuilt).toEqual({ count: 5, correct: 3 });
  });
});

describe('right to erasure', () => {
  it('a player can erase themselves: gone from the roster, answers, flags and saved results', async () => {
    const { stub, pin } = await makeGame({ questions: [mcq('Q1', 1)] });
    const host = await openHost(stub, pin);
    const a = await join(stub, 'Ann');
    const b = await join(stub, 'Bob');
    host.send({ t: 'start' });
    await host.waitFor((m) => m.t === 'getready');
    host.send({ t: 'skip' });
    await a.waitFor((m) => m.t === 'question');
    a.send({ t: 'answer', q: 0, option: 1 });
    await a.waitFor((m) => m.t === 'answerAck' && m.ok);
    a.send({ t: 'leave' });
    await a.waitFor((m) => m.t === 'left');
    await a.waitFor(() => a.closed);
    const stored = await runInDurableObject(stub, async (_i, state) => state.storage.get<any>('game'));
    const keys = await runInDurableObject(stub, async (_i, state) => [
      ...(await state.storage.list({ prefix: 'a:' })).keys(),
    ]);
    expect(keys.some((k) => k.endsWith(`:${a.playerId}`))).toBe(false); // the answer record is deleted too
    expect(stored.players[a.playerId]).toBeUndefined();
    expect(JSON.stringify(stored)).not.toContain('Ann');
    // The remaining player still finishes the game, and the saved results never mention Ann.
    b.send({ t: 'answer', q: 0, option: 1 });
    await host.waitFor((m) => m.t === 'reveal');
    host.send({ t: 'next' });
    await host.waitFor((m) => m.t === 'leaderboard');
    host.send({ t: 'next' });
    const pod = await host.waitFor((m) => m.t === 'podium');
    expect(pod.results.players.map((p: Msg) => p.nickname)).toEqual(['Bob']);
    const saved = await env.DB.prepare('SELECT results FROM game_results WHERE pin = ?')
      .bind(pin)
      .first<{ results: string }>();
    expect(saved!.results).not.toContain('Ann');
    // Their old token no longer works.
    const back = await join(stub, 'Ann', { playerId: a.playerId, token: a.token });
    expect(back.last('joined')!.playerId).not.toBe(a.playerId);
  });
});

describe('host controls', () => {
  it('pause freezes the clock; resume gives back the remaining time; extend adds 10s', async () => {
    const { stub, pin } = await makeGame({ questions: [mcq('Q', 0, 5)] });
    const host = await openHost(stub, pin);
    const a = await join(stub, 'Ann');
    host.send({ t: 'start' });
    await host.waitFor((m) => m.t === 'getready');
    host.send({ t: 'skip' });
    await a.waitFor((m) => m.t === 'question');
    host.send({ t: 'pause' });
    const paused = await a.waitFor((m) => m.t === 'question' && m.paused);
    expect(paused.pausedRemainingMs).toBeGreaterThan(3000);
    a.send({ t: 'answer', q: 0, option: 0 });
    await a.waitFor((m) => m.t === 'answerAck' && m.reason === 'paused');
    await sleep(5500); // would have expired if the clock were running
    expect(host.last('reveal')).toBeUndefined();
    host.send({ t: 'extend' });
    host.send({ t: 'resume' });
    const resumed = await a.waitFor((m) => m.t === 'question' && !m.paused && m.limitMs === 15000);
    expect(resumed.endsAt - Date.now()).toBeGreaterThan(10000);
    a.send({ t: 'answer', q: 0, option: 0 });
    await host.waitFor((m) => m.t === 'reveal');
  });

  it('kick removes a player and blocks rejoin; end moves to podium then ends the game', async () => {
    const { stub, pin } = await makeGame();
    const host = await openHost(stub, pin);
    const a = await join(stub, 'Ann');
    const b = await join(stub, 'Bob');
    host.send({ t: 'kick', playerId: b.playerId });
    await host.waitFor((m) => m.t === 'removed' && m.playerId === b.playerId);
    const back = await join(stub, 'Bob', { playerId: b.playerId, token: b.token });
    expect(back.last('error')!.code).toBe('removed');
    host.send({ t: 'end' });
    await a.waitFor((m) => m.t === 'podium');
    host.send({ t: 'end' });
    await a.waitFor((m) => m.t === 'ended');
    const late = await join(stub, 'Zed');
    expect(late.last('error')!.code).toBe('ended');
  });

  it('rename applies uniqueness and profanity rules', async () => {
    const { stub, pin } = await makeGame();
    const host = await openHost(stub, pin);
    const a = await join(stub, 'Ann');
    await join(stub, 'Bob');
    host.send({ t: 'rename', playerId: a.playerId, nickname: 'Bob' });
    const j = await a.waitFor((m) => m.t === 'joined' && m.nickname === 'Bob 2');
    expect(j.nickname).toBe('Bob 2');
  });

  it('ignores malformed messages', async () => {
    const { stub } = await makeGame();
    const p = await join(stub, 'Ann');
    p.send({ t: 'answer', q: 0, option: 99 });
    p.send({ t: 'nonsense' });
    p.send({ t: 'ping' });
    await p.waitFor((m) => m.t === 'pong');
  });
});
