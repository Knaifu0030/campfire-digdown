/** Self-contained inline SVG icons for the menu screens (currentColor, 24x24 grid). */
import type { CSSProperties, ReactNode } from 'react';

export type IconName =
  | 'gem' | 'play' | 'calendar' | 'upgrades' | 'missions' | 'skins' | 'back' | 'check' | 'lock'
  | 'star' | 'depth' | 'heart' | 'shield' | 'magnet' | 'drill' | 'bolt' | 'flame' | 'clover' | 'boot'
  | 'menu' | 'refresh' | 'sound' | 'soundOff' | 'trail' | 'target' | 'trophy' | 'sparkle'
  | 'pause' | 'settings' | 'share' | 'copy' | 'close' | 'warning' | 'keyboard' | 'touch' | 'trash' | 'music'
  | 'dash' | 'timer' | 'rock' | 'chest' | 'up' | 'chevronDown' | 'chevronUp' | 'revive' | 'swipe' | 'gamepad';

const P: Record<IconName, ReactNode> = {
  gem: <path d="M6 3h12l4 6-10 12L2 9l4-6Zm0 0 3 6m9-6-3 6M2 9h20m-13 0 3 12 3-12" />,
  play: <path d="M7 4.5v15l13-7.5-13-7.5Z" fill="currentColor" />,
  calendar: <path d="M4 6h16v14H4V6Zm0 5h16M8 3v5m8-5v5" />,
  upgrades: <path d="M12 3 4 12h5v9h6v-9h5L12 3Z" />,
  missions: <path d="M5 3v18M5 4h13l-3 4.5 3 4.5H5" />,
  skins: <path d="M14 3l7 7-4 1-9 9-5 1 1-5 9-9 1-4Zm-3 6 4 4" />,
  back: <path d="M15 5l-7 7 7 7" />,
  check: <path d="M4 12.5 9.5 18 20 6.5" />,
  lock: <path d="M6 11h12v10H6V11Zm3 0V8a3 3 0 0 1 6 0v3" />,
  star: <path d="m12 3 2.7 5.6 6.1.8-4.5 4.2 1.1 6.1L12 16.8 6.6 19.7l1.1-6.1L3.2 9.4l6.1-.8L12 3Z" />,
  depth: <path d="M12 3v15m-6-5 6 6 6-6M5 21h14" />,
  heart: <path d="M12 20S4 14.5 4 9a4.2 4.2 0 0 1 8-1.8A4.2 4.2 0 0 1 20 9c0 5.500-8 11-8 11Z" />,
  shield: <path d="M12 3 4.500 6v6c0 4.500 3.200 7.500 7.500 9 4.300-1.500 7.500-4.500 7.500-9V6L12 3Z" />,
  magnet: <path d="M5 4v8a7 7 0 0 0 14 0V4h-4v8a3 3 0 0 1-6 0V4H5Zm0 4h4m6 0h4" />,
  drill: <path d="M3 9h8l6 3-6 3H3V9Zm14 3h4M6 9V6m4 3V6" />,
  bolt: <path d="M13 2 5 13h6l-1 9 9-12h-6l0-8Z" />,
  flame: <path d="M12 21c-4 0-6.500-2.800-6.500-6 0-3 2-4.500 3-7 2 1 3 2.500 3 4 1-1 1.500-3 1-6 4 2 6 6 6 9 0 3.200-2.500 6-6.500 6Z" />,
  clover: <path d="M12 12c-3-5-8-2-5 1-3 0-3 5 2 3m3-4c5-3 2-8-1-5m1 5c3 5 8 2 5-1 3 0 3-5-2-3m-3 4v8" />,
  boot: <path d="M8 3h6v9l6 3v5H5v-4l3-2V3Z" />,
  menu: <path d="M4 7h16M4 12h16M4 17h16" />,
  refresh: <path d="M20 12a8 8 0 1 1-2.500-5.800M20 4v5h-5" />,
  sound: <path d="M4 9h4l5-4v14l-5-4H4V9Zm13 0a4 4 0 0 1 0 6m2.500-9a8 8 0 0 1 0 12" />,
  soundOff: <path d="M4 9h4l5-4v14l-5-4H4V9Zm13 1 5 5m0-5-5 5" />,
  trail: <path d="M3 18c4 0 4-6 8-6s4-6 10-6M3 14c3 0 3-4 6-4M3 21c5 0 6-3 9-3" />,
  target: <path d="M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm0 5a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z" />,
  trophy: <path d="M7 4h10v5a5 5 0 0 1-10 0V4Zm-3 1h3v3a2 2 0 0 1-3-3Zm16 0h-3v3a2 2 0 0 0 3-3ZM12 14v4m-4 3h8" />,
  pause: <path d="M8 5v14M16 5v14" strokeWidth={3} />,
  settings: <path d="M12 8.500a3.500 3.500 0 1 0 0 7 3.500 3.500 0 0 0 0-7ZM12 2.500v3m0 13v3M2.500 12h3m13 0h3M5.300 5.300l2.100 2.100m9.200 9.200 2.100 2.100m0-13.400-2.100 2.100M7.400 16.600l-2.100 2.100" />,
  share: <path d="M12 3v12m0-12L8 7m4-4 4 4M5 13v7h14v-7" />,
  copy: <path d="M9 9h11v11H9V9Zm-4 6V4h11" />,
  close: <path d="M6 6l12 12M18 6 6 18" />,
  warning: <path d="M12 3.500 2.500 20h19L12 3.500ZM12 10v5m0 3v.010" />,
  keyboard: <path d="M3 6h18v12H3V6Zm4 4h.010M11 10h.010M15 10h.010M19 10h.010M7 14h10" />,
  touch: <path d="M7.500 2.500h9v19h-9v-19ZM11 18.500h2" />,
  trash: <path d="M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14" />,
  music: <path d="M9 18V5l11-2v13M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0Zm11-2a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z" />,
  dash: <path d="M5 6l6 6-6 6m8-12 6 6-6 6" />,
  timer: <path d="M12 7v5l3 2M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Z" />,
  rock: <path d="M5 19 3 11.500l5-6.500 8 1 5 6.500-3 6.500H5Z" />,
  chest: <path d="M4 10h16v10H4V10Zm0 0a8 6 0 0 1 16 0M11 14h2v3h-2v-3Z" />,
  up: <path d="M12 20V5m-6 6 6-6 6 6" />,
  chevronDown: <path d="M6 9l6 6 6-6" />,
  chevronUp: <path d="M6 15l6-6 6 6" />,
  revive: <path d="M12 20S4 14.500 4 9a4.200 4.200 0 0 1 8-1.800A4.200 4.200 0 0 1 20 9c0 5.500-8 11-8 11ZM12 8.500v5m-2.500-2.500h5" />,
  swipe: <path d="M3 12h18m-5-5 5 5-5 5M8 7l-5 5 5 5" />,
  gamepad: <path d="M6 8h12a4 4 0 0 1 4 4v1a3 3 0 0 1-5.500 1.500L15 13H9l-1.500 1.500A3 3 0 0 1 2 13v-1a4 4 0 0 1 4-4Zm2 2v3m-1.500-1.500h3M16 11h.010M18 12.500h.010" />,
  sparkle: <path d="M12 3v6m0 6v6M3 12h6m6 0h6M6.500 6.500l3 3m5 5 3 3m0-11-3 3m-5 5-3 3" />,
};

export default function Icon({ name, size = 20, style, className }: { name: IconName; size?: number; style?: CSSProperties; className?: string }) {
  return (
    <svg
      width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"
      aria-hidden="true" focusable="false" className={className} style={{ flex: 'none', ...style }}
    >
      {P[name]}
    </svg>
  );
}
