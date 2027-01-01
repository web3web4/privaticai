import { z } from 'zod';
import data from '../data/catalog.json';

const catalogSchema = z.object({
  dirhamsPerDollar: z.object({ value: z.number().positive() }),
  hardware: z.array(
    z.object({
      id: z.string(),
      label: z.string(),
      memory: z.string(),
      search: z.string(),
      agentInstalls: z.boolean(),
    }),
  ),
  markets: z.array(
    z.object({
      id: z.string(),
      label: z.string(),
      condition: z.enum(['new', 'used']),
      currency: z.string(),
      url: z.string().includes('{query}'),
    }),
  ),
});

const catalog = catalogSchema.parse(data);

/** The classes of computer the agent may recommend. */
export const HARDWARE = catalog.hardware;
/** Add a market by adding an entry to `data/catalog.json`. */
export const MARKETS = catalog.markets;
export type Market = (typeof MARKETS)[number];

export const THIS_COMPUTER = 'this-computer';

/**
 * A fixed rule: one person, or a computer that moves between rooms, gets the
 * portable Mac, and a group the desktop Mac. A PC is listed for the consultant,
 * because the agent cannot install on it.
 */
export function recommend(purchase: string, portable: boolean): string {
  if (purchase === THIS_COMPUTER) return THIS_COMPUTER;
  return portable ? 'macbook-pro-max' : 'mac-studio-ultra';
}

export function recommendationLabel(id: string): string {
  if (id === THIS_COMPUTER) return 'Use this computer';
  const found = HARDWARE.find((option) => option.id === id);
  return found ? `${found.label} (${found.memory})` : 'none';
}

export const searchUrl = (market: Market, search: string): string =>
  market.url.replace('{query}', encodeURIComponent(search));

const BUDGET_LIMITS = new Map([
  ['under-1000', 1000],
  ['1000-3000', 3000],
]);

/** Only currencies with a fixed rate are compared with the dollar budget. */
function inDollars(amount: number, currency: string): number | null {
  if (currency === 'USD') return amount;
  return currency === 'AED' ? amount / catalog.dirhamsPerDollar.value : null;
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const upper = sorted[middle] ?? 0;
  return sorted.length % 2 ? upper : ((sorted[middle - 1] ?? 0) + upper) / 2;
}

/** The hardware price the customer reads, from the prices the consultant saw. */
export function priceText(found: {
  prices: readonly number[];
  option: string;
  market: Market;
  budget: string | undefined;
  date: string;
}): string {
  const { prices, market, date } = found;
  const middle = Math.round(median(prices));
  const name = HARDWARE.find((option) => option.id === found.option)?.label;
  const text = `${middle.toLocaleString('en-US')} ${market.currency}: the median of ${prices.length} ${market.condition} price${prices.length === 1 ? '' : 's'} for a ${name} on ${market.label}, ${date}.`;

  const limit = BUDGET_LIMITS.get(found.budget ?? '');
  const dollars = inDollars(middle, market.currency);
  if (limit === undefined) return text;
  if (dollars === null)
    return `${text} Compare it with your budget in dollars.`;
  return dollars > limit ? `${text} This is above your budget.` : text;
}
