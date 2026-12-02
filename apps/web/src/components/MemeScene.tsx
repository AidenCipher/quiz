import type { MemeId } from '@quiz/shared/callouts';
import { useId, type ReactNode } from 'react';
import { Hoot, type HootMood } from './Hoot';

/*
 * Original animated "meme" scenes starring Hoot, drawn for this app in the style of well-known meme formats
 * (two labels and a glance, a calm owl in a burning room, a camera viewfinder…). No meme image, film still or
 * character is copied: only the format is borrowed. Captions use the classic white-with-black-outline look via
 * the visitor's own system fonts (Impact where available), so nothing is downloaded from a third party.
 * Every loop ends on a good pose, because reduced motion freezes animations on their last frame.
 */

const INK = '#1a1033';

/** Hoot placed at (x, y) in scene units, `size` wide, with an optional animation class on an inner group. */
function Owl({ x, y, size, mood, anim }: { x: number; y: number; size: number; mood: HootMood; anim?: string }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <g className={anim}>
        <Hoot mood={mood} size={size} />
      </g>
    </g>
  );
}

/** Meme caption: white Impact with a thick black outline. */
function Cap({ x = 120, y, size = 20, children }: { x?: number; y: number; size?: number; children: ReactNode }) {
  return (
    <text x={x} y={y} fontSize={size} className="meme-cap" textAnchor="middle">
      {children}
    </text>
  );
}

/** A plain label (for the two-thing formats). */
function Label({ x, y, size = 12, children }: { x: number; y: number; size?: number; children: ReactNode }) {
  return (
    <text x={x} y={y} fontSize={size} className="meme-label" textAnchor="middle">
      {children}
    </text>
  );
}

