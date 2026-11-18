import { Injectable, computed, inject, signal } from '@angular/core';

import type { Group, GroupCurrency } from '../models/group';

import { AuthService } from './auth.service';
import { SupabaseService } from './supabase.service';

const GROUP_COLUMNS = 'id, name, currency, owner_id, invite_code, created_at';

interface GroupRow {
  id: string;
  name: string;
  currency: GroupCurrency;
  owner_id: string;
  invite_code: string;
  created_at: string;
}

interface GroupList {
  userId: string;
  items: Group[];
}

@Injectable({
  providedIn: 'root',
})
export class GroupService {
  private readonly client = inject(SupabaseService).client;
  private readonly auth = inject(AuthService);

  private readonly list = signal<GroupList | null>(null);
  private requestVersion = 0;

  readonly groups = computed(() => {
    const list = this.list();

    if (!list || list.userId !== this.auth.user()?.id) {
      return [];
    }

    return list.items;
  });

  async loadGroups(): Promise<void> {
    const userId = this.requireUser();
    const version = ++this.requestVersion;

    const { data, error } = await this.client
      .from('groups')
      .select(GROUP_COLUMNS)
      .order('created_at', { ascending: false });

    if (version !== this.requestVersion || this.auth.user()?.id !== userId) {
      return;
    }

    if (error) {
      throw new Error(error.message);
    }

    this.list.set({
      userId,
      items: (data ?? []).map((row) => this.toGroup(row)),
    });
  }

  async createGroup(name: string, currency: GroupCurrency): Promise<Group> {
    const userId = this.requireUser();
    const cleanName = name.trim();

    if (!cleanName || cleanName.length > 80) {
      throw new Error('Názov skupiny musí mať 1 až 80 znakov.');
    }

    if (currency !== 'EUR' && currency !== 'CZK') {
      throw new Error('Vyber platnú menu.');
    }

    const { data, error } = await this.client
      .from('groups')
      .insert({
        name: cleanName,
        currency,
      })
      .select(GROUP_COLUMNS)
      .single();

    if (error) {
      throw new Error(error.message);
    }

    return this.rememberGroup(data, userId);
  }

  async joinGroup(code: string): Promise<Group> {
    const userId = this.requireUser();
    const cleanCode = code.trim().toUpperCase();

    if (!/^[0-9A-F]{12}$/.test(cleanCode)) {
      throw new Error('Zadaj platný 12-miestny pozývací kód.');
    }

    const { data: groupId, error: joinError } = await this.client.rpc('join_group', {
      p_code: cleanCode,
    });

    if (joinError) {
      throw new Error(joinError.message);
    }

    this.ensureSameUser(userId);

    const { data, error } = await this.client.from('groups').select(GROUP_COLUMNS).eq('id', groupId).single();

    if (error) {
      throw new Error('Členstvo bolo uložené, ale skupinu sa nepodarilo načítať. ' + 'Klikni na Obnoviť.');
    }

    return this.rememberGroup(data, userId);
  }

  private rememberGroup(row: GroupRow, userId: string): Group {
    this.ensureSameUser(userId);

    const group = this.toGroup(row);
    const items = [group, ...this.groups().filter((item) => item.id !== group.id)];

    items.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));

    this.requestVersion++;
    this.list.set({ userId, items });

    return group;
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
      throw new Error('Prihlásenie sa zmenilo. Znova načítaj skupiny.');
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
    };
  }
}
