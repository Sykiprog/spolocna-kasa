export type GroupCurrency = 'EUR' | 'CZK';

export interface MemberBalance {
  otherId: string;
  otherName: string;
  cents: number;
}

export interface GroupPerson {
  userId: string;
  displayName: string;
  isActive: boolean;
  removed: boolean;
  leftAt: string | null;
  owedCents: number;
  receivableCents: number;
  balances: MemberBalance[];
}

export interface GroupActivity {
  id: string;
  actorName: string;
  message: string;
  createdAt: string;
}

export interface Group {
  id: string;
  name: string;
  currency: GroupCurrency;
  ownerId: string;
  inviteCode: string;
  createdAt: string;
  revision: string;
  members: GroupPerson[];
  activities: GroupActivity[];
}
