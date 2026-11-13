// Spectating a big tournament: every table at once, each shrunk to a box of faces, stacks and actions.
// The tables play their rounds at the same time (each through its own MiniTable), at the spectating speed.
// Click a table to watch it in full; the final table always plays out in full.
import type { Character } from '../characters';
import type { BetAction } from '../engine/ai';
import type { Card } from '../engine/cards';
import { handName } from '../engine/hand';
import type { Emotion } from '../engine/types';
import { type MatchView, type PlayerBet, type Seat, type Table, headlessView, live, ordinal } from '../engine/match';
import type { Entry, Move, Tournament } from '../engine/tournament';
import { type Music, bgmPlaying, play, playBgm } from '../ui/assets';
import { paintFace } from '../ui/portrait';
import { el, layer, place, textField, wait } from '../ui/stage';
import { speedSlider } from './tableView';

const BET_LABEL: Record<BetAction, string> = { 0: 'Fold', 1: 'Call', 2: 'Raise', 3: 'Raise2' };
/** Hand names short enough for the status column (indexed like HAND_NAMES). */
const SHORT_HAND = ['No Pair', '1 Pair', '2 Pair', '3 Card', 'Straight', 'Flush', 'F.House', '4 Card', 'Error', 'St.Flush', '5 Card', 'Royal'];
const shortHand = (score: number): string => SHORT_HAND[Math.floor(score)] ?? handName(score);

/** How long each step shows, in ms at speed x1 (the spectating speed scales it). */
const PACE = { start: 450, deal: 300, swap: 300, betStart: 200, bet: 320, showdown: 250, reveal: 180, look: 450, win: 650, pay: 450, bust: 650, between: 900 };

/** Grid area between the header and the footer. */
const GRID = { x: 4, y: 18, w: 392, h: 246 };
const GAP = 4;
const HEAD_H = 12;
const ROW_H = 10;

interface Row {
  el: HTMLElement;
  face: HTMLElement;
  stack: HTMLElement;
  status: HTMLElement;
  character: Character;
}

/** One table, minified. A MatchView with no human seat, so it never has to ask for a decision. */
class MiniTable implements MatchView {
  readonly el: HTMLElement;
  private phase: HTMLElement;
  private pot: HTMLElement;
  private rows = new Map<number, Row>();

  constructor(parent: HTMLElement, readonly table: Table, x: number, y: number, w: number, h: number, arrivals: Map<Seat, number>, leader: Seat | undefined, onPick: () => void) {
    this.el = el('button', 'mt-table', parent);
    place(this.el, x, y, w, h);
    this.el.title = `Watch Table ${table.id}`;
    this.el.addEventListener('click', onPick);
    const head = el('div', 'mt-head', this.el);
    el('span', 'mt-id', head).textContent = `Table ${table.id}`;
    this.phase = el('span', 'mt-phase', head);
    this.pot = el('span', 'mt-pot', head);
    for (const s of live(table.seats)) {
      const c = s.character as Character | null;
      if (!c) continue; // a person's seat; the multi-table view only opens while spectating
      const row = el('div', `mt-row${s === leader ? ' leader' : ''}`, this.el);
      row.title = s === leader ? `${c.fullName} (chip leader)` : c.fullName;
      const face = el('div', 'mt-face', row);
      face.style.setProperty('--accent', c.look.color);
      el('span', 'mt-name', row).textContent = c.name;
      const stack = el('span', 'mt-stack', row);
      const status = el('span', 'mt-status', row);
      const r: Row = { el: row, face, stack, status, character: c };
      this.rows.set(s.index, r);
      this.paint(r, 'neutral');
      const from = arrivals.get(s);
      if (from) this.say(r, `from T${from}`, 'moved');
    }
    this.updateCoins(table.seats);
  }

  private paint(r: Row, emotion: Emotion): void {
    void paintFace(r.face, r.character.art[emotion], r.character.look.face, 13, 9, 1.15, 0.12);
  }

  private say(r: Row | undefined, text: string, cls = ''): void {
    if (!r) return;
    r.status.textContent = text;
    r.status.className = `mt-status${cls ? ` ${cls}` : ''}`;
  }

  /** Stacks, and the pot (gone once it's paid out). */
  private updateCoins(seats: Seat[], potPaid = false): void {
    let pot = 0;
    for (const s of seats) {
      pot += s.paid;
      const r = this.rows.get(s.index);
      if (r) r.stack.textContent = String(s.coins);
    }
    this.pot.textContent = pot && !potPaid ? `Pot ${pot}` : '';
  }

