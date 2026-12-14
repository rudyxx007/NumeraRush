import type { GameMode, MatchOverMessage } from '@numera/shared';

/**
 * A share card is drawn once on a canvas at 1200×630, the size social networks
 * expect. It uses the same paper, ink and rule colours as the app, so a shared
 * image looks like the arena and not like a generic share widget.
 */
export interface ResultCardPlayer {
  name: string;
  score: number;
  roundsWon: number;
  avgSolveMs: number;
  eloDelta: number;
  isMe: boolean;
  isBot: boolean;
}

export interface ResultCardData {
  headline: string;
  outcome: 'win' | 'loss' | 'draw';
  roomCode: string;
  mode: GameMode;
  roundsLabel: string;
  dateLabel: string;
  players: ResultCardPlayer[];
}

const WIDTH = 1200;
const HEIGHT = 630;

const COLORS = {
  paper: '#e9ebe0',
  card: '#f8f8f1',
  ink: '#101208',
  inkSoft: '#464b3c',
  rule: '#bcc2ac',
  ultra: '#1a2fd0',
  forest: '#0b6a45',
  rust: '#b3301a',
  saffron: '#e9a30f',
} as const;

const DISPLAY_FONT = '"Fraunces", "Iowan Old Style", Georgia, serif';
const MONO_FONT = '"IBM Plex Mono", ui-monospace, Menlo, monospace';