const SCENES: Record<MemeId, (uid: string) => ReactNode> = {
  /* Distracted Boyfriend: Hoot turns away from "the quiz" towards a glowing "other tab". */
  distracted: () => (
    <>
      <rect width="240" height="180" fill="#9ee3ff" />
      <rect y="132" width="240" height="48" fill="#e8d5b0" />
      <circle cx="200" cy="30" r="14" fill="#ffd23f" />
      <g>
        <rect x="12" y="70" width="58" height="66" rx="8" fill="#fff" stroke={INK} strokeWidth="3" />
        <circle cx="31" cy="94" r="4" fill={INK} />
        <circle cx="51" cy="94" r="4" fill={INK} />
        <path d="M27 86 l9 4 M55 86 l-9 4" stroke={INK} strokeWidth="3" strokeLinecap="round" />
        <path d="M30 118 q11 -9 22 0" fill="none" stroke={INK} strokeWidth="3" strokeLinecap="round" />
        <Label x={41} y={64}>
          THE QUIZ
        </Label>
      </g>
      <Owl x={78} y={56} size={78} mood="sideeye" anim="m-turn" />
      <g className="m-glow">
        <rect x="172" y="70" width="48" height="76" rx="9" fill={INK} />
        <rect x="177" y="77" width="38" height="58" rx="5" fill="#ff6b81" />
        <path d="M196 92 l3 7 7 1 -5 5 1 7 -6 -4 -6 4 1 -7 -5 -5 7 -1z" fill="#ffd23f" />
        <text x="196" y="126" fontSize="16" textAnchor="middle">
          ✨
        </text>
      </g>
      <Label x={196} y={64}>
        OTHER TAB
      </Label>
    </>
  ),

  /* This Is Fine: Hoot with a mug, calm, while flames flicker all around. */
  thisisfine: () => (
    <>
      <rect width="240" height="180" fill="#f6c36a" />
      <rect y="140" width="240" height="40" fill="#a8743a" />
      <g fill="#8a8a8a" opacity="0.7" className="m-drift">
        <ellipse cx="60" cy="14" rx="40" ry="12" />
        <ellipse cx="170" cy="10" rx="50" ry="13" />
      </g>
      {[8, 40, 196, 224].map((x, i) => (
        <path
          key={x}
          className="m-flicker"
          style={{ animationDelay: `${i * 0.15}s` }}
          d={`M${x - 14} 180 Q${x - 18} 140 ${x - 4} 122 Q${x} 140 ${x + 6} 116 Q${x + 18} 148 ${x + 14} 180 Z`}
          fill="#ff6b3d"
          stroke="#ffd23f"
          strokeWidth="3"
        />
      ))}
      <rect x="128" y="126" width="22" height="18" rx="3" fill="#fff" stroke={INK} strokeWidth="3" />
      <path d="M150 130 q8 1 0 10" fill="none" stroke={INK} strokeWidth="3" />
      <Owl x={66} y={56} size={78} mood="happy" />
      <g>
        <rect x="128" y="26" width="104" height="40" rx="12" fill="#fff" stroke={INK} strokeWidth="3" />
        <path d="M140 64 l-8 14 18 -12" fill="#fff" stroke={INK} strokeWidth="3" strokeLinejoin="round" />
        <text x="180" y="51" fontSize="15" textAnchor="middle" className="meme-label">
          THIS IS FINE.
        </text>
      </g>
    </>
  ),

  /* Caught in 4K: a camera viewfinder, REC blinking, Hoot frozen mid-sneak. */
  caught4k: () => (
    <>
      <rect width="240" height="180" fill="#2b2b38" />
      <rect y="132" width="240" height="48" fill="#3b3b4d" />
      <g className="m-zoomin">
        <Owl x={84} y={44} size={72} mood="shock" />
      </g>
      <g fill="none" stroke="#fff" strokeWidth="4" strokeLinecap="round">
        <path d="M14 34 v-18 h18 M226 34 v-18 h-18 M14 146 v18 h18 M226 146 v18 h-18" />
        <path d="M110 90 h20 M120 80 v20" strokeWidth="2" opacity="0.7" />
      </g>
      <circle cx="26" cy="30" r="6" fill="#ff2a3d" className="m-blink" />
      <text x="38" y="35" fontSize="13" fill="#fff" fontWeight="800" fontFamily="system-ui, sans-serif">
        REC
      </text>
      <text x="214" y="35" fontSize="13" fill="#fff" fontWeight="800" textAnchor="end" fontFamily="system-ui">
        4K HDR
      </text>
      <text x="26" y="50" fontSize="10" fill="#fff" fontFamily="ui-monospace, Menlo, monospace">
        00:04:20
      </text>
      <Cap y={168} size={22}>
        CAUGHT IN 4K
      </Cap>
    </>
  ),

  /* Dramatic zoom: three snap zooms on a shocked Hoot. */
  dramatic: (uid) => (
    <>
      <defs>
        <radialGradient id={`${uid}-vig`}>
          <stop offset="0.45" stopColor="#5b2bb5" />
          <stop offset="1" stopColor="#140a2e" />
        </radialGradient>
      </defs>
      <rect width="240" height="180" fill={`url(#${uid}-vig)`} />
      <g className="m-dramatic">
        <Owl x={78} y={48} size={84} mood="shock" />
      </g>
      <Cap y={28} size={22}>
        DUN DUN
      </Cap>
      <Cap y={168} size={24}>
        DUNNN!
      </Cap>
    </>
  ),

  /* Side-eye: a two-frame GIF, innocent then side-eye. */
  sideeye: () => (
    <>
      <rect width="240" height="180" fill="#ffd0d6" />
      <g className="m-frame-a">
        <Owl x={78} y={38} size={84} mood="happy" />
      </g>
      <g className="m-frame-b">
        <Owl x={78} y={38} size={84} mood="sideeye" />
      </g>
      <Cap y={26} size={18}>
        WHEN THE QUIZ
      </Cap>
      <Cap y={170} size={18}>
        ISN’T LOOKING
      </Cap>
    </>
  ),

  /* Doomscrolling: lit by a phone at night, reels scrolling past. */
  doomscroll: (uid) => (
    <>
      <rect width="240" height="180" fill="#1d1440" />
      <circle cx="34" cy="30" r="12" fill="#fff4c2" />
      <ellipse cx="110" cy="92" rx="54" ry="46" fill="#5ac8fa" opacity="0.22" className="m-halo" />
      <Owl x={58} y={48} size={86} mood="sideeye" />
      <defs>
        <clipPath id={`${uid}-screen`}>
          <rect x="152" y="70" width="44" height="74" rx="6" />
        </clipPath>
      </defs>
      <rect x="146" y="62" width="56" height="90" rx="10" fill={INK} stroke="#fff" strokeWidth="2" />
      <g clipPath={`url(#${uid}-screen)`}>
        <g className="m-scroll">
          {['#ff6b81', '#ffd23f', '#6ee7a0', '#c9a0ff', '#ff6b81', '#ffd23f', '#6ee7a0', '#c9a0ff'].map((c, i) => (
            <rect key={i} x="152" y={70 + i * 26} width="44" height="22" rx="4" fill={c} />
          ))}
        </g>
      </g>
      <Cap y={172} size={18}>
        JUST ONE MORE REEL
      </Cap>
    </>
  ),

  /* Sneaking: tiptoeing across the frame. */
  sneak: () => (
    <>
      <rect width="240" height="180" fill="#e4dcff" />
      <rect y="136" width="240" height="44" fill="#c9a0ff" />
      <g className="m-sneak">
        <Owl x={82} y={56} size={76} mood="sideeye" />
        <text x="164" y="70" fontSize="18" className="m-notes">
          ♪
        </text>
        <text x="176" y="56" fontSize="14" className="m-notes" style={{ animationDelay: '0.4s' }}>
          ♫
        </text>
      </g>
      <Cap y={26} size={18}>
        QUICK TAB HOP
      </Cap>
      <Cap y={172} size={18}>
        NOBODY SAW THAT
      </Cap>
    </>
  ),

  /* Two-panel "no / yes" format. */
  drake: () => (
    <>
      <rect width="240" height="180" fill="#fff" />
      <rect width="104" height="90" fill="#ffe0b8" />
      <rect y="90" width="104" height="90" fill="#bff5c3" />
      <path d="M104 0 V180 M0 90 H240" stroke={INK} strokeWidth="3" />
      <Owl x={18} y={10} size={62} mood="sideeye" />
      <text x="80" y="40" fontSize="20">
        ✋
      </text>
      <Label x={172} y={42} size={14}>
        ANSWERING
      </Label>
      <Label x={172} y={60} size={14}>
        THE QUIZ
      </Label>
      <g className="m-panel">
        <Owl x={18} y={100} size={62} mood="proud" />
        <text x="78" y="140" fontSize="20">
          👉
        </text>
        <Label x={172} y={132} size={14}>
          OPENING
        </Label>
        <Label x={172} y={150} size={14}>
          ANOTHER TAB
        </Label>
      </g>
    </>
  ),

  /* Emergency meeting: flashing red alarm, Hoot points. */
  emergency: () => (
    <>
      <rect width="240" height="180" className="m-alarm" />
      <g fill="#fff" opacity="0.15">
        <path d="M120 90 L0 0 H60Z M120 90 L240 0 H180Z M120 90 L0 180 H60Z M120 90 L240 180 H180Z" />
      </g>
      <Cap y={34} size={24}>
        EMERGENCY
      </Cap>
      <Cap y={60} size={24}>
        MEETING
      </Cap>
      <g className="m-shake">
        <Owl x={82} y={70} size={76} mood="shock" />
      </g>
      <text x="196" y="132" fontSize="26" textAnchor="middle" className="meme-cap">
        SUS
      </text>
    </>
  ),

  /* Ghosted: Hoot under a sheet, ears poking out, floating. */
  ghost: () => (
    <>
      <rect width="240" height="180" fill="#2a1f5a" />
      <circle cx="200" cy="34" r="16" fill="#fff4c2" />
      {[30, 70, 150, 220].map((x, i) => (
        <circle key={x} cx={x} cy={20 + (i % 2) * 18} r="1.6" fill="#fff" />
      ))}
      <g className="m-float">
        <path d="M100 52 L94 34 L112 46 Z M140 52 L146 34 L128 46 Z" fill="#a974f0" stroke={INK} strokeWidth="3" />
        <path
          d="M84 140 Q80 50 120 46 Q160 50 156 140 q-9 -10 -18 0 q-9 -10 -18 0 q-9 -10 -18 0 q-9 -10 -18 0Z"
          fill="#fff"
          stroke={INK}
          strokeWidth="3"
          strokeLinejoin="round"
        />
        <ellipse cx="108" cy="84" rx="7" ry="10" fill={INK} />
        <ellipse cx="132" cy="84" rx="7" ry="10" fill={INK} />
      </g>
      <Cap y={172} size={18}>
        GHOSTED THE QUIZ
      </Cap>
    </>
  ),
};

/** An animated meme-format scene with a little "GIF" badge. Decorative: the flag card carries the words. */
export function MemeScene({ id, width = 200 }: { id: MemeId; width?: number }) {
  const uid = `m${useId().replace(/:/g, '')}`;
  const scene = SCENES[id];
  if (!scene) return null;
  return (
    <svg
      viewBox="0 0 240 180"
      width={width}
      height={width * 0.75}
      className={`meme meme-${id}`}
      aria-hidden="true"
      data-meme={id}
    >
      <g className="m-jitter">{scene(uid)}</g>
      <g>
        <rect x="204" y="160" width="30" height="15" rx="4" fill="rgba(0,0,0,.65)" />
        <text x="219" y="171.5" fontSize="10" fill="#fff" textAnchor="middle" fontWeight="900" fontFamily="system-ui">
          GIF
        </text>
      </g>
    </svg>
  );
}

export default MemeScene;