  /** Highlights whoever's deciding while the step shows. */
  private async turn(seat: Seat, ms: number): Promise<void> {
    const r = this.rows.get(seat.index);
    r?.el.classList.add('active');
    await wait(ms);
    r?.el.classList.remove('active');
  }

  async seated(): Promise<void> {}

  async roundStart(_round: number, seats: Seat[], ante: number): Promise<void> {
    this.phase.textContent = `Ante ${ante}`;
    for (const s of seats) {
      const r = this.rows.get(s.index);
      if (!r) continue;
      r.el.classList.remove('fold', 'win');
      this.paint(r, 'neutral');
      this.say(r, s.allIn ? 'All in' : '', s.allIn ? 'allin' : '');
    }
    this.updateCoins(seats);
    await wait(PACE.start);
  }

  async dealPlayer(): Promise<void> {}
  async sortPlayer(): Promise<void> {}

  async dealOpponents(): Promise<void> {
    this.phase.textContent = 'Swap';
    await wait(PACE.deal);
  }

  async opponentSwap(seat: Seat, swapped: number, tell: boolean): Promise<void> {
    const r = this.rows.get(seat.index);
    this.say(r, swapped ? `Swap ${swapped}` : 'Pat');
    if (r && tell) this.paint(r, 'tell');
    await this.turn(seat, PACE.swap);
  }

  async askHolds(_hand: Card[], hint: boolean[]): Promise<boolean[]> {
    return hint;
  }

  async playerSwap(): Promise<void> {}

  async betRoundStart(seats: Seat[]): Promise<void> {
    this.phase.textContent = 'Bet';
    for (const s of seats) {
      const r = this.rows.get(s.index);
      if (!r || s.busted) continue;
      this.paint(r, 'neutral');
      if (!s.allIn) this.say(r, '');
    }
    await wait(PACE.betStart);
  }

  async opponentBet(seat: Seat, action: BetAction): Promise<void> {
    const r = this.rows.get(seat.index);
    if (action === 0) {
      r?.el.classList.add('fold');
      if (r) this.paint(r, 'lose');
      this.say(r, 'Fold');
    } else {
      this.say(r, seat.allIn ? 'All in' : BET_LABEL[action], seat.allIn ? 'allin' : action >= 2 ? 'raise' : '');
    }
    this.updateCoins(this.table.seats);
    await this.turn(seat, PACE.bet);
  }

  async askBet(options: PlayerBet[]): Promise<PlayerBet> {
    return options.includes('call') ? 'call' : options[0];
  }

  async playerBet(): Promise<void> {}

  async betRoundEnd(seats: Seat[]): Promise<void> {
    this.updateCoins(seats);
  }

  async showdownStart(): Promise<void> {
    this.phase.textContent = 'Showdown';
    await wait(PACE.showdown);
  }

  async reveal(seat: Seat): Promise<void> {
    if (seat.dropped) return;
    this.say(this.rows.get(seat.index), shortHand(seat.score), 'hand');
    await this.turn(seat, PACE.reveal);
  }

  async awaitMatch(): Promise<void> {
    await wait(PACE.look);
  }

  async roundWinner(winners: Seat[], seats: Seat[], allFolded: boolean): Promise<void> {
    this.phase.textContent = allFolded ? 'All folded' : winners.length > 1 ? 'Split pot' : handName(winners[0].score);
    for (const s of seats) {
      const r = this.rows.get(s.index);
      if (!r || s.busted) continue;
      if (winners.includes(s)) {
        r.el.classList.add('win');
        this.paint(r, 'win');
      } else if (!s.dropped) {
        this.paint(r, 'lose');
      }
    }
    await wait(PACE.win);
  }

  async payout(_winners: Seat[], won: number[], seats: Seat[]): Promise<void> {
    for (const s of seats) if (won[s.index]) this.say(this.rows.get(s.index), `+${won[s.index]}`, 'won');
    this.updateCoins(seats, true);
    await wait(PACE.pay);
  }

  async busted(seats: Seat[], out: Seat[]): Promise<void> {
    for (const s of out) {
      const r = this.rows.get(s.index);
      if (!r) continue;
      r.el.classList.remove('win', 'fold');
      r.el.classList.add('out');
      this.paint(r, 'lose');
      this.say(r, 'OUT', 'out');
    }
    this.updateCoins(seats, true);
    await wait(PACE.bust);
  }

  /** Finishing places, once the whole round is in. */
  placed(seat: Seat, place: number, prize: number): void {
    this.say(this.rows.get(seat.index), prize ? `${ordinal(place)} +${prize}` : ordinal(place), 'out');
  }

