/**
 * DIG DOWN logo. `<Logo />` is the full wordmark (shovel diving between the
 * words, strata underline); `<Logo variant="mark" />` is the square badge for
 * small sizes. Pure SVG, scales with `height`/`width`; fonts fall back
 * gracefully when Pirata One is unavailable.
 */
import { useId, type CSSProperties } from 'react';
import { OBJECT, UI } from './palette';

interface LogoProps {
  variant?: 'full' | 'mark';
  /** CSS size; the other dimension follows the aspect ratio. */
  height?: number | string;
  width?: number | string;
  className?: string;
  style?: CSSProperties;
  title?: string;
}

const FONT = "'Pirata One', 'UnifrakturCook', Georgia, 'Times New Roman', serif";

function Shovel({ id }: { id: string }) {
  return (
    <g>
      <rect x="-3" y="-44" width="6" height="52" fill={OBJECT.shovelWood} />
      <rect x="-3" y="-44" width="2.2" height="52" fill="#b47a3c" />
      <path d="M-13 -50h26v7h-4v-3h-18v3h-4z" fill="#b47a3c" />
      <path d="M-6 6h12l2 6h-16z" fill="#7f8996" />
      <path d="M-9 12h18c4 4 6 11 4 18-1.6 5.5-7 11-13 14-6-3-11.4-8.5-13-14-2-7 0-14 4-18z" fill={`url(#${id}-steel)`} />
      <path d="M0 13l3 29-3 4-3-4z" fill="#fff" opacity="0.35" />
    </g>
  );
}

export function Logo({ variant = 'full', height, width, className, style, title = 'Dig Down' }: LogoProps) {
  const id = useId().replace(/:/g, '');
  const defs = (
    <defs>
      <linearGradient id={`${id}-steel`} x1="0" y1="0" x2="1" y2="0">
        <stop offset="0" stopColor="#dfe6ee" />
        <stop offset="0.55" stopColor="#aeb7c2" />
        <stop offset="1" stopColor="#7f8996" />
      </linearGradient>
      <linearGradient id={`${id}-gold`} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#fff4dc" />
        <stop offset="0.55" stopColor={UI.gold} />
        <stop offset="1" stopColor="#e08a1e" />
      </linearGradient>
      <linearGradient id={`${id}-bg`} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#3a2416" />
        <stop offset="1" stopColor="#120a06" />
      </linearGradient>
    </defs>
  );

  if (variant === 'mark') {
    return (
      <svg role="img" aria-label={title} viewBox="0 0 100 100" height={height ?? width} width={width ?? height} className={className} style={style}>
        <title>{title}</title>
        {defs}
        <rect width="100" height="100" rx="22" fill={`url(#${id}-bg)`} />
        <path d="M0 74h100v26H0z" fill="#5e3d25" />
        <path d="M0 74h100v6H0z" fill="#7fa650" />
        <path d="M0 88h100v12H0z" fill="#3d2616" />
        <path d="M30 32l20 16 20-16" fill="none" stroke={UI.ember} strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" opacity="0.9" />
        <g transform="translate(50 56) scale(0.82)">
          <Shovel id={id} />
        </g>
      </svg>
    );
  }

  return (
    <svg role="img" aria-label={title} viewBox="0 0 560 190" height={height} width={width ?? (height === undefined ? '100%' : undefined)} className={className} style={style}>
      <title>{title}</title>
      {defs}
      <g fontFamily={FONT} fontSize="104" textAnchor="middle" fontWeight="700" strokeLinejoin="round">
        <text x="150" y="104" fill="#120a06" stroke="#120a06" strokeWidth="14">DIG</text>
        <text x="408" y="104" fill="#120a06" stroke="#120a06" strokeWidth="14">DOWN</text>
        <text x="150" y="104" fill={`url(#${id}-gold)`}>DIG</text>
        <text x="408" y="104" fill={`url(#${id}-gold)`}>DOWN</text>
      </g>
      {/* shovel diving between the words */}
      <g transform="translate(282 62) scale(0.78)">
        <ellipse cx="0" cy="62" rx="26" ry="6" fill="#000" opacity="0.35" />
        <Shovel id={id} />
      </g>
      {/* strata underline */}
      <g>
        <path d="M18 138h524l-10 12H28z" fill="#7a5030" />
        <path d="M18 138h524l-4 5H22z" fill="#7fa650" />
        <path d="M44 156h472l-8 10H52z" fill="#523320" />
        <path d="M84 172h392l-8 9H92z" fill="#3a2416" />
        <path d="M300 146l4 4 4-4z M180 160l3 3 3-3z" fill={OBJECT.gem[1]} />
      </g>
    </svg>
  );
}

export default Logo;
