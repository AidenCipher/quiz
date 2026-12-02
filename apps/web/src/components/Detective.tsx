import type { Suspect } from '../lib/reduce';

/**
 * "Detective owl", an original character: round owl, deerstalker hat and a magnifying glass.
 * Animations are CSS keyframes (see index.css) and collapse to a fade under reduced motion.
 */
export function Owl({ severity, size = 120 }: { severity: Suspect['flag']['severity']; size?: number }) {
  const narrow = severity === 'minor';
  const stare = severity === 'moderate';
  const point = severity === 'major';
  return (
    <svg viewBox="0 0 120 120" width={size} height={size} aria-hidden="true">
      {/* body */}
      <ellipse cx="55" cy="72" rx="34" ry="36" fill="#a16207" />
      <ellipse cx="55" cy="82" rx="20" ry="24" fill="#fde68a" />
      {/* hat */}
      <path d="M26 44 Q55 6 84 44 Q55 36 26 44Z" fill="#78350f" />
      <rect x="22" y="42" width="66" height="7" rx="3" fill="#451a03" />
      <circle cx="55" cy="14" r="4" fill="#451a03" />
      {/* eyes */}
      <circle cx="42" cy="58" r="13" fill="#fff" />
      <circle cx="68" cy="58" r="13" fill="#fff" />
      <circle cx={stare ? 46 : 43} cy={narrow ? 60 : 58} r="6" fill="#111827" />
      <circle cx={stare ? 72 : 69} cy={narrow ? 60 : 58} r="6" fill="#111827" />
      {narrow && (
        <>
          <rect x="28" y="44" width="28" height="9" fill="#a16207" />
          <rect x="54" y="44" width="28" height="9" fill="#a16207" />
        </>
      )}
      {/* brows */}
      <path
        d={stare || point ? 'M30 46 L52 52' : 'M30 48 L52 50'}
        stroke="#451a03"
        strokeWidth="4"
        strokeLinecap="round"
      />
      <path
        d={stare || point ? 'M80 46 L58 52' : 'M80 48 L58 50'}
        stroke="#451a03"
        strokeWidth="4"
        strokeLinecap="round"
      />
      {/* beak */}
      <path d="M50 68 L60 68 L55 78Z" fill="#f59e0b" />
      {/* magnifying glass */}
      <g className={point ? 'lens-wiggle' : undefined}>
        <circle cx="96" cy="84" r="14" fill="rgba(186,230,253,.55)" stroke="#e5e7eb" strokeWidth="5" />
        <path d="M86 94 L72 108" stroke="#e5e7eb" strokeWidth="6" strokeLinecap="round" />
      </g>
    </svg>
  );
}

const OUTLINE: Record<string, string> = {
  minor: 'flag-outline-minor',
  moderate: 'flag-outline-moderate',
  major: 'flag-outline-major',
  removed: 'flag-outline-major',
};

/** One suspect row for the big screen: avatar tile with the owl sliding out beside it. */
const SEV_BG: Record<string, string> = {
  minor: '#fff4c2',
  moderate: '#ffe0b8',
  major: '#ffd0d6',
  removed: '#e4dcff',
};
const SEV_TAG: Record<string, string> = {
  minor: 'Minor',
  moderate: 'Suspicious',
  major: 'Busted',
  removed: 'Removed',
};

/**
 * One suspect, as a readable card for the projector: a media slot (the detective owl), the player's face, their
 * name, what happened and the funny line. Light card, ink text, big type: legible from the back of a room.
 */
export function SuspectRow({
  suspect,
  avatar,
  big = false,
  media,
}: {
  suspect: Suspect;
  avatar: React.ReactNode;
  big?: boolean;
  /** Shown in the left slot instead of the owl: the animated meme scene. The face then sits beside the name. */
  media?: React.ReactNode;
}) {
  const sev = suspect.flag.severity;
  const quip = 'quip' in suspect.flag ? suspect.flag.quip : undefined;
  const label =
    sev === 'removed'
      ? 'was escorted out'
      : sev === 'major'
        ? 'caught red-handed'
        : sev === 'moderate'
          ? 'looks suspicious'
          : 'left the tab';
  const k = big ? 1 : 0.82;
  return (
    <div
      className="suspect-card"
      role="status"
      aria-label={`${suspect.flag.nickname} ${label}`}
      style={{
        background: SEV_BG[sev],
        padding: `${14 * k}px ${22 * k}px ${14 * k}px ${14 * k}px`,
        gap: 18 * k,
      }}
    >
      <div
        className={media ? undefined : `det-${sev}`}
        style={{ flex: 'none', width: media ? (big ? 300 : 180) : 140 * k, display: 'grid', placeItems: 'center' }}
      >
        {media ?? <Owl severity={sev} size={140 * k} />}
      </div>
      {!media && (
        <div
          className={`relative rounded-2xl ${OUTLINE[sev]} ${sev === 'removed' ? 'det-removed' : ''}`}
          style={{ background: '#fff', padding: 6, flex: 'none' }}
        >
          {avatar}
        </div>
      )}
      <div style={{ minWidth: 0, flex: 1 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 14 * k, flexWrap: 'wrap' }}>
          {media && (
            <div
              className={`relative rounded-2xl ${OUTLINE[sev]}`}
              style={{ background: '#fff', padding: 4, flex: 'none' }}
            >
              {avatar}
            </div>
          )}
          <span
            className="display"
            style={{ fontSize: 46 * k, fontWeight: 800, lineHeight: 1.05, overflowWrap: 'anywhere' }}
          >
            {suspect.flag.nickname}
          </span>
          <span className="suspect-tag" style={{ fontSize: 22 * k }}>
            {SEV_TAG[sev]}
          </span>
        </div>
        <div style={{ fontSize: 28 * k, fontWeight: 700, marginTop: 2 }}>{label}</div>
        {quip && (
          <div data-testid="flag-quip" style={{ fontSize: 30 * k, fontWeight: 800, lineHeight: 1.2, marginTop: 8 * k }}>
            <span aria-hidden="true">{quip.emoji} </span>
            {quip.text}
            {quip.ref && (
              <span className="suspect-ref" style={{ fontSize: 18 * k }}>
                {quip.ref}
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export function EyeBadge({ count }: { count: number }) {
  if (count <= 0) return null;
  return (
    <span className="eye-badge" title={`${count} flag${count > 1 ? 's' : ''}`}>
      👁 {count}
    </span>
  );
}
