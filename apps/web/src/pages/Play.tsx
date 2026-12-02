import { HEARTBEAT_MS, SHAPES, SHAPE_LETTERS } from '@quiz/shared/constants';
import { encodeAvatar, parseAvatar, randomAvatar, type AvatarParts, DEFAULT_AVATAR } from '@quiz/shared/avatar';
import type { FlagInfo } from '@quiz/shared/protocol';
import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import { Avatar, AvatarBuilder } from '../components/Avatar';
import { LOCK_IN_QUIPS } from '@quiz/shared/callouts';
import { Hoot } from '../components/Hoot';
import { LobbyRoast, RoastButton } from '../components/LobbyRoast';
import { CalloutSticker } from '../components/CalloutSticker';
import { Footer, SkipLink } from '../components/Chrome';
import { ConfirmDialog } from '../components/Dialogs';
import { api } from '../lib/api';
import { useCountdown } from '../lib/hooks';
import {
  GameSocket,
  clearIdentity,
  loadIdentity,
  loadProfile,
  resetClock,
  saveIdentity,
  saveProfile,
  type PlayerIdentity,
} from '../lib/socket';
import { sfx } from '../lib/sound';
import type { Notice } from '../lib/reduce';
import { useGame } from '../lib/store';
import { useDialog } from '../lib/useDialog';
import { acquireWakeLock, releaseWakeLock } from '../lib/wakelock';

// Meme scenes only show when someone is flagged, so they load on demand (the phone bundle stays small).
const MemeScene = lazy(() => import('../components/MemeScene'));

type Gate = 'checking' | 'form' | 'playing' | 'missing' | 'locked';

export default function Play() {
  const { pin = '' } = useParams();
  const [gate, setGate] = useState<Gate>('checking');
  const sock = useRef<GameSocket | null>(null);
  const identity = useRef<PlayerIdentity | null>(null);
  const remember = useRef(false);
  const me = useGame((s) => s.me);
  const error = useGame((s) => s.error);
  const removed = useGame((s) => s.removed);
  const ended = useGame((s) => s.ended);
  const erased = useGame((s) => s.erased);

  const start = useCallback(
    (id: PlayerIdentity, rememberMe = false) => {
      identity.current = id;
      remember.current = rememberMe;
      useGame.getState().reset();
      resetClock();
      sock.current?.close();
      const s = new GameSocket(pin, 'player', {
        identity: () => identity.current,
        onIdentity: (next) => {
          identity.current = { ...identity.current, ...next };
          saveIdentity(pin, identity.current);
          if (remember.current) saveProfile({ nickname: next.nickname, avatar: next.avatar });
        },
      });
      sock.current = s;
      s.connect();
      setGate('playing');
    },
    [pin],
  );

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      let info;
      try {
        info = await api.gameInfo(pin);
      } catch {
        if (!cancelled) setGate('missing');
        return;
      }
      if (cancelled) return;
      if (!info.exists) return setGate('missing');
      const saved = loadIdentity(pin);
      if (saved?.token) return start(saved);
      if (info.locked) return setGate('locked');
      setGate('form');
    })();
    return () => {
      cancelled = true;
    };
  }, [pin, start]);

  useEffect(() => () => sock.current?.close(), []);

  // The seat token is only kept while it is useful.
  const finished =
    removed || ended || erased || error?.code === 'removed' || error?.code === 'ended' || error?.code === 'not_found';
  useEffect(() => {
    if (finished || gate === 'missing') clearIdentity(pin);
  }, [finished, gate, pin]);

  // A rejected join (bad nickname) returns to the form; anything terminal stays.
  useEffect(() => {
    if (error?.code === 'bad_nickname' || (error?.code === 'locked' && !me))
      setGate(error.code === 'locked' ? 'locked' : 'form');
  }, [error, me]);

  if (gate === 'checking') return <Shell>Joining…</Shell>;
  if (gate === 'missing')
    return (
      <Terminal emoji="🔍" title="Game not found" body="Check the PIN on the big screen, or the game may have ended." />
    );
  if (gate === 'locked')
    return <Terminal emoji="🔒" title="Lobby is locked" body="The host isn't accepting new players for this game." />;
  if (erased)
    return (
      <Terminal
        emoji="🧹"
        title="Your data was erased"
        body="You left the game and your nickname, answers and flags were deleted. Nothing about you will appear in the results."
      />
    );
  if (removed) return <Terminal emoji="🚪" title="You were removed" body="The host removed you from this game." />;
  if (error?.code === 'removed')
    return <Terminal emoji="🚪" title="You were removed" body="The host removed you from this game." />;
  if (error?.code === 'full')
    return <Terminal emoji="🪑" title="Game is full" body="Ask the host to start a new game." />;
  if (error?.code === 'ended' || ended) return <Terminal emoji="🏁" title="Game over" body="Thanks for playing!" />;
  if (error?.code === 'not_found')
    return <Terminal emoji="🔍" title="Game not found" body="Check the PIN on the big screen." />;
  if (gate === 'form' || !me) {
    return gate === 'form' ? (
      <JoinForm pin={pin} error={error?.code === 'bad_nickname' ? error.message : null} onJoin={start} />
    ) : (
      <Shell>Joining…</Shell>
    );
  }
  return <Game pin={pin} socket={sock} />;
}

