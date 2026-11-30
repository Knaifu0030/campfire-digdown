/**
 * Leaderboards: ALL-TIME and DAILY tabs (daily has previous/next day stepping), top 50, own row highlighted
 * and pinned at the bottom when it is outside the loaded top. States: loading skeleton, empty, offline/error
 * with Retry, and "not available in this build" (Android app without an API base). Every row is a focus stop so
 * keyboard / gamepad users can scroll the list with the d-pad.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchLeaderboard, isNetEnabled, useNetStore, type Board, type LeaderboardEntry, type PlayerEntry } from '../net';
import { dailyDateKey } from '../meta';
import { UI } from '../art/palette';
import Icon from './icons';
import { Button, IconButton, Num, ScreenFrame, fmt } from './kit';
import { useFocusNav } from './useFocusNav';
import { announce } from './announce';
import NameDialog from './NameDialog';

const LIMIT = 50;
/** How far back the daily stepper goes (the server keeps older boards, but nobody browses them). */
const MAX_DAYS_BACK = 30;

type Load =
  | { kind: 'loading' }
  | { kind: 'ok'; entries: LeaderboardEntry[]; total: number; me: PlayerEntry | null }
  | { kind: 'error'; message: string; offline: boolean }
  | { kind: 'disabled' };

const CSS = `
.lb-bar{position:sticky;top:0;z-index:3;display:flex;flex-direction:column;gap:.5rem;padding:.25rem 0 .625rem;background:linear-gradient(180deg,rgba(12,9,6,.9) 80%,rgba(12,9,6,0))}
.lb-tabs{display:flex;gap:.5rem;align-items:center}
.lb-tabs .dd-seg{flex:1;display:flex}
.lb-tabs .dd-seg .dd-btn{flex:1;white-space:nowrap;padding-left:.5rem;padding-right:.5rem;gap:.375rem}
.lb-day{display:flex;align-items:center;gap:.5rem}
.lb-day-label{flex:1;min-width:0;text-align:center;line-height:1.15}
.lb-list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:.375rem}
.lb-head,.lb-row{display:grid;grid-template-columns:2.75rem minmax(0,1fr) auto;column-gap:.625rem;align-items:center}
.lb-head{padding:0 .875rem .25rem}
.lb-row{min-height:3.5rem;padding:.375rem .875rem;border-radius:.75rem;background:rgba(24,16,10,.78);border:1px solid rgba(255,214,150,.14);content-visibility:auto;contain-intrinsic-size:auto 3.5rem}
.lb-row--top1{border-color:rgba(255,210,62,.55);background:linear-gradient(90deg,rgba(255,210,62,.12),rgba(24,16,10,.78) 60%)}
.lb-row--me{background:linear-gradient(90deg,rgba(255,138,60,.26),rgba(60,30,12,.9));border:2px solid ${UI.ember};box-shadow:0 0 18px rgba(255,138,60,.25)}
.lb-rank{font-size:1.0625rem;text-align:center}
.lb-name{min-width:0;display:flex;flex-direction:column;gap:.0625rem}
.lb-name b{font-weight:700;font-size:1rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.lb-sub{font-size:.75rem;color:${UI.inkDim};font-weight:500}
.lb-score{font-size:1.1875rem;text-align:right}
.lb-col{display:none;text-align:right;color:${UI.inkDim};font-size:.9375rem}
.lb-head .lb-col{font-size:.6875rem}
.lb-you{display:inline-block;margin-left:.375rem;padding:0 .4rem;border-radius:.4rem;background:${UI.ember};color:#2a1405;font-size:.6875rem;font-weight:800;letter-spacing:.08em;vertical-align:.1em}
.lb-pin{position:sticky;bottom:-.5rem;z-index:2;padding-top:.5rem;margin-top:.375rem;background:linear-gradient(0deg,rgba(14,10,7,.97) 70%,rgba(14,10,7,0))}
@media (min-width:560px){
 .lb-head,.lb-row{grid-template-columns:3rem minmax(0,1fr) 7rem 5rem 5rem}
 .lb-sub{display:none}.lb-col{display:block}
}
@keyframes lb-shimmer{0%{background-position:-20rem 0}100%{background-position:20rem 0}}
.lb-skel{height:3.5rem;border-radius:.75rem;border:1px solid rgba(255,214,150,.08);background:linear-gradient(90deg,rgba(255,214,150,.04) 0,rgba(255,214,150,.13) 8rem,rgba(255,214,150,.04) 16rem) 0 0/40rem 100% rgba(24,16,10,.6);animation:lb-shimmer 1.3s linear infinite}
html[data-rm="1"] .lb-skel{animation:none}
.lb-state{display:flex;flex-direction:column;align-items:center;gap:.75rem;text-align:center;padding:2.5rem 1rem;color:${UI.inkDim}}
.lb-state h3{margin:0;color:${UI.ink};font-size:1.75rem;line-height:1.1}
.lb-state p{margin:0;max-width:22rem;font-size:.9375rem;line-height:1.45}
`;

function shiftDate(key: string, days: number): string {
  return dailyDateKey(new Date(new Date(`${key}T00:00:00Z`).getTime() + days * 86_400_000));
}

