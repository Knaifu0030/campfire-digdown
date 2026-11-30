/**
 * "Update ready - Reload" toast. Shown on the menu hub only (never mid-run): MenuScreen mounts it
 * with the apply callback from native/pwa onUpdateAvailable. Non-blocking, dismissible, focusable for
 * keyboard / gamepad (it is part of the hub's focus graph).
 */
import { useEffect, useState } from 'react';
import { applyUpdate, onUpdateAvailable } from '../native';
import { UI } from '../art/palette';
import Icon from './icons';
import { Button, IconButton } from './kit';

/** The pending "apply update" function once a new service worker is waiting, else null. */
export function useUpdateAvailable(): (() => void) | null {
  const [apply, setApply] = useState<(() => void) | null>(null);
  useEffect(() => {
    const off = onUpdateAvailable((fn) => setApply(() => fn));
    // Same signal as a window event (also what non-React code and the dev tools can dispatch).
    const on = () => setApply(() => applyUpdate);
    window.addEventListener('digdown:update-available', on);
    return () => { off(); window.removeEventListener('digdown:update-available', on); };
  }, []);
  return apply;
}

export default function UpdateToast({ apply }: { apply: () => void }) {
  const [dismissed, setDismissed] = useState(false);
  if (dismissed) return null;
  return (
    <div role="status" className="dd-in"
      style={{ position: 'absolute', left: 0, right: 0, margin: '0 auto', bottom: 'calc(max(8px, env(safe-area-inset-bottom)) + 14px + 44px + 10px)', zIndex: 6, width: 'min(92vw, 22rem)',
        display: 'flex', alignItems: 'center', gap: '.5rem', padding: '.375rem .375rem .375rem .875rem', borderRadius: '999px', background: 'rgba(14,9,5,.92)', border: `1px solid ${UI.cool}`, boxShadow: '0 6px 24px rgba(0,0,0,.55), 0 0 18px rgba(127,216,255,.25)' }}>
      <Icon name="sparkle" size={18} style={{ color: UI.cool }} />
      <span style={{ flex: 1, minWidth: 0, fontSize: '.9375rem', fontWeight: 600 }}>Update ready</span>
      <Button small navId="update" variant="gold" onClick={apply} style={{ minHeight: '2.75rem', padding: '.25rem 1rem' }}><Icon name="refresh" size={16} />Reload</Button>
      <IconButton small variant="ghost" icon="close" size={16} label="Dismiss update notice" navId="update-dismiss" sfx="back" onClick={() => setDismissed(true)} />
    </div>
  );
}
