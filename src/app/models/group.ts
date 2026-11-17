export type GroupCurrency = 'EUR' | 'CZK';

export interface Group {
  id: string;
  name: string;
  currency: GroupCurrency;
  createdAt: string;
}