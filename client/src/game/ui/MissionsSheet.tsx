/** Bottom sheet with a scrim for the hub's missions summary (replaces the inline expand that overlapped the Daily button). */
import { useRef } from 'react';
import { MissionsCompact } from './MissionsPanel';
import type { MissionState } from '../meta';
import Icon from './icons';
import { Button, UIStyles } from './kit';
import { useFocusNav } from './useFocusNav';

export default function MissionsSheet({ missions, onClose, onAll }: { missions: MissionState[]; onClose: () => void; onAll: () => void }) {
  const root = useRef<HTMLDivElement>(null);
  useFocusNav({ root, onBack: onClose, defaultSelector: '[data-nav-id="sheet-all"]' });
  return (
    <div ref={root} className="dd-root" style={{ zIndex: 30, pointerEvents: 'auto' }}>
      <UIStyles />
      <div aria-hidden="true" onPointerDown={onClose} className="dd-slide" style={{ position: 'absolute', inset: 0, background: 'rgba(4,3,2,.62)', animationName: 'dd-fade' }} />
      <style>{`@keyframes dd-fade{from{opacity:0}to{opacity:1}}@keyframes dd-sheet{from{transform:translate(-50%,100%)}to{transform:translate(-50%,0)}}
.ms-sheet{position:absolute;left:50%;bottom:0;transform:translate(-50%,0);width:min(100%,32rem);max-height:80%;display:flex;flex-direction:column;border-radius:1.25rem 1.25rem 0 0;border-bottom:0;animation:dd-sheet .26s cubic-bezier(.16,1,.3,1) both}
html[data-rm="1"] .ms-sheet{animation:none}`}</style>
      <div className="dd-panel ms-sheet" role="dialog" aria-modal="true" aria-label="Missions" id="hub-missions"
        style={{ padding: '1rem 1rem max(1rem, env(safe-area-inset-bottom))' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '.625rem', marginBottom: '.75rem' }}>
          <Icon name="target" size={20} style={{ color: '#ff8a3c' }} />
          <h2 className="dd-display" style={{ margin: 0, fontSize: '1.625rem', flex: 1, lineHeight: 1 }}>Missions</h2>
          <Button small variant="ghost" sfx="back" navId="sheet-close" aria-label="Close missions" onClick={onClose}><Icon name="close" size={18} /></Button>
        </div>
        <div className="dd-scroll" style={{ minHeight: 0, flex: 1, paddingBottom: '.75rem' }}>
          <MissionsCompact missions={missions} />
        </div>
        <Button block navId="sheet-all" onClick={onAll}>All missions</Button>
      </div>
    </div>
  );
}
