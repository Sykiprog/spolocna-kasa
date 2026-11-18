export type GroupCurrency = 'EUR' | 'CZK';

export interface Group {
  id: string;
  name: string;
  currency: GroupCurrency;
  ownerId: string;
  inviteCode: string;
  createdAt: string;
}
