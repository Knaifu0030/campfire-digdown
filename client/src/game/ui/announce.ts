/** Screen-reader announcements through one polite aria-live region (purchases, missions, errors, results). */
let region: HTMLElement | null = null;

export function announce(message: string, assertive = false) {
  if (typeof document === 'undefined') return;
  if (!region || !document.body.contains(region)) {
    region = document.createElement('div');
    region.id = 'dd-announcer';
    region.setAttribute('role', 'status');
    region.style.cssText = 'position:fixed;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap';
    document.body.appendChild(region);
  }
  region.setAttribute('aria-live', assertive ? 'assertive' : 'polite');
  region.textContent = '';
  // Re-set on the next tick so repeated identical messages are announced again.
  setTimeout(() => { if (region) region.textContent = message; }, 30);
}
