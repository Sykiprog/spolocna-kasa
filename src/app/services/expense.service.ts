import { Injectable, inject } from '@angular/core';

import type { Expense, ExpenseData, NewExpense, SplitMode } from '../models/expense';
import { MAX_AMOUNT_CENTS } from '../utils/money';

import { AuthService } from './auth.service';
import { ReceiptService } from './receipt.service';
import { SupabaseService } from './supabase.service';

interface ExpenseRow {
  id: string;
  group_id: string;
  title: string;
  description: string;
  amount_cents: number;
  paid_by: string;
  participant_ids: string[];
  created_by: string;
  created_at: string;
  version: number;
  split_mode: SplitMode;
  custom_shares: Record<string, number>;
  receipt_path: string | null;
}

interface LedgerRow {
  members: {
    user_id: string;
    display_name: string;
    is_active: boolean;
  }[];
  expenses: ExpenseRow[];
}

@Injectable({ providedIn: 'root' })
export class ExpenseService {
  private readonly client = inject(SupabaseService).client;
  private readonly auth = inject(AuthService);
  private readonly receipts = inject(ReceiptService);

  async load(groupId: string): Promise<ExpenseData> {
    const userId = this.requireUser();

    const { data, error } = await this.client.rpc('get_group_ledger', {
      p_group_id: groupId,
    });

    if (error) throw new Error(error.message);

    this.ensureSameUser(userId);

    if (!data) throw new Error('Údaje skupiny sa nepodarilo načítať.');

    const ledger = data as LedgerRow;

    return {
      members: ledger.members.map((member) => ({
        userId: member.user_id,
        displayName: member.display_name,
        isActive: member.is_active,
      })),
      expenses: ledger.expenses.map((row) => this.toExpense(row)),
    };
  }

  async save(input: NewExpense): Promise<Expense> {
    const userId = this.requireUser();

    if (!input.title.trim() || input.title.trim().length > 100 || input.description.trim().length > 2000) {
      throw new Error('Vyplň názov do 100 a popis do 2000 znakov.');
    }

    if (!Number.isSafeInteger(input.amountCents) || input.amountCents < 1 || input.amountCents > MAX_AMOUNT_CENTS) {
      throw new Error('Suma výdavku nie je platná.');
    }

    const ids = input.participantIds;

    if (!ids.length || ids.length > 50 || new Set(ids).size !== ids.length) {
      throw new Error('Vyber účastníkov výdavku.');
    }

    if (
      input.splitMode === 'custom' &&
      (Object.keys(input.customShares).length !== ids.length ||
        ids.some((id) => !Number.isSafeInteger(input.customShares[id]) || input.customShares[id] < 0) ||
        ids.reduce((sum, id) => sum + input.customShares[id], 0) !== input.amountCents)
    ) {
      throw new Error('Súčet podielov musí byť presne suma výdavku.');
    }

    const { data, error } = await this.client.rpc('save_expense_details', {
      p_actor_id: userId,
      p_expense_id: input.id,
      p_group_id: input.groupId,
      p_title: input.title.trim(),
      p_description: input.description.trim(),
      p_amount_cents: input.amountCents,
      p_participant_ids: ids,
      p_split_mode: input.splitMode,
      p_shares: input.splitMode === 'custom' ? input.customShares : {},
      p_receipt_path: input.receiptPath,
      p_expected_version: input.expectedVersion,
    });

    if (error) throw new Error(error.message);

    this.ensureSameUser(userId);

    if (!data) throw new Error('Server nevrátil uložený výdavok.');

    return this.toExpense(data as ExpenseRow);
  }

  async remove(expense: Expense): Promise<void> {
    const userId = this.requireUser();

    if (expense.createdBy !== userId) {
      throw new Error('Výdavok môže vymazať iba jeho autor.');
    }

    const { error } = await this.client.rpc('delete_expense', {
      p_expense_id: expense.id,
      p_expected_version: expense.version,
    });

    if (error) throw new Error(error.message);

    this.ensureSameUser(userId);

    void this.receipts.cleanup(expense.receiptPath);
  }

  private requireUser(): string {
    const userId = this.auth.user()?.id;

    if (!userId) throw new Error('Najprv sa prihlás.');

    return userId;
  }

  private ensureSameUser(userId: string): void {
    if (this.auth.user()?.id !== userId) {
      throw new Error('Prihlásenie sa zmenilo. Obnov skupinu.');
    }
  }

  private toExpense(row: ExpenseRow): Expense {
    return {
      id: row.id,
      groupId: row.group_id,
      title: row.title,
      description: row.description,
      amountCents: row.amount_cents,
      paidBy: row.paid_by,
      participantIds: row.participant_ids,
      createdBy: row.created_by,
      createdAt: row.created_at,
      version: row.version,
      splitMode: row.split_mode,
      customShares: row.custom_shares,
      receiptPath: row.receipt_path,
    };
  }
}
