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

    const settlement = data as GroupSettlements;

    return {
      revision: settlement.revision,
      members: settlement.members.map((member) => {
        let receivable_cents = 0;
        let payable_cents = 0;

        const transactions = member.transactions.map((tx) => {
          const paid = tx.paid === true || tx.confirmed_at != null;

          if (!paid && tx.direction === 'receivable') {
            receivable_cents += tx.amount_cents;
          }

          if (!paid && tx.direction === 'payable') {
            payable_cents += tx.amount_cents;
          }

          return { ...tx, paid };
        });

        return { ...member, transactions, receivable_cents, payable_cents };
      }),
    };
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

  async bulkUpdate(
  groupId: string,
  memberId: string,
  action: 'report' | 'confirm',
  revision: string,
  ): Promise<number> {
    const userId = this.requireUser();

    const { data, error } = await this.client.rpc('bulk_expense_settlements', {
      p_group_id: groupId,
      p_member_id: memberId,
      p_action: action,
      p_expected_revision: revision,
    });

    if (error) throw new Error(error.message);
    this.ensureSameUser(userId);

    if (typeof data !== 'number') {
      throw new Error('Počet spracovaných položiek sa nepodarilo načítať.');
    }

    return data;
  }

  private ensureSameUser(userId: string): void {
    if (this.auth.user()?.id !== userId) {
      throw new Error('Prihlásenie sa zmenilo. Obnov vyrovnanie.');
    }
  }
}
