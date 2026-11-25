export type SplitMode = 'equal' | 'custom';

export interface GroupMember {
  userId: string;
  displayName: string;
  isActive: boolean;
}

export interface Expense {
  id: string;
  groupId: string;
  title: string;
  description: string;
  amountCents: number;
  paidBy: string;
  participantIds: string[];
  createdBy: string;
  createdAt: string;
  version: number;
  splitMode: SplitMode;
  customShares: Record<string, number>;
  receiptPath: string | null;
}

export interface NewExpense {
  id: string;
  groupId: string;
  title: string;
  description: string;
  amountCents: number;
  participantIds: string[];
  expectedVersion: number | null;
  splitMode: SplitMode;
  customShares: Record<string, number>;
  receiptPath: string | null;
}

export interface ExpenseData {
  members: GroupMember[];
  expenses: Expense[];
}
