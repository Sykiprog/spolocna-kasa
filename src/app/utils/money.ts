import type { GroupCurrency } from '../models/group';

export const MAX_AMOUNT_CENTS = 100_000_000;

export function parseAmountToCents(value: string): number {
  const normalized = value.trim().replace(',', '.');

  if (!/^\d{1,7}(?:\.\d{1,2})?$/.test(normalized)) {
    throw new Error('Zadaj sumu napríklad 12,50. Použi najviac dve desatinné miesta.');
  }

  const [whole, fraction = ''] = normalized.split('.');

  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));

  if (!Number.isSafeInteger(cents) || cents < 1 || cents > MAX_AMOUNT_CENTS) {
    throw new Error('Suma musí byť väčšia ako nula a najviac 1 000 000.');
  }

  return cents;
}

export function formatMoney(cents: number, currency: GroupCurrency): string {
  return new Intl.NumberFormat('sk-SK', {
    style: 'currency',
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(cents / 100);
}
