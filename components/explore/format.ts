/**
 * Display helpers for the Discover experience. Kept together so the card, the hero and the
 * collection headers all format the same numbers the same way.
 */

/** 12600 -> "$12.6K", 1104 -> "$1.1K", 24 -> "$24". Mirrors how the reference compacts budgets. */
export function compactMoney(n: number): string {
  if (!Number.isFinite(n)) return "$0";
  const abs = Math.abs(n);
  if (abs >= 1_000_000) return `$${trim(n / 1_000_000)}M`;
  if (abs >= 1_000) return `$${trim(n / 1_000)}K`;
  return `$${Math.round(n)}`;
}

/** One decimal, but only when it adds information: 12.6 -> "12.6", 5.0 -> "5". */
function trim(n: number): string {
  const r = Math.round(n * 10) / 10;
  return Number.isInteger(r) ? String(r) : r.toFixed(1);
}

/** Per-1K rate, shown to the cent because creators compare campaigns on it: 1.5 -> "$1.50". */
export function rateLabel(rate: number): string {
  return `$${rate.toFixed(2)}`;
}

/** 1630 -> "1.6K" for creator head-counts. */
export function compactCount(n: number): string {
  if (n >= 1_000_000) return `${trim(n / 1_000_000)}M`;
  if (n >= 1_000) return `${trim(n / 1_000)}K`;
  return String(n);
}

/** "5d", "1w", "2mo" — the campaign-age chip. Anything under a day reads as "new". */
export function ageLabel(from: Date | string, now: Date = new Date()): string {
  const then = typeof from === "string" ? new Date(from) : from;
  const ms = now.getTime() - then.getTime();
  if (!Number.isFinite(ms) || ms < 0) return "new";
  const days = Math.floor(ms / 86_400_000);
  if (days < 1) return "new";
  if (days < 7) return `${days}d`;
  if (days < 30) return `${Math.floor(days / 7)}w`;
  if (days < 365) return `${Math.floor(days / 30)}mo`;
  return `${Math.floor(days / 365)}y`;
}
