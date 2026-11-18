export interface GroupMember {
  userId: string;
  displayName: string;
}

export interface Expense {
  id: string;
  groupId: string;
  title: string;
  amountCents: number;
  paidBy: string;
  participantIds: string[];
  createdBy: string;
  createdAt: string;
}

export interface NewExpense {
  id: string;
  groupId: string;
  title: string;
  amountCents: number;
  paidBy: string;
  participantIds: string[];
}

export interface ExpenseData {
  members: GroupMember[];
  expenses: Expense[];
}
