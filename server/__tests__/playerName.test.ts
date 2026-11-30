/**
 * shared/playerName.ts (pure; the client's live name preview uses the same function).
 * Lives under server/__tests__ because vitest.config.ts only includes those test folders.
 */
import { describe, it, expect } from 'vitest';
import { checkPlayerName, isNameBlocked, NAME_BLOCKLIST, sanitizePlayerName } from '@shared/playerName';

describe('name blocklist', () => {
  it.each([
    // substring entries: anywhere, through leet and separators
    'fuck', 'xXfuckXx', 'F_u-C k', 'sh1t head', 'Shitty', 'Wh0re', 'H1tler99', 'MegaFaggot', 'n1gger',
    // token entries: as whole tokens (separators, digit/letter boundaries, leet)
    'rape', 'Rape', 'r4pe', 'rape99', '99rape', 'Rape Lord', 'i_rape_u', 'the-rapist', 'Nazi', 'Nazi_Bob', 'n4zi', 'nazis', 'cunt', 'C U N T'.replace(/ /g, ''), 'Big-Cunt',
  ])('blocks %s', (name) => {
    expect(isNameBlocked(name)).toBe(true);
    expect(checkPlayerName(name)).toEqual({ ok: false, reason: 'blocked' });
  });

  it.each([
    'Grape', 'Draper', 'Scraper', 'Grapes99', 'Therapist', 'Trapeze', 'Scunthorpe', 'Ashkenazi', 'Grape Ape', 'Skyscraper',
    'Dig Dug', 'Player_1', 'Mia-2', 'Ünïcode',
  ])('allows %s', (name) => {
    expect(isNameBlocked(name)).toBe(false);
    expect(checkPlayerName(name)).toMatchObject({ ok: true });
  });

  it('entries are structured with a mode', () => {
    for (const e of NAME_BLOCKLIST) {
      expect(['substring', 'token']).toContain(e.mode);
      expect(e.word).toBe(e.word.toLowerCase());
    }
    expect(NAME_BLOCKLIST.find((e) => e.word === 'rape')?.mode).toBe('token');
    expect(NAME_BLOCKLIST.find((e) => e.word === 'nigger')?.mode).toBe('substring');
  });

  it('sanitising is unchanged', () => {
    expect(sanitizePlayerName('  Dig   Dug!! ')).toBe('Dig Dug');
    expect(sanitizePlayerName('!!!')).toBeNull();
  });
});
