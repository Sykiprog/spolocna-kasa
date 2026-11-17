import { Injectable, signal } from '@angular/core';
import type { Group, GroupCurrency } from '../models/group';

@Injectable({
  providedIn: 'root',
})
export class GroupService {
  private readonly storageKey = 'spolocna-kasa.groups.v1';

  private readonly groupsState = signal<Group[]>(this.loadGroups());

  readonly groups = this.groupsState.asReadonly();

  createGroup(name: string, currency: GroupCurrency): Group {
    const cleanName = name.trim();

    if (!cleanName || cleanName.length > 80) {
      throw new Error('Názov skupiny musí mať 1 až 80 znakov.');
    }

    if (currency !== 'EUR' && currency !== 'CZK') {
      throw new Error('Vyber platnú menu.');
    }

    const group: Group = {
      id: crypto.randomUUID(),
      name: cleanName,
      currency,
      createdAt: new Date().toISOString(),
    };

    const updatedGroups = [group, ...this.groupsState()];

    try {
      localStorage.setItem(this.storageKey, JSON.stringify(updatedGroups));
    } catch {
      throw new Error('Skupinu sa nepodarilo uložiť do zariadenia.');
    }

    this.groupsState.set(updatedGroups);

    return group;
  }

  private loadGroups(): Group[] {
    try {
      const stored = localStorage.getItem(this.storageKey);
      const parsed: unknown = stored ? JSON.parse(stored) : [];

      if (!Array.isArray(parsed)) {
        return [];
      }

      return parsed.filter((value: unknown): value is Group => {
        if (typeof value !== 'object' || value === null) {
          return false;
        }

        const group = value as Partial<Group>;

        return (
          typeof group.id === 'string' &&
          typeof group.name === 'string' &&
          (group.currency === 'EUR' || group.currency === 'CZK') &&
          typeof group.createdAt === 'string' &&
          !Number.isNaN(Date.parse(group.createdAt))
        );
      });
    } catch {
      return [];
    }
  }
}