/**
 * Anonymous player identity for the leaderboards, persisted in localStorage.
 * The player id is a random UUID: a pseudonymous key, NOT authentication.
 * Never throws (storage may be unavailable).
 */
import { checkPlayerName, type NameCheck } from '@shared/playerName';

export const PLAYER_ID_KEY = 'digdown.net.playerId';
export const PLAYER_NAME_KEY = 'digdown.net.name';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function storage(): Storage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

function randomUuid(): string {
  const c = (globalThis as { crypto?: Crypto }).crypto;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  const b = new Uint8Array(16);
  if (c && typeof c.getRandomValues === 'function') c.getRandomValues(b);
  else for (let i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

let cachedId: string | null = null;

/** The player's id (created and stored on first use). */
export function getPlayerId(): string {
  if (cachedId) return cachedId;
  const s = storage();
  let id: string | null = null;
  try {
    id = s?.getItem(PLAYER_ID_KEY) ?? null;
  } catch {
    id = null;
  }
  if (!id || !UUID_RE.test(id)) {
    id = randomUuid();
    try {
      s?.setItem(PLAYER_ID_KEY, id);
    } catch {
      /* ignore */
    }
  }
  cachedId = id;
  return id;
}

/** The stored display name (sanitised), or null if the player has not set one. */
export function getPlayerName(): string | null {
  try {
    const raw = storage()?.getItem(PLAYER_NAME_KEY);
    if (!raw) return null;
    const c = checkPlayerName(raw);
    return c.ok ? c.name : null;
  } catch {
    return null;
  }
}

/** Validate + store a display name. Returns the check (the sanitised name on success). */
export function savePlayerName(raw: string): NameCheck {
  const c = checkPlayerName(raw);
  if (c.ok) {
    try {
      storage()?.setItem(PLAYER_NAME_KEY, c.name);
    } catch {
      /* ignore */
    }
  }
  return c;
}

/** Test helper. */
export function _resetIdentityCache() {
  cachedId = null;
}
