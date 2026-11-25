import { Injectable, computed, inject, signal } from '@angular/core';

import type { Group, GroupActivity, GroupCurrency, GroupPerson } from '../models/group';

import { AuthService } from './auth.service';
import { SupabaseService } from './supabase.service';

interface GroupRow {
  id: string;
  name: string;
  currency: GroupCurrency;
  owner_id: string;
  invite_code: string;
  created_at: string;
  revision: string;
  members: GroupPerson[];
  activities: GroupActivity[];
}

@Injectable({ providedIn: 'root' })
export class GroupService {
  private readonly client = inject(SupabaseService).client;
  private readonly auth = inject(AuthService);

  private readonly list = signal<{
    userId: string;
    items: Group[];
  } | null>(null);

  private requestVersion = 0;

  readonly groups = computed(() => (this.list()?.userId === this.auth.user()?.id ? (this.list()?.items ?? []) : []));

  async loadGroups(): Promise<void> {
    const userId = this.requireUser();
    const version = ++this.requestVersion;

    const { data, error } = await this.client.rpc('get_my_groups');

    if (version !== this.requestVersion || this.auth.user()?.id !== userId) return;

    if (error) throw new Error(error.message);

    this.list.set({
      userId,
      items: ((data ?? []) as GroupRow[]).map((row) => this.toGroup(row)),
    });
  }

  async createGroup(name: string, currency: GroupCurrency): Promise<Group> {
    return this.mutate('create_group', {
      p_name: name.trim(),
      p_currency: currency,
    });
  }

  async joinGroup(code: string): Promise<Group> {
    const clean = code.trim().toUpperCase();

    if (!/^[0-9A-F]{12}$/.test(clean)) {
      throw new Error('Zadaj platný 12-miestny pozývací kód.');
    }

    return this.mutate('join_group_details', { p_code: clean });
  }

  async removeMember(groupId: string, userId: string): Promise<Group> {
    return this.mutate('remove_group_member', {
      p_group_id: groupId,
      p_user_id: userId,
    });
  }

  async confirmFormer(group: Group, debtorId: string, creditorId: string): Promise<Group> {
    return this.mutate('confirm_former_member_settlement', {
      p_group_id: group.id,
      p_debtor_id: debtorId,
      p_creditor_id: creditorId,
      p_expected_revision: group.revision,
    });
  }

  async leaveGroup(groupId: string): Promise<void> {
    const userId = this.requireUser();

    const { error } = await this.client.rpc('leave_group', {
      p_group_id: groupId,
    });

    if (error) throw new Error(error.message);

    this.ensureSameUser(userId);
    this.requestVersion++;

    this.list.set({
      userId,
      items: this.groups().filter((group) => group.id !== groupId),
    });
  }

  private async mutate(name: string, args: Record<string, unknown>): Promise<Group> {
    const userId = this.requireUser();

    const { data, error } = await this.client.rpc(name, args);

    if (error) throw new Error(error.message);

    this.ensureSameUser(userId);

    if (!data) {
      throw new Error('Skupinu sa nepodarilo načítať. Klikni na Obnoviť.');
    }

    const group = this.toGroup(data as GroupRow);
    const items = [group, ...this.groups().filter((item) => item.id !== group.id)];

    items.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));

    this.requestVersion++;
    this.list.set({ userId, items });

    return group;
  }

  private requireUser(): string {
    const id = this.auth.user()?.id;

    if (!id) throw new Error('Najprv sa prihlás.');

    return id;
  }

  private ensureSameUser(id: string): void {
    if (this.auth.user()?.id !== id) {
      throw new Error('Prihlásenie sa zmenilo. Obnov skupiny.');
    }
  }

  private toGroup(row: GroupRow): Group {
    return {
      id: row.id,
      name: row.name,
      currency: row.currency,
      ownerId: row.owner_id,
      inviteCode: row.invite_code,
      createdAt: row.created_at,
      revision: row.revision,
      members: row.members,
      activities: row.activities,
    };
  }
}