function dayLabel(date: string, today: string): string {
  if (date === today) return 'Today';
  if (date === shiftDate(today, -1)) return 'Yesterday';
  return new Date(`${date}T00:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
}

export interface LeaderboardScreenProps {
  onBack: () => void;
  initialBoard?: Board;
  /** Scroll to / focus the local player's row once loaded (opened from the game-over screen). */
  focusMe?: boolean;
}

export default function LeaderboardScreen({ onBack, initialBoard = 'all-time', focusMe = false }: LeaderboardScreenProps) {
  const root = useRef<HTMLDivElement>(null);
  const [board, setBoard] = useState<Board>(initialBoard);
  const today = dailyDateKey(new Date());
  const [date, setDate] = useState(today);
  const [nonce, setNonce] = useState(0);
  const [load, setLoad] = useState<Load>(() => (isNetEnabled() ? { kind: 'loading' } : { kind: 'disabled' }));
  const [nameOpen, setNameOpen] = useState(false);
  const playerName = useNetStore((s) => s.playerName);
  const focusMeRef = useRef(focusMe);
  const reqId = useRef(0);

  useFocusNav({ root, onBack, enabled: !nameOpen, defaultSelector: '[data-nav-id="tab-' + initialBoard + '"]' });

  useEffect(() => {
    if (!isNetEnabled()) { setLoad({ kind: 'disabled' }); return; }
    const id = ++reqId.current;
    setLoad({ kind: 'loading' });
    void fetchLeaderboard({ board, ...(board === 'daily' ? { date } : {}), limit: LIMIT, offset: 0 }).then((res) => {
      if (id !== reqId.current) return; // a newer request superseded this one
      if (res.ok) {
        setLoad({ kind: 'ok', entries: res.data.entries, total: res.data.total, me: res.data.me });
      } else if (res.error.code === 'disabled') {
        setLoad({ kind: 'disabled' });
      } else {
        const offline = res.error.code === 'network';
        setLoad({ kind: 'error', offline, message: offline ? "Can't reach the leaderboard right now." : 'The leaderboard had a problem. Please try again.' });
      }
    });
  }, [board, date, nonce]);

  // Opened from game over: bring the player's own row into view once.
  useEffect(() => {
    if (load.kind !== 'ok' || !focusMeRef.current) return;
    focusMeRef.current = false;
    const el = root.current?.querySelector<HTMLElement>('[data-lb-me]');
    if (el) { el.scrollIntoView({ block: 'center' }); el.focus({ preventScroll: true }); }
  }, [load]);

  useEffect(() => {
    if (load.kind === 'ok') announce(load.entries.length ? `${board === 'daily' ? 'Daily' : 'All-time'} leaderboard loaded, ${load.total} players.` : 'No runs on this board yet.');
    else if (load.kind === 'error') announce(load.message, true);
  }, [load]); // eslint-disable-line react-hooks/exhaustive-deps

  const retry = useCallback(() => setNonce((n) => n + 1), []);
  const canPrev = date > shiftDate(today, -MAX_DAYS_BACK);
  const canNext = date < today;
  const step = (d: number) => setDate((cur) => shiftDate(cur, d));
  const disabled = load.kind === 'disabled';

  return (
    <div ref={root} className="dd-root" style={{ pointerEvents: 'auto', zIndex: 5 }}>
      <style>{CSS}</style>
      <ScreenFrame title="Leaderboards" icon="trophy" onBack={onBack}>
        <div style={{ maxWidth: 680, margin: '0 auto' }}>
          {!disabled && (
            <div className="lb-bar">
              <div className="lb-tabs">
                <div className="dd-seg" role="tablist" aria-label="Leaderboard">
                  <Button small role="tab" aria-selected={board === 'all-time'} navId="tab-all-time" onClick={() => setBoard('all-time')}><Icon name="trophy" size={18} />All-time</Button>
                  <Button small role="tab" aria-selected={board === 'daily'} navId="tab-daily" onClick={() => setBoard('daily')}><Icon name="calendar" size={18} />Daily</Button>
                </div>
                <IconButton small variant="ghost" icon="refresh" label="Refresh leaderboard" navId="refresh" onClick={retry} />
              </div>
              {board === 'daily' && (
                <div className="lb-day">
                  <IconButton small variant="ghost" icon="back" label="Previous day" navId="day-prev" disabled={!canPrev} onClick={() => step(-1)} />
                  <div className="lb-day-label" aria-live="polite">
                    <div className="dd-display" style={{ fontSize: '1.375rem' }}>{dayLabel(date, today)}</div>
                    <Num className="dd-dim" style={{ fontSize: '.75rem', fontWeight: 500 }}>{date} UTC</Num>
                  </div>
                  <IconButton small variant="ghost" icon="back" label="Next day" navId="day-next" disabled={!canNext} onClick={() => step(1)} iconStyle={{ transform: 'scaleX(-1)' }} />
                </div>
              )}
              <div className="dd-dim" style={{ display: 'flex', alignItems: 'center', gap: '.5rem', fontSize: '.8125rem', minHeight: '2.75rem' }}>
                <span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>
                  {playerName ? <>Posting as <b style={{ color: UI.ink }}>{playerName}</b></> : 'Set a name to post your scores'}
                </span>
                <Button small variant="ghost" navId="name" onClick={() => setNameOpen(true)} style={{ minHeight: '2.75rem' }}>{playerName ? 'Change' : 'Set name'}</Button>
              </div>
            </div>
          )}

          {load.kind === 'loading' && (
            <ol className="lb-list" aria-busy="true" aria-label="Loading leaderboard">
              {Array.from({ length: 9 }, (_, i) => <li key={i} className="lb-skel" style={{ opacity: 1 - i * 0.08 }} />)}
            </ol>
          )}

          {load.kind === 'disabled' && (
            <div className="lb-state" role="status">
              <Icon name="trophy" size={44} style={{ color: UI.inkDim }} />
              <h3 className="dd-display">Online leaderboards aren't available in this build</h3>
              <p>Your runs, best scores and the daily challenge still work and are saved on this device.</p>
              <Button navId="close" sfx="back" onClick={onBack}>Back</Button>
            </div>
          )}

          {load.kind === 'error' && (
            <div className="lb-state" role="alert">
              <Icon name="warning" size={44} style={{ color: '#ff9a86' }} />
              <h3 className="dd-display">{load.offline ? "You're offline" : "Couldn't load the board"}</h3>
              <p>{load.message} Your runs are saved and will post when the connection is back.</p>
              <Button variant="primary" navId="retry" isDefault onClick={retry} style={{ fontSize: '1.375rem' }}><Icon name="refresh" size={20} />Retry</Button>
            </div>
          )}

          {load.kind === 'ok' && load.entries.length === 0 && (
            <div className="lb-state" role="status">
              <Icon name="trophy" size={44} style={{ color: UI.gold }} />
              <h3 className="dd-display">No runs yet — be the first</h3>
              <p>{board === 'daily' ? `Nobody has posted a score for ${date} yet.` : 'Finish a run to put your name on the board.'}</p>
            </div>
          )}

          {load.kind === 'ok' && load.entries.length > 0 && (
            <>
              <div className="lb-head dd-label" aria-hidden="true">
                <span style={{ textAlign: 'center' }}>#</span><span>Name</span><span style={{ textAlign: 'right' }}>Score</span>
                <span className="lb-col">Depth</span><span className="lb-col">Combo</span>
              </div>
              <ol className="lb-list" aria-label={`${board === 'daily' ? 'Daily' : 'All-time'} top ${load.entries.length}`}>
                {load.entries.map((e) => <Row key={e.rank} e={e} me={load.me?.inTop === true && load.me.rank === e.rank} />)}
              </ol>
              {load.me && !load.me.inTop && (
                <div className="lb-pin">
                  <ol className="lb-list" aria-label="Your rank"><Row e={load.me} me pinned /></ol>
                </div>
              )}
              <div className="dd-dim" style={{ textAlign: 'center', fontSize: '.75rem', padding: '.75rem 0 .25rem' }}>
                <Num>{fmt(load.total)}</Num> player{load.total === 1 ? '' : 's'} on this board
              </div>
            </>
          )}
        </div>
      </ScreenFrame>
      {nameOpen && (
        <NameDialog onClose={() => { setNameOpen(false); setTimeout(() => root.current?.querySelector<HTMLElement>('[data-nav-id="name"]')?.focus({ preventScroll: true }), 30); }} title="Your name" blurb="Shown next to your score on the leaderboards." />
      )}
    </div>
  );
}

function Row({ e, me, pinned }: { e: LeaderboardEntry; me?: boolean; pinned?: boolean }) {
  const cls = ['lb-row', 'dd-focus', e.rank === 1 && !pinned ? 'lb-row--top1' : '', me ? 'lb-row--me' : ''].filter(Boolean).join(' ');
  return (
    <li className={cls} tabIndex={0} data-nav="" data-lb-me={me ? '' : undefined}
      aria-label={`${me ? 'You, ' : ''}rank ${e.rank}, ${e.name}, score ${e.score}, depth ${e.depth} metres, best combo ${e.bestCombo}`}>
      <Num className="lb-rank" style={{ color: e.rank === 1 ? UI.gold : e.rank === 2 ? '#d8dde6' : e.rank === 3 ? '#e0a36a' : UI.inkDim, fontWeight: 800 }}>
        {e.rank}
      </Num>
      <div className="lb-name">
        <b>{e.name}{me && <span className="lb-you">YOU</span>}</b>
        <span className="lb-sub"><Num style={{ fontWeight: 600 }}>{fmt(e.depth)}m</Num> · combo <Num style={{ fontWeight: 600 }}>x{fmt(e.bestCombo)}</Num></span>
      </div>
      <Num className="lb-score" style={{ color: UI.ink }}>{fmt(e.score)}</Num>
      <Num className="lb-col">{fmt(e.depth)}m</Num>
      <Num className="lb-col">x{fmt(e.bestCombo)}</Num>
    </li>
  );
}