/* ------------------------------------------------------------------ */

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div
      className="dark-surface"
      style={{ display: 'grid', placeItems: 'center', minHeight: '100dvh', padding: 16, textAlign: 'center' }}
    >
      <div style={{ fontSize: 22, fontWeight: 700 }}>{children}</div>
    </div>
  );
}

function Terminal({ emoji, title, body }: { emoji: string; title: string; body: string }) {
  return (
    <div
      className="dark-surface"
      style={{ display: 'grid', placeItems: 'center', minHeight: '100dvh', padding: 24, textAlign: 'center' }}
    >
      <div>
        <div style={{ fontSize: 64 }}>{emoji}</div>
        <h1 style={{ fontSize: 28, margin: '8px 0' }}>{title}</h1>
        <p className="muted-on-dark">{body}</p>
        <Link to="/" className="btn btn-dark" style={{ marginTop: 16 }}>
          Back to home
        </Link>
        <Footer dark />
      </div>
    </div>
  );
}

function JoinForm({
  pin,
  onJoin,
  error,
}: {
  pin: string;
  onJoin: (id: PlayerIdentity, remember: boolean) => void;
  error: string | null;
}) {
  const profile = loadProfile();
  const [nickname, setNickname] = useState(profile?.nickname ?? '');
  const [parts, setParts] = useState<AvatarParts>(() => parseAvatar(profile?.avatar ?? '') ?? randomAvatar());
  // Both boxes start unticked: permission is an active choice, and remembering is opt-in.
  const [allowed, setAllowed] = useState(false);
  const [remember, setRemember] = useState(false);
  const ready = nickname.trim().length >= 2 && allowed;
  return (
    <div className="dark-surface" style={{ minHeight: '100dvh', padding: '20px 16px 32px' }}>
      <SkipLink />
      <form
        id="main"
        style={{ maxWidth: 440, margin: '0 auto' }}
        onSubmit={(e) => {
          e.preventDefault();
          if (ready) onJoin({ nickname: nickname.trim(), avatar: encodeAvatar(parts) }, remember);
        }}
      >
        <div className="muted-on-dark" style={{ fontWeight: 700 }}>
          Game {pin}
        </div>
        <h1 style={{ fontSize: 30, margin: '4px 0 16px' }}>Pick a name and face</h1>
        <label className="label muted-on-dark" htmlFor="nick">
          Nickname
        </label>
        <input
          id="nick"
          className="input input-dark"
          value={nickname}
          onChange={(e) => setNickname(e.target.value)}
          maxLength={16}
          minLength={2}
          autoComplete="off"
          autoCapitalize="words"
          enterKeyHint="go"
          required
          aria-invalid={!!error}
          style={{ fontSize: 20, minHeight: 52 }}
        />
        {error && (
          <div role="alert" style={{ color: '#fca5a5', marginTop: 6 }}>
            {error}
          </div>
        )}
        <div style={{ margin: '20px 0' }}>
          <AvatarBuilder value={parts} onChange={setParts} onRandomize={() => setParts(randomAvatar())} />
        </div>
        <div style={{ display: 'grid', gap: 12, margin: '4px 0 16px' }}>
          <label style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
            <input
              type="checkbox"
              checked={allowed}
              onChange={(e) => setAllowed(e.target.checked)}
              style={{ width: 24, height: 24, flex: 'none', marginTop: 1 }}
            />
            <span>
              I'm old enough to join on my own, or my teacher or parent has said it's OK.{' '}
              <span className="muted-on-dark">(Required)</span>
            </span>
          </label>
          <label style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
            <input
              type="checkbox"
              checked={remember}
              onChange={(e) => setRemember(e.target.checked)}
              style={{ width: 24, height: 24, flex: 'none', marginTop: 1 }}
            />
            <span>
              Remember my nickname and avatar on this device <span className="muted-on-dark">(Optional)</span>
            </span>
          </label>
        </div>
        <button className="btn btn-primary btn-lg" style={{ width: '100%' }} type="submit" disabled={!ready}>
          Join game
        </button>
        <p className="muted-on-dark" style={{ fontSize: 14, marginTop: 14 }}>
          👀 Switching tabs or apps during a question is recorded, shown to the whole room, and may cost points. We keep
          your nickname, avatar and answers only for this game. Please don't use your real name.{' '}
          <Link to="/privacy" className="page-link" style={{ color: '#c9d1ff' }}>
            Privacy policy
          </Link>
        </p>
      </form>
      <Footer dark />
    </div>
  );
}

