import { Injectable, inject } from '@angular/core';

import { AuthService } from './auth.service';
import { SupabaseService } from './supabase.service';

export interface SettlementTransaction {
  id: string;
  title: string;
  description: string;
  created_at: string;
  amount_cents: number;
  expense_amount_cents: number;
  receipt_path: string | null;
  debtor_id: string;
  creditor_id: string;
  direction: 'receivable' | 'payable';
  payment_reported: boolean;
  paid: boolean;
  confirmed_at: string | null;
}

export interface SettlementMember {
  user_id: string;
  display_name: string;
  is_active: boolean;
  receivable_cents: number;
  payable_cents: number;
  transactions: SettlementTransaction[];
}

export interface GroupSettlements {
  revision: string;
  members: SettlementMember[];
}

@Injectable({ providedIn: 'root' })
export class SettlementService {
  private readonly client = inject(SupabaseService).client;
  private readonly auth = inject(AuthService);

  async load(groupId: string): Promise<GroupSettlements> {
    const userId = this.requireUser();

    const { data, error } = await this.client.rpc('get_group_expense_settlements', { p_group_id: groupId });

    if (error) throw new Error(error.message);

    this.ensureSameUser(userId);

    if (!data) {
      throw new Error('Vyrovnanie sa nepodarilo načítať.');
    }

    return data as GroupSettlements;
  }

  async markPaid(groupId: string, expenseId: string, revision: string): Promise<void> {
    const userId = this.requireUser();

    const { error } = await this.client.rpc('mark_expense_settlement_paid', {
      p_group_id: groupId,
      p_expense_id: expenseId,
      p_expected_revision: revision,
    });

    if (error) throw new Error(error.message);

    this.ensureSameUser(userId);
  }

  async confirm(groupId: string, expenseId: string, debtorId: string, revision: string): Promise<void> {
    const userId = this.requireUser();

    const { error } = await this.client.rpc('confirm_expense_settlement', {
      p_group_id: groupId,
      p_expense_id: expenseId,
      p_debtor_id: debtorId,
      p_expected_revision: revision,
    });

    if (error) throw new Error(error.message);

    this.ensureSameUser(userId);
  }

  private requireUser(): string {
    const userId = this.auth.user()?.id;

    if (!userId) throw new Error('Najprv sa prihlás.');

    return userId;
  }

  private ensureSameUser(userId: string): void {
    if (this.auth.user()?.id !== userId) {
      throw new Error('Prihlásenie sa zmenilo. Obnov vyrovnanie.');
    }
  }
}