  async gameSet(): Promise<void> {}
}

export interface MultiOptions {
  /** A table was clicked: watch it in full after this round. */
  onPick: (table: Table) => void;
  onSkip: () => void;
  speed: { value: number; onChange: (v: number) => void };
}

export class MultiView {
  private root: HTMLElement;
  private head: HTMLElement;
  private grid: HTMLElement;
  private inner: HTMLElement;
  private caption: HTMLElement;
  private news = '';
  private going = '';
  private minis = new Map<Table, MiniTable>();

  constructor(stage: HTMLElement, private t: Tournament, private opts: MultiOptions) {
    this.root = layer(stage, 'multi-table');
    this.head = textField(this.root, 'mt-header', 6, 3, 388, 13);
    this.grid = el('div', 'mt-grid', this.root);
    place(this.grid, GRID.x, GRID.y, GRID.w, GRID.h);
    this.inner = el('div', 'mt-inner', this.grid);
    const bar = el('div', 'mt-footer', this.root);
    place(bar, 0, 266, 400, 34);
    this.caption = textField(bar, 'mt-caption', 6, 3, 160, 28);
    speedSlider(bar, 170, 1, opts.speed);
    const skip = el('button', 'menu-button small', bar);
    place(skip, 280, 6, 112, 22);
    skip.textContent = 'Stop Spectating';
    skip.addEventListener('click', () => {
      play('card');
      skip.disabled = true;
      opts.onSkip();
    });
    if (!bgmPlaying()) playBgm(`bgm${Math.floor(Math.random() * 3) + 1}` as Music);
    this.showCaption();
  }

  destroy(): void {
    this.root.remove();
  }

  private showCaption(): void {
    this.caption.textContent = `${this.going || 'All tables: click one to watch it.'}\n${this.news || 'Press Tab for the standings.'}`;
  }

  /** The view a table plays through this round. */
  viewOf = (table: Table): MatchView => this.minis.get(table) ?? headlessView;

  /** Lays out the tables for the next round; `moves` mark who just arrived from another table. */
  layout(moves: Move[] = []): void {
    const t = this.t;
    this.minis.clear();
    this.inner.replaceChildren();
    this.going = '';
    const tables = t.tables.filter((x) => live(x.seats).length >= 2).sort((a, b) => a.id - b.id);
    const n = tables.length;
    const left = t.alive.length;
    this.head.textContent = `Round ${t.round + 1}   Ante ${t.ante} (up in ${t.roundsToAnteUp})   ${left} of ${t.entries.length} left   ${n} tables   ${t.prizes.length} paid`;

    const cols = n <= 2 ? n : n <= 4 ? 2 : n <= 6 ? 3 : 4;
    const w = Math.min(190, Math.floor((GRID.w - (cols - 1) * GAP) / cols));
    const h = HEAD_H + t.config.tableSize * ROW_H + 4;
    const rows = Math.ceil(n / cols);
    const totalW = cols * w + (cols - 1) * GAP;
    const totalH = rows * h + (rows - 1) * GAP;
    const x0 = Math.floor((GRID.w - totalW) / 2);
    const y0 = Math.max(0, Math.floor((GRID.h - totalH) / 2));
    this.inner.style.height = `${y0 + totalH}px`;

    const arrivals = new Map(moves.map((m) => [m.entry.seat, m.from.id]));
    const leader = t.standings()[0]?.seat;
    tables.forEach((table, i) => {
      const x = x0 + (i % cols) * (w + GAP);
      const y = y0 + Math.floor(i / cols) * (h + GAP);
      const mini = new MiniTable(this.inner, table, x, y, w, h, arrivals, leader, () => this.pick(table));
      this.minis.set(table, mini);
    });
    this.showCaption();
  }

  private pick(table: Table): void {
    play('card');
    for (const [x, mini] of this.minis) mini.el.classList.toggle('picked', x === table);
    this.going = `Going to Table ${table.id}...`;
    this.showCaption();
    this.opts.onPick(table);
  }

  /** After a round: everyone who went out gets their place, and a line under the grid. */
  async afterRound(out: Entry[]): Promise<void> {
    if (!out.length) return;
    play('drop');
    const sorted = [...out].sort((a, b) => b.place - a.place);
    for (const e of sorted) {
      for (const mini of this.minis.values()) if (mini.table.seats.includes(e.seat)) mini.placed(e.seat, e.place, e.prize);
    }
    this.news = `Out: ${sorted.map((e) => `${e.character?.name ?? 'You'} ${ordinal(e.place)}`).join(', ')}`;
    this.showCaption();
    await wait(PACE.between);
  }
}
