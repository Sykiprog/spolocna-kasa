import { Injectable, inject } from '@angular/core';

import { SupabaseService } from './supabase.service';

export interface SettlementTransaction {
  id: string;
  title: string;
  created_at: string;
  amount_cents: number;
}

export interface SettlementBalance {
  user_id: string;
  display_name: string;
  balance_cents: number;
  payment_reported: boolean;
  transactions: SettlementTransaction[];
}

export interface GroupSettlements {
  revision: string;
  balances: SettlementBalance[];
}

@Injectable({ providedIn: 'root' })
export class SettlementService {
  private readonly client = inject(SupabaseService).client;

  async load(groupId: string): Promise<GroupSettlements> {
    const { data, error } = await this.client.rpc(
      'get_group_settlements_with_payment_reports',
      { p_group_id: groupId },
    );

    if (error) throw new Error(error.message);
    if (!data) throw new Error('Vyrovnanie sa nepodarilo načítať.');

    return data as GroupSettlements;
  }

  async markPaid(groupId: string, creditorId: string, revision: string): Promise<void> {
  const { error } = await this.client.rpc('mark_group_settlement_paid', {
    p_group_id: groupId,
    p_creditor_id: creditorId,
    p_expected_revision: revision,
  });

  if (error) throw new Error(error.message);
}

async confirm(groupId: string, debtorId: string, revision: string): Promise<void> {
  const { error } = await this.client.rpc('confirm_group_settlement', {
    p_group_id: groupId,
    p_debtor_id: debtorId,
    p_expected_revision: revision,
  });

  if (error) throw new Error(error.message);
}

}