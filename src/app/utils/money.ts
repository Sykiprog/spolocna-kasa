import type { GroupCurrency } from '../models/group';

export const MAX_AMOUNT_CENTS = 100_000_000;

export function parseAmountToCents(value: string, allowZero = false): number {
  const normalized = value.trim().replace(',', '.');

  if (!/^\d{1,7}(?:\.\d{1,2})?$/.test(normalized)) {
    throw new Error('Zadaj sumu napríklad 12,50, najviac s dvoma desatinnými miestami.');
  }

  const [whole, fraction = ''] = normalized.split('.');
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));

  if (!Number.isSafeInteger(cents) || cents < (allowZero ? 0 : 1) || cents > MAX_AMOUNT_CENTS) {
    throw new Error(allowZero ? 'Podiel musí byť od 0 do 1 000 000.' : 'Suma musí byť kladná, najviac 1 000 000.');
  }

  return cents;
}

export function equalShares(total: number, ids: string[]): Record<string, number> {
  const sorted = [...new Set(ids)].sort();

  if (!sorted.length) return {};

  return Object.fromEntries(
    sorted.map((id, i) => [id, Math.floor(total / sorted.length) + (i < total % sorted.length ? 1 : 0)]),
  );
}

export function formatMoney(cents: number, currency: GroupCurrency): string {
  return new Intl.NumberFormat('sk-SK', {
    style: 'currency',
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(cents / 100);
}

export function formatTableMoney(cents: number, currency: GroupCurrency): string {
  return formatMoney(cents, currency).replace(/\s+(?=\S+$)/u, ' ');
}
