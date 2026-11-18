import { Injectable, computed, inject, signal } from '@angular/core';
import type { Group, GroupCurrency } from '../models/group';
import { SupabaseService } from './supabase.service';
import { AuthService } from './auth.service';

interface GroupRow {
  id: string;
  name: string;
  currency: GroupCurrency;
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
      .select('id, name, currency, created_at')
      .order('created_at', { ascending: false });

    // Staršia odpoveď nesmie prepísať novšie údaje ani iný účet.
    if (
      version !== this.requestVersion ||
      this.auth.user()?.id !== userId
    ) {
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

  async createGroup(
    name: string,
    currency: GroupCurrency,
  ): Promise<Group> {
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
      .select('id, name, currency, created_at')
      .single();

    if (error) {
      throw new Error(error.message);
    }

    if (this.auth.user()?.id !== userId) {
      throw new Error('Prihlásenie sa zmenilo. Znova načítaj skupiny.');
    }

    const group = this.toGroup(data);

    this.requestVersion++;

    this.list.set({
      userId,
      items: [
        group,
        ...this.groups().filter((item) => item.id !== group.id),
      ],
    });

    return group;
  }

  private requireUser(): string {
    const userId = this.auth.user()?.id;

    if (!userId) {
      throw new Error('Najprv sa prihlás.');
    }

    return userId;
  }

  private toGroup(row: GroupRow): Group {
    return {
      id: row.id,
      name: row.name,
      currency: row.currency,
      createdAt: row.created_at,
    };
  }
}