/* ------------------------------------------------------------------ */

/**
 * Flag notices on a phone. During a question the strip always keeps its height, so the answer tiles never move
 * under a finger, and it never covers the timer or the tiles. Light card, ink text: readable at a glance.
 */
function NoticeStrip({ notices, reserve }: { notices: Notice[]; reserve: boolean }) {
  const n = notices[notices.length - 1];
  const extra = notices.length - 1;
  if (!n && !reserve) return null;
  return (
    <div aria-live="polite" className="notice-strip" style={{ height: reserve ? 84 : undefined }}>
      {n && (
        <div key={n.id} className="notice-card">
          {n.quip?.meme && (
            <Suspense fallback={null}>
              <div className="notice-meme">
                <MemeScene id={n.quip.meme} width={64} />
              </div>
            </Suspense>
          )}
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ fontWeight: 800, fontSize: 16 }}>
              {n.text}
              {extra > 0 && <span className="notice-more"> +{extra} more</span>}
            </div>
            {n.quip && (
              <div className="notice-quip" data-testid="flag-quip">
                <span aria-hidden="true">{n.quip.emoji} </span>
                {n.quip.text}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function Game({ pin, socket }: { pin: string; socket: React.RefObject<GameSocket | null> }) {
  const phase = useGame((s) => s.phase);
  const me = useGame((s) => s.me)!;
  const status = useGame((s) => s.status);
  const notices = useGame((s) => s.notices);
  const warned = useGame((s) => s.warned);
  const dismissWarned = useGame((s) => s.dismissWarned);
  const dropNotice = useGame((s) => s.dropNotice);
  usePresence(socket, phase?.t === 'question' && !phase.paused);
  const [confirmLeave, setConfirmLeave] = useState(false);

  useEffect(() => {
    void acquireWakeLock();
    return releaseWakeLock;
  }, []);

  useEffect(() => {
    const timers = notices.map((n) => setTimeout(() => dropNotice(n.id), 5000));
    return () => timers.forEach(clearTimeout);
  }, [notices, dropNotice]);

  return (
    <div className="dark-surface" style={{ minHeight: '100dvh', display: 'flex', flexDirection: 'column' }}>
      {status === 'reconnecting' && (
        <div
          role="status"
          style={{ background: 'var(--warn)', color: '#1a1300', textAlign: 'center', padding: 6, fontWeight: 700 }}
        >
          Reconnecting… your score is safe
        </div>
      )}
      <NoticeStrip notices={notices} reserve={phase?.t === 'question'} />
      <div
        style={{
          flex: 1,
          display: 'flex',
          flexDirection: 'column',
          padding: 'max(12px, env(safe-area-inset-top)) 16px max(12px, env(safe-area-inset-bottom))',
        }}
      >
        {!phase || phase.t === 'lobby' ? (
          <Waiting
            nick={me.nickname}
            avatar={me.avatar}
            pin={pin}
            onRoast={phase?.t === 'lobby' ? () => socket.current?.send({ t: 'roast' }) : undefined}
          />
        ) : null}
        {phase?.t === 'getready' && <GetReady index={phase.index} total={phase.total} endsAt={phase.endsAt} />}
        {phase?.t === 'question' && <Answer phase={phase} socket={socket} />}
        {phase?.t === 'reveal' && <RevealView phase={phase} />}
        {phase?.t === 'leaderboard' && (
          <Centered>
            <div style={{ fontSize: 24 }} className="muted-on-dark">
              {phase.isLast ? 'Final standing' : 'Your rank'}
            </div>
            <div className="pop-in" style={{ fontSize: 96, fontWeight: 800, lineHeight: 1 }}>
              #{phase.you?.rank ?? '–'}
            </div>
            <div style={{ fontSize: 28, fontWeight: 700 }}>{(phase.you?.score ?? 0).toLocaleString()} pts</div>
            {phase.you && phase.you.streak >= 2 && <div style={{ fontSize: 22 }}>🔥 {phase.you.streak} in a row</div>}
            <div className="muted-on-dark">Look at the big screen</div>
          </Centered>
        )}
        {phase?.t === 'podium' && (
          <Centered>
            <div style={{ fontSize: 56 }}>
              {phase.you && phase.you.rank <= 3 ? ['🥇', '🥈', '🥉'][phase.you.rank - 1] : '🎉'}
            </div>
            <div style={{ fontSize: 24 }} className="muted-on-dark">
              Final rank
            </div>
            <div style={{ fontSize: 96, fontWeight: 800, lineHeight: 1 }}>#{phase.you?.rank ?? '–'}</div>
            <div style={{ fontSize: 28, fontWeight: 700 }}>
              {(phase.you?.score ?? 0).toLocaleString()} pts of {phase.you?.total ?? 0} players
            </div>
          </Centered>
        )}
      </div>
      <div style={{ textAlign: 'center', padding: '0 16px max(12px, env(safe-area-inset-bottom))' }}>
        <button
          className="btn btn-ghost muted-on-dark"
          style={{ minHeight: 40, fontSize: 14, textDecoration: 'underline' }}
          onClick={() => setConfirmLeave(true)}
        >
          Leave and erase my data
        </button>
      </div>
      {confirmLeave && (
        <ConfirmDialog
          dark
          danger
          title="Leave and erase your data?"
          confirmLabel="Leave and erase"
          onCancel={() => setConfirmLeave(false)}
          onConfirm={() => {
            setConfirmLeave(false);
            socket.current?.send({ t: 'leave' });
          }}
        >
          You will leave this game now. Your nickname, answers and flags are deleted and won't appear in the results.
          You can't undo this.
        </ConfirmDialog>
      )}
      {warned && <WarnedModal flag={warned.flag} strikesLeft={warned.strikesLeft} onClose={dismissWarned} />}
    </div>
  );
}

const Centered = ({ children }: { children: React.ReactNode }) => (
  <div
    style={{
      flex: 1,
      display: 'flex',
      flexDirection: 'column',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 12,
      textAlign: 'center',
    }}
  >
    {children}
  </div>
);

function Waiting({ nick, avatar, pin, onRoast }: { nick: string; avatar: string; pin: string; onRoast?: () => void }) {
  return (
    <Centered>
      <div style={{ position: 'relative' }}>
        <div className="pop-spring">
          <Avatar code={avatar || DEFAULT_AVATAR} size={140} rounded={36} label={`${nick}'s avatar`} />
        </div>
        <div className="float" style={{ position: 'absolute', right: -70, bottom: -14 }}>
          <Hoot mood="party" size={72} />
        </div>
      </div>
      <div style={{ fontSize: 32, fontWeight: 800 }}>{nick}</div>
      <div style={{ fontSize: 22, fontWeight: 600 }}>You're in! 🎉</div>
      <div className="muted-on-dark">Look at the big screen · game {pin}</div>
      {onRoast && (
        <div style={{ marginTop: 12, display: 'grid', gap: 14, justifyItems: 'center', width: '100%' }}>
          <RoastButton onRoast={onRoast} />
          <LobbyRoast size="phone" />
        </div>
      )}
    </Centered>
  );
}

function GetReady({ index, total, endsAt }: { index: number; total: number; endsAt: number }) {
  const left = useCountdown(endsAt);
  return (
    <Centered>
      <div className="muted-on-dark" style={{ fontSize: 22 }}>
        Question {index + 1} of {total}
      </div>
      <div key={Math.ceil(left / 1000)} className="pop-in" style={{ fontSize: 140, fontWeight: 800, lineHeight: 1 }}>
        {Math.max(1, Math.ceil(left / 1000))}
      </div>
      <div style={{ fontSize: 22 }}>Get ready…</div>
    </Centered>
  );
}

function Answer({
  phase,
  socket,
}: {
  phase: Extract<NonNullable<ReturnType<typeof useGame.getState>['phase']>, { t: 'question' }>;
  socket: React.RefObject<GameSocket | null>;
}) {
  const remaining = useCountdown(phase.endsAt, phase.paused, phase.pausedRemainingMs);
  const ack = useGame((s) => s.ack);
  const [picked, setPicked] = useState<number | undefined>(phase.myOption);
  const [text, setText] = useState('');
  const [sent, setSent] = useState(phase.answered ?? false);
  const [sentText, setSentText] = useState('');
  const idx = phase.index;

  // New question → reset local state
  useEffect(() => {
    setPicked(phase.myOption);
    setSent(phase.answered ?? false);
    setText('');
    setSentText('');
  }, [idx]);

  // "Locked in" is only shown once the server has confirmed the answer (or already had it before a reload).
  const confirmed = (ack?.q === idx && ack.ok) || phase.answered === true;
  const rejected = ack && ack.q === idx && !ack.ok && ack.reason !== 'duplicate' ? ack.reason : null;
  const closed = rejected === 'late' || rejected === 'closed' || remaining <= 0;
  const locked = (sent && !phase.allowChange) || closed || phase.paused;
  const secs = Math.ceil(remaining / 1000);

  const submit = (opt?: number, t?: string) => {
    if (locked) return;
    if (opt !== undefined) setPicked(opt);
    if (t !== undefined) setSentText(t);
    setSent(true);
    socket.current?.send({ t: 'answer', q: idx, option: opt, text: t });
    navigator.vibrate?.(30);
  };

  const count = phase.qtype === 'tf' ? 2 : (phase.optionCount ?? 0);
  return (
    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 12, minHeight: 0 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <span className="muted-on-dark" style={{ fontWeight: 700 }}>
          {idx + 1}/{phase.total}
        </span>
        <div
          style={{ flex: 1, height: 12, borderRadius: 6, background: '#2b3555', overflow: 'hidden' }}
          aria-hidden="true"
        >
          <div
            style={{
              height: '100%',
              width: `${Math.min(100, (remaining / phase.limitMs) * 100)}%`,
              background: secs <= 5 ? 'var(--bad)' : 'var(--accent)',
              transition: 'width 100ms linear',
            }}
          />
        </div>
        <span
          style={{ fontWeight: 800, minWidth: 28, textAlign: 'right' }}
          role="timer"
          aria-label={`${secs} seconds left`}
        >
          {secs}
        </span>
      </div>

      {phase.paused && (
        <div
          role="status"
          style={{
            background: 'var(--warn)',
            color: '#1a1300',
            textAlign: 'center',
            borderRadius: 12,
            padding: 8,
            fontWeight: 800,
          }}
        >
          ⏸ Paused by the host
        </div>
      )}

      {phase.qtype === 'text' ? (
        <form
          style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 12, justifyContent: 'center' }}
          onSubmit={(e) => {
            e.preventDefault();
            if (text.trim()) submit(undefined, text.trim());
          }}
        >
          {phase.hint && (
            <div className="phone-hint" data-testid="phone-hint" aria-label={`Hint: ${phase.hint.spoken}`}>
              <span aria-hidden="true">💡 </span>
              <span className="phone-hint-pattern">{phase.hint.pattern}</span>
            </div>
          )}
          <label htmlFor="ans" className="muted-on-dark" style={{ textAlign: 'center', fontWeight: 600 }}>
            Type your answer
          </label>
          <input
            id="ans"
            className="input input-dark"
            style={{ minHeight: 64, fontSize: 24, textAlign: 'center' }}
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={40}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            disabled={locked}
            enterKeyHint="send"
          />
          <button className="btn btn-primary btn-lg" disabled={locked || !text.trim()} type="submit">
            Submit
          </button>
          {sent && (confirmed ? <LockedIn detail={sentText ? `“${sentText}”` : undefined} /> : <Sending />)}
        </form>
      ) : (
        <div
          style={{
            flex: 1,
            display: 'grid',
            gap: 12,
            gridTemplateColumns: count <= 2 ? '1fr' : '1fr 1fr',
            gridAutoRows: '1fr',
            minHeight: 0,
          }}
        >
          {Array.from({ length: count }, (_, i) => (
            <button
              key={i}
              className={`tile ${phase.qtype === 'tf' ? `tile-tf-${i}` : `tile-${i}`} ${picked !== undefined && picked !== i ? 'dim' : ''}`}
              style={{
                minHeight: 64,
                justifyContent: 'center',
                flexDirection: 'column',
                gap: 4,
                fontSize: phase.qtype === 'tf' ? 32 : 56,
              }}
              disabled={locked}
              aria-label={phase.qtype === 'tf' ? (i === 0 ? 'True' : 'False') : `Option ${SHAPE_LETTERS[i]}`}
              aria-pressed={picked === i}
              onClick={() => submit(i)}
            >
              <span aria-hidden="true" style={{ lineHeight: 1 }}>
                {phase.qtype === 'tf' ? (i === 0 ? '✔' : '✖') : SHAPES[i]}
              </span>
              <span style={{ fontSize: 22 }}>
                {phase.qtype === 'tf' ? (i === 0 ? 'True' : 'False') : SHAPE_LETTERS[i]}
              </span>
            </button>
          ))}
        </div>
      )}

      {phase.qtype !== 'text' &&
        sent &&
        (confirmed ? <LockedIn detail={phase.allowChange ? 'Tap another to change' : undefined} /> : <Sending />)}
      {closed && !sent && (
        <div role="status" className="muted-on-dark" style={{ textAlign: 'center', fontWeight: 700 }}>
          Time's up
        </div>
      )}
    </div>
  );
}

const Sending = () => (
  <div role="status" className="muted-on-dark" style={{ textAlign: 'center', fontWeight: 700, fontSize: 18 }}>
    Sending…
  </div>
);

const LockedIn = ({ detail }: { detail?: string }) => {
  const fun = useGame((s) => (s.phase?.t === 'question' ? s.phase.funCallouts !== false : true));
  const idx = useGame((s) => (s.phase?.t === 'question' ? s.phase.index : 0));
  const quip = LOCK_IN_QUIPS[(idx * 7 + 3) % LOCK_IN_QUIPS.length];
  return (
    <div
      role="status"
      className="pop-in"
      style={{ textAlign: 'center', fontWeight: 800, fontSize: 20, color: '#86efac' }}
    >
      ✓ Locked in
      {detail ? <div style={{ fontSize: 15, fontWeight: 600 }}>{detail}</div> : null}
      {fun && !detail && <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--on-stage-muted)' }}>{quip}</div>}
    </div>
  );
};

function RevealView({
  phase,
}: {
  phase: Extract<NonNullable<ReturnType<typeof useGame.getState>['phase']>, { t: 'reveal' }>;
}) {
  const you = phase.you;
  const calloutId = you?.callout?.id;
  const calloutFx = you?.callout?.fx;
  useEffect(() => {
    if (!calloutId) return;
    const id = setTimeout(() => {
      if (calloutFx === 'boom') sfx.boom();
      else if (calloutFx === 'fire') sfx.fire();
      else if (calloutFx === 'tumbleweed' || calloutFx === 'zzz') sfx.tumble();
      else sfx.pop();
    }, 500);
    return () => clearTimeout(id);
  }, [calloutId]);
  const verdict = !you?.answered ? 'none' : you.voided ? 'void' : you.correct ? 'right' : 'wrong';
  const style = {
    right: { bg: '#052e16', fg: '#86efac', title: 'Correct!' },
    wrong: { bg: '#3b1218', fg: '#fca5a5', title: 'Not quite' },
    void: { bg: '#3b1218', fg: '#fdba74', title: 'Answer voided' },
    none: { bg: '#1f2740', fg: '#c3cbe0', title: "Time's up" },
  }[verdict];
  return (
    <div
      className="fade-in"
      style={{
        flex: 1,
        margin: '-12px -16px',
        padding: 16,
        background: style.bg,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 10,
        textAlign: 'center',
      }}
    >
      <div style={{ fontSize: 40, fontWeight: 800, color: style.fg }}>{style.title}</div>
      {verdict === 'right' && you && (
        <>
          <div className="pop-in" style={{ fontSize: 72, fontWeight: 800 }}>
            +{you.points}
          </div>
          {you.bonus > 0 && <div>🔥 includes +{you.bonus} streak bonus</div>}
        </>
      )}
      {verdict === 'void' && you && (
        <div style={{ fontSize: 22 }}>
          👀 You switched away during the question.
          {you.penalty > 0 && <div style={{ fontWeight: 800 }}>−{you.penalty} points</div>}
        </div>
      )}
      {phase.qtype === 'text' && verdict !== 'right' && phase.accepted.length > 0 && (
        <div className="muted-on-dark">Answer: {phase.accepted[0]}</div>
      )}
      {you?.callout && (
        <div style={{ marginTop: 8 }} data-testid="phone-callout">
          <CalloutSticker callout={you.callout} size="phone" tilt={-2} />
        </div>
      )}
      {you && (
        <div style={{ marginTop: 12, fontSize: 22 }}>
          <b>{you.total.toLocaleString()}</b> pts · rank <b>#{you.rank}</b>
          {you.streak >= 2 && <span> · 🔥 {you.streak}</span>}
        </div>
      )}
    </div>
  );
}

function WarnedModal({ flag, strikesLeft, onClose }: { flag: FlagInfo; strikesLeft: number; onClose: () => void }) {
  const msg =
    flag.severity === 'minor'
      ? 'You were flagged. No points lost this time.'
      : flag.severity === 'moderate'
        ? "Your answer for that question doesn't count."
        : `Your answer is void and 500 points were deducted${flag.quickAnswer ? ' (you answered right after returning)' : ''}.`;
  const ref = useDialog<HTMLDivElement>(true, onClose);
  return (
    <div
      ref={ref}
      role="alertdialog"
      aria-modal="true"
      aria-label="Warning"
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(0,0,0,.7)',
        zIndex: 50,
        display: 'grid',
        placeItems: 'center',
        padding: 24,
      }}
    >
      <div
        className="pop-in"
        style={{
          background: 'var(--stage-2)',
          borderRadius: 20,
          padding: 24,
          maxWidth: 380,
          textAlign: 'center',
          border: '2px solid var(--warn)',
        }}
      >
        <div style={{ fontSize: 56 }}>👀</div>
        <h2 style={{ margin: '4px 0' }}>We noticed that</h2>
        <p style={{ margin: '8px 0' }}>
          You left the quiz for {(flag.awayMs / 1000).toFixed(1)}s. {msg}
        </p>
        <p className="muted-on-dark" style={{ fontSize: 14 }}>
          {strikesLeft} strike point{strikesLeft === 1 ? '' : 's'} left before removal. Everyone in the room can see
          this flag. If it was a mistake, the host can clear it.
        </p>
        <button className="btn btn-primary btn-lg" onClick={onClose} style={{ width: '100%' }}>
          Got it
        </button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Presence + heartbeat                                                */
/* ------------------------------------------------------------------ */

function usePresence(socket: React.RefObject<GameSocket | null>, questionOpen: boolean) {
  // Listeners run for the whole game; the server only counts events during open questions.
  useEffect(() => {
    let away: { at: number } | null = null;
    const send = (state: 'hidden' | 'visible' | 'blur' | 'focus' | 'left', awayMs?: number) =>
      socket.current?.send({ t: 'presence', state, awayMs: awayMs === undefined ? undefined : Math.round(awayMs) });
    const begin = (state: 'hidden' | 'blur') => {
      if (!away) away = { at: Date.now() };
      send(state);
    };
    const end = (state: 'visible' | 'focus') => {
      if (!away) return; // already reported by the other event (visible then focus)
      const ms = Date.now() - away.at;
      away = null;
      send(state, ms);
    };
    const onVis = () => (document.hidden ? begin('hidden') : end('visible'));
    const onBlur = () => !document.hidden && begin('blur');
    const onFocus = () => !document.hidden && end('focus');
    const onHide = () => send('left');
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('blur', onBlur);
    window.addEventListener('focus', onFocus);
    window.addEventListener('pagehide', onHide);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('pagehide', onHide);
    };
  }, [socket]);

  // Heartbeat: each ping carries the longest gap this phone measured between its own ticks since the question
  // opened. A frozen (backgrounded) page skips ticks; a slow network only delays the pings, which the server
  // ignores. The value is cumulative, so a ping lost while offline doesn't lose it.
  useEffect(() => {
    if (!questionOpen) return;
    let last = performance.now();
    let maxGap = 0;
    const id = setInterval(() => {
      const now = performance.now();
      maxGap = Math.max(maxGap, now - last);
      last = now;
      socket.current?.send({ t: 'ping', rtt: socket.current.rtt, gap: Math.round(maxGap) });
    }, HEARTBEAT_MS);
    return () => clearInterval(id);
  }, [questionOpen, socket]);
}
