import { toggleMuted, useAudioSettings } from './audio';

const FONT = "'Pirata One', 'Inter', sans-serif";

/** Mute toggle in the menu/pause visual style. Global key: M. */
export default function MuteButton({ style }: { style?: React.CSSProperties }) {
  const muted = useAudioSettings((s) => s.muted);
  return (
    <button
      onClick={toggleMuted}
      aria-label={muted ? 'Unmute sound' : 'Mute sound'}
      aria-pressed={muted}
      data-testid="mute-button"
      style={{
        background: 'rgba(100,180,255,0.12)',
        border: '1px solid rgba(100,180,255,0.3)',
        borderRadius: 10,
        padding: '8px 18px',
        minHeight: 44,
        color: '#fff',
        fontSize: 15,
        fontFamily: FONT,
        letterSpacing: 2,
        textTransform: 'uppercase',
        cursor: 'pointer',
        pointerEvents: 'auto',
        backdropFilter: 'blur(8px)',
        touchAction: 'manipulation',
        ...style,
      }}
    >
      {muted ? '🔇 Sound Off' : '🔊 Sound On'} <span style={{ opacity: 0.45 }}>[M]</span>
    </button>
  );
}