export function buildResultCardData(params: {
  matchOver: MatchOverMessage;
  userId: string | null;
  roomCode: string;
  mode: GameMode;
  totalRounds: number;
  now?: Date;
}): ResultCardData {
  const { matchOver, userId, roomCode, mode, totalRounds } = params;
  const now = params.now ?? new Date();
  const winner = matchOver.standings.find((standing) => standing.userId === matchOver.winnerUserId);
  const outcome: ResultCardData['outcome'] =
    matchOver.winnerUserId === null ? 'draw' : matchOver.winnerUserId === userId ? 'win' : 'loss';

  const solo = mode === 'practice' || mode === 'daily';

  return {
    headline: solo
      ? outcome === 'win'
        ? 'Solved.'
        : 'The target held.'
      : outcome === 'draw'
        ? 'Dead heat.'
        : outcome === 'win'
          ? 'I own the table.'
          : `${winner?.playerName ?? 'The rival'} takes it.`,
    outcome,
    roomCode,
    mode,
    roundsLabel: `${totalRounds} ${totalRounds === 1 ? 'round' : 'rounds'}`,
    dateLabel: new Intl.DateTimeFormat('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    })
      .format(now)
      .toUpperCase(),
    players: matchOver.standings.map((standing) => ({
      name: standing.playerName,
      score: standing.score,
      roundsWon: standing.roundsWon,
      avgSolveMs: standing.avgSolveMs,
      eloDelta: standing.eloAfter - standing.eloBefore,
      isMe: standing.userId === userId,
      isBot: standing.isBot,
    })),
  };
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? '' : 's'}`;
}

function solveLabel(ms: number): string {
  return ms > 0 ? `${(ms / 1000).toFixed(1)}s avg` : 'no solve';
}

function wrapLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const words = text.split(' ');
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (ctx.measureText(candidate).width > maxWidth && line) {
      lines.push(line);
      line = word;
    } else {
      line = candidate;
    }
  }
  if (line) lines.push(line);
  return lines;
}

function drawGrid(ctx: CanvasRenderingContext2D): void {
  ctx.fillStyle = COLORS.paper;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);

  ctx.strokeStyle = 'rgba(16, 18, 8, 0.05)';
  ctx.lineWidth = 1;
  for (let x = 40; x < WIDTH; x += 40) {
    ctx.beginPath();
    ctx.moveTo(x + 0.5, 0);
    ctx.lineTo(x + 0.5, HEIGHT);
    ctx.stroke();
  }
  for (let y = 40; y < HEIGHT; y += 40) {
    ctx.beginPath();
    ctx.moveTo(0, y + 0.5);
    ctx.lineTo(WIDTH, y + 0.5);
    ctx.stroke();
  }

  ctx.strokeStyle = 'rgba(16, 18, 8, 0.09)';
  for (let x = 200; x < WIDTH; x += 200) {
    ctx.beginPath();
    ctx.moveTo(x + 0.5, 0);
    ctx.lineTo(x + 0.5, HEIGHT);
    ctx.stroke();
  }
  for (let y = 200; y < HEIGHT; y += 200) {
    ctx.beginPath();
    ctx.moveTo(0, y + 0.5);
    ctx.lineTo(WIDTH, y + 0.5);
    ctx.stroke();
  }
}

export function drawResultCard(ctx: CanvasRenderingContext2D, data: ResultCardData): void {
  drawGrid(ctx);

  const accent =
    data.outcome === 'win' ? COLORS.forest : data.outcome === 'loss' ? COLORS.rust : COLORS.saffron;
  ctx.fillStyle = accent;
  ctx.fillRect(0, 0, WIDTH, 10);

  const left = 72;
  const right = WIDTH - 72;

  // Eyebrow row.
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = COLORS.ink;
  ctx.font = `500 19px ${MONO_FONT}`;
  ctx.fillText('N U M E R A R U S H', left, 74);

  ctx.fillStyle = COLORS.inkSoft;
  ctx.font = `400 17px ${MONO_FONT}`;
  const stamp = `MATCH RESULT · ${data.dateLabel}`;
  ctx.fillText(stamp, right - ctx.measureText(stamp).width, 74);

  ctx.strokeStyle = COLORS.ink;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(left, 96);
  ctx.lineTo(right, 96);
  ctx.stroke();

  // Headline, two lines at most.
  ctx.fillStyle = COLORS.ink;
  ctx.font = `600 68px ${DISPLAY_FONT}`;
  const lines = wrapLines(ctx, data.headline, 620).slice(0, 2);
  lines.forEach((line, index) => {
    ctx.fillText(line, left, 196 + index * 74);
  });

  ctx.fillStyle = COLORS.inkSoft;
  ctx.font = `400 20px ${MONO_FONT}`;
  ctx.fillText(
    `room ${data.roomCode} · ${data.mode} · ${data.roundsLabel}`,
    left,
    196 + lines.length * 74 + 22,
  );

  // The player's own score is the hero stat of the card.
  const me = data.players.find((player) => player.isMe) ?? data.players[0];
  if (me) {
    ctx.fillStyle = COLORS.inkSoft;
    ctx.font = `400 17px ${MONO_FONT}`;
    ctx.fillText('your score', left, 396);
    ctx.fillStyle = COLORS.ink;
    ctx.font = `600 92px ${DISPLAY_FONT}`;
    ctx.fillText(String(me.score), left, 470);
  }

  // Score ledger on the right.
  const ledgerWidth = 380;
  const ledgerX = right - ledgerWidth;
  let rowY = 250;

  ctx.strokeStyle = COLORS.ink;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(ledgerX, rowY - 46);
  ctx.lineTo(right, rowY - 46);
  ctx.stroke();

  for (const player of data.players) {
    const name = `${player.name}${player.isMe ? '  /  you' : ''}`;
    ctx.fillStyle = COLORS.ink;
    ctx.font = `500 22px ${DISPLAY_FONT}`;
    ctx.fillText(name.length > 24 ? `${name.slice(0, 23)}…` : name, ledgerX, rowY);

    ctx.textAlign = 'right';
    ctx.font = `500 34px ${MONO_FONT}`;
    ctx.fillText(String(player.score), right, rowY + 2);
    ctx.textAlign = 'left';

    ctx.fillStyle = COLORS.inkSoft;
    ctx.font = `400 17px ${MONO_FONT}`;
    const delta = player.eloDelta;
    const rated = data.mode === 'pvp' || data.mode === 'bot' || delta !== 0;
    const parts = [plural(player.roundsWon, 'round'), solveLabel(player.avgSolveMs)];
    if (rated) parts.push(`elo ${delta > 0 ? `+${delta}` : delta}`);
    const deltaText = parts.join(' · ');
    ctx.fillText(deltaText, ledgerX, rowY + 26);

    if (delta !== 0) {
      ctx.fillStyle = delta > 0 ? COLORS.forest : COLORS.rust;
      ctx.fillText(
        delta > 0 ? '▲' : '▼',
        ledgerX + ctx.measureText(deltaText).width + 8,
        rowY + 26,
      );
    }

    rowY += 96;
    ctx.strokeStyle = COLORS.rule;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(ledgerX, rowY - 32);
    ctx.lineTo(right, rowY - 32);
    ctx.stroke();
  }

  // Footer strip.
  ctx.fillStyle = COLORS.ink;
  ctx.fillRect(0, HEIGHT - 64, WIDTH, 64);
  ctx.fillStyle = COLORS.card;
  ctx.font = `400 18px ${MONO_FONT}`;
  ctx.fillText('numera-rush.vercel.app', left, HEIGHT - 24);
  const claim = 'exact arithmetic · two players · one target';
  ctx.fillStyle = 'rgba(248, 248, 241, 0.7)';
  ctx.fillText(claim, right - ctx.measureText(claim).width, HEIGHT - 24);

  // Small accent square closes the mark.
  ctx.fillStyle = accent;
  ctx.fillRect(left, 130, 14, 14);
}

export async function createResultCardBlob(data: ResultCardData): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D is not available in this browser');

  // The display face is loaded asynchronously; drawing before it lands would
  // silently fall back to a different serif.
  try {
    await document.fonts?.ready;
  } catch {
    // A missing font is not a reason to fail the share.
  }

  drawResultCard(ctx, data);

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('The browser could not encode the result card'));
    }, 'image/png');
  });
}

/**
 * Uses the system share sheet when it can take a file, and falls back to a PNG
 * download. Returns what happened, so the button can say so.
 */
export async function shareResultCard(
  data: ResultCardData,
): Promise<'shared' | 'saved' | 'cancelled'> {
  const blob = await createResultCardBlob(data);
  const file = new File([blob], 'numerarush-result.png', { type: 'image/png' });

  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({
        files: [file],
        title: 'NumeraRush result',
        text: `${data.headline} ${data.roomCode}`,
      });
      return 'shared';
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return 'cancelled';
      // A blocked share sheet is not fatal: save the file instead.
    }
  }

  const url = URL.createObjectURL(blob);
  try {
    const link = document.createElement('a');
    link.href = url;
    link.download = 'numerarush-result.png';
    link.click();
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(url), 2000);
  }
  return 'saved';
}
