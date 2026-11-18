import { Injectable, inject } from '@angular/core';

import type { Expense, ExpenseData, NewExpense } from '../models/expense';
import { MAX_AMOUNT_CENTS } from '../utils/money';

import { AuthService } from './auth.service';
import { SupabaseService } from './supabase.service';

interface ExpenseRow {
  id: string;
  group_id: string;
  title: string;
  amount_cents: number;
  paid_by: string;
  participant_ids: string[];
  created_by: string;
  created_at: string;
}

interface LedgerRow {
  members: {
    user_id: string;
    display_name: string;
  }[];
  expenses: ExpenseRow[];
}

@Injectable({
  providedIn: 'root',
})
export class ExpenseService {
  private readonly client = inject(SupabaseService).client;
  private readonly auth = inject(AuthService);

  async load(groupId: string): Promise<ExpenseData> {
    const userId = this.requireUser();

    const { data, error } = await this.client.rpc('get_group_ledger', { p_group_id: groupId });

    if (error) {
      throw new Error(error.message);
    }

    this.ensureSameUser(userId);

    if (!data) {
      throw new Error('Údaje skupiny sa nepodarilo načítať.');
    }

    const ledger = data as LedgerRow;

    return {
      members: ledger.members.map((member) => ({
        userId: member.user_id,
        displayName: member.display_name,
      })),
      expenses: ledger.expenses.map((row) => this.toExpense(row)),
    };
  }

  async add(input: NewExpense): Promise<Expense> {
    const userId = this.requireUser();
    const title = input.title.trim();

    if (!title || title.length > 100) {
      throw new Error('Názov výdavku musí mať 1 až 100 znakov.');
    }

    if (!Number.isSafeInteger(input.amountCents) || input.amountCents < 1 || input.amountCents > MAX_AMOUNT_CENTS) {
      throw new Error('Suma výdavku nie je platná.');
    }

    if (input.participantIds.length === 0 || new Set(input.participantIds).size !== input.participantIds.length) {
      throw new Error('Vyber účastníkov výdavku.');
    }

    const { data, error } = await this.client.rpc('add_expense', {
      p_expense_id: input.id,
      p_group_id: input.groupId,
      p_title: title,
      p_amount_cents: input.amountCents,
      p_paid_by: input.paidBy,
      p_participant_ids: input.participantIds,
    });

    if (error) {
      throw new Error(error.message);
    }

    this.ensureSameUser(userId);

    if (!data) {
      throw new Error('Server nevrátil uložený výdavok.');
    }

    return this.toExpense(data as ExpenseRow);
  }

  private requireUser(): string {
    const userId = this.auth.user()?.id;

    if (!userId) {
      throw new Error('Najprv sa prihlás.');
    }

    return userId;
  }

  private ensureSameUser(userId: string): void {
    if (this.auth.user()?.id !== userId) {
      throw new Error('Prihlásenie sa zmenilo. Znova načítaj skupinu.');
    }
  }

  private toExpense(row: ExpenseRow): Expense {
    return {
      id: row.id,
      groupId: row.group_id,
      title: row.title,
      amountCents: row.amount_cents,
      paidBy: row.paid_by,
      participantIds: row.participant_ids,
      createdBy: row.created_by,
      createdAt: row.created_at,
    };
  }
}
