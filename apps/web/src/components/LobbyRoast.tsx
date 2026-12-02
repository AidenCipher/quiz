import { useEffect, useState } from 'react';
import { sfx } from '../lib/sound';
import { useGame } from '../lib/store';
import { CalloutFx, CalloutSticker } from './CalloutSticker';

const SHOW_MS = 6000;

/** The latest lobby roast, for a few seconds: on the projector (`stage`) and on phones (`phone`). */
export function LobbyRoast({ size }: { size: 'stage' | 'phone' }) {
  const roast = useGame((s) => s.roast);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!roast) return;
    setVisible(true);
    if (roast.callout.fx === 'boom') sfx.boom();
    else sfx.pop();
    const t = setTimeout(() => setVisible(false), SHOW_MS);
    return () => clearTimeout(t);
  }, [roast?.callout.id]);
  if (!roast || !visible) return null;
  const stage = size === 'stage';
  return (
    <>
      {stage && <CalloutFx callout={roast.callout} big />}
      <div
        data-testid={stage ? 'stage-roast' : 'phone-roast'}
        style={
          stage
            ? {
                position: 'absolute',
                left: 0,
                right: 0,
                bottom: 130, // clear of the host's control bar
                zIndex: 16,
                pointerEvents: 'none',
                display: 'grid',
                justifyItems: 'end',
                gap: 10,
              }
            : { display: 'grid', justifyItems: 'center', gap: 6 }
        }
      >
        {roast.by && (
          <div className="roast-by" style={{ fontSize: stage ? 26 : 13 }}>
            <span aria-hidden="true">🎯 </span>
            {roast.by} pressed roast
          </div>
        )}
        <CalloutSticker callout={roast.callout} size={stage ? 'stage' : 'phone'} tilt={-2} showHoot={stage} />
      </div>
    </>
  );
}

/** The roast button on the phone's waiting screen, with the cooldown the server reports. */
export function RoastButton({ onRoast }: { onRoast: () => void }) {
  const ack = useGame((s) => s.roastAck);
  const [now, setNow] = useState(Date.now());
  const until = ack?.reason === 'cooldown' ? (ack.retryUntil ?? 0) : 0;
  const waitS = Math.max(0, Math.ceil((until - now) / 1000));
  useEffect(() => {
    if (!waitS) return;
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, [waitS]);
  const note =
    ack && Date.now() - ack.at < 4000
      ? ack.reason === 'nobody'
        ? 'Nobody else is here yet.'
        : ack.reason === 'off'
          ? 'Roasts are switched off for this game.'
          : null
      : null;
  return (
    <div style={{ display: 'grid', justifyItems: 'center', gap: 6 }}>
      <button className="btn btn-primary" onClick={onRoast} disabled={waitS > 0}>
        🎯 {waitS > 0 ? `Roast again in ${waitS}s` : 'Roast someone'}
      </button>
      {note && (
        <div role="status" className="muted-on-dark" style={{ fontSize: 14 }}>
          {note}
        </div>
      )}
    </div>
  );
}
