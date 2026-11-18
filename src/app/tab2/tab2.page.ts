import { DatePipe } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  IonButton,
  IonButtons,
  IonContent,
  IonHeader,
  IonInput,
  IonSelect,
  IonSelectOption,
  IonSpinner,
  IonTitle,
  IonToast,
  IonToolbar,
} from '@ionic/angular';

import type { Expense, ExpenseData } from '../models/expense';
import { AuthService } from '../services/auth.service';
import { ExpenseService } from '../services/expense.service';
import { GroupService } from '../services/group.service';
import { formatMoney, parseAmountToCents } from '../utils/money';

interface GroupSelection {
  userId: string;
  groupId: string;
}

interface LoadedExpenses extends ExpenseData {
  userId: string;
  groupId: string;
}

@Component({
  selector: 'app-tab2',
  templateUrl: 'tab2.page.html',
  styleUrls: ['tab2.page.scss'],
  standalone: true,
  imports: [
    DatePipe,
    FormsModule,
    IonButton,
    IonButtons,
    IonContent,
    IonHeader,
    IonInput,
    IonSelect,
    IonSelectOption,
    IonSpinner,
    IonTitle,
    IonToast,
    IonToolbar,
  ],
})
export class Tab2Page {
  private readonly auth = inject(AuthService);
  private readonly groupService = inject(GroupService);
  private readonly expenseService = inject(ExpenseService);

  private readonly selection = signal<GroupSelection | null>(null);
  private readonly loaded = signal<LoadedExpenses | null>(null);

  private loadVersion = 0;
  private formScope = '';
  private draftId = crypto.randomUUID();

  readonly groups = this.groupService.groups;
  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly error = signal('');
  readonly toast = signal('');
  readonly money = formatMoney;

  readonly selectedGroup = computed(() => {
    const selection = this.selection();

    if (selection?.userId !== this.auth.user()?.id) {
      return null;
    }

    return this.groups().find((group) => group.id === selection?.groupId) ?? null;
  });

  private readonly currentData = computed(() => {
    const data = this.loaded();
    const group = this.selectedGroup();

    if (!data || !group || data.userId !== this.auth.user()?.id || data.groupId !== group.id) {
      return null;
    }

    return data;
  });

  readonly members = computed(() => this.currentData()?.members ?? []);

  readonly expenses = computed(() => this.currentData()?.expenses ?? []);

  readonly ready = computed(() => !this.loading() && this.currentData() !== null);

  readonly totalCents = computed(() => this.expenses().reduce((total, expense) => total + expense.amountCents, 0));

  title = '';
  amount = '';
  paidBy = '';
  participantIds: string[] = [];

  async ionViewWillEnter(): Promise<void> {
    await this.loadPage();
  }

  async loadPage(groupId?: string): Promise<void> {
    if (this.saving()) {
      return;
    }

    const version = ++this.loadVersion;
    const userId = this.auth.user()?.id;

    this.loading.set(true);
    this.error.set('');

    try {
      if (!userId) {
        throw new Error('Najprv sa prihlás.');
      }

      await this.groupService.loadGroups();

      if (!this.isCurrentLoad(version, userId)) {
        return;
      }

      const previous = this.selection();

      const wantedId = groupId ?? (previous?.userId === userId ? previous.groupId : '');

      const group = this.groups().find((item) => item.id === wantedId) ?? this.groups()[0];

      if (!group) {
        this.selection.set(null);
        this.loaded.set(null);
        this.formScope = '';
        return;
      }

      this.selection.set({
        userId,
        groupId: group.id,
      });

      const data = await this.expenseService.load(group.id);

      if (!this.isCurrentLoad(version, userId)) {
        return;
      }

      this.loaded.set({
        ...data,
        userId,
        groupId: group.id,
      });

      const scope = `${userId}:${group.id}`;

      const draftAlreadySaved = data.expenses.some((expense) => expense.id === this.draftId);

      if (scope !== this.formScope || draftAlreadySaved) {
        this.resetForm();
      } else {
        this.syncFormMembers();
      }
    } catch (error: unknown) {
      if (this.isCurrentLoad(version, userId)) {
        this.loaded.set(null);
        this.error.set(this.errorMessage(error));
      }
    } finally {
      if (version === this.loadVersion) {
        this.loading.set(false);
      }
    }
  }

  async saveExpense(): Promise<void> {
    const group = this.selectedGroup();

    if (!group || !this.ready() || this.loading() || this.saving()) {
      return;
    }

    this.saving.set(true);
    this.error.set('');

    try {
      const expense = await this.expenseService.add({
        id: this.draftId,
        groupId: group.id,
        title: this.title,
        amountCents: parseAmountToCents(this.amount),
        paidBy: this.paidBy,
        participantIds: [...this.participantIds],
      });

      const data = this.currentData();

      if (data && data.groupId === expense.groupId) {
        const expenses = [expense, ...data.expenses.filter((item) => item.id !== expense.id)];

        expenses.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt) || a.id.localeCompare(b.id));

        this.loaded.set({ ...data, expenses });
      }

      this.resetForm();
      this.toast.set('Výdavok bol uložený.');
    } catch (error: unknown) {
      this.error.set(this.errorMessage(error));
    } finally {
      this.saving.set(false);
    }
  }

  resetForm(): void {
    const group = this.selectedGroup();
    const userId = this.auth.user()?.id;

    this.formScope = group && userId ? `${userId}:${group.id}` : '';

    this.title = '';
    this.amount = '';
    this.paidBy = this.defaultPayer();
    this.selectAllMembers();
    this.draftId = crypto.randomUUID();
    this.error.set('');
  }

  selectAllMembers(): void {
    this.participantIds = this.members().map((member) => member.userId);
  }

  memberName(userId: string): string {
    const member = this.members().find((item) => item.userId === userId);

    if (!member) {
      return 'Neznámy člen';
    }

    const duplicateName = this.members().filter((item) => item.displayName === member.displayName).length > 1;

    const name = duplicateName ? `${member.displayName} (${userId.slice(0, 6)})` : member.displayName;

    return userId === this.auth.user()?.id ? `${name} (ty)` : name;
  }

  participantNames(expense: Expense): string {
    return expense.participantIds.map((userId) => this.memberName(userId)).join(', ');
  }

  private syncFormMembers(): void {
    const ids = new Set(this.members().map((member) => member.userId));

    if (!ids.has(this.paidBy)) {
      this.paidBy = this.defaultPayer();
    }

    this.participantIds = this.participantIds.filter((userId) => ids.has(userId));
  }

  private defaultPayer(): string {
    const userId = this.auth.user()?.id;

    return this.members().some((member) => member.userId === userId)
      ? (userId ?? '')
      : (this.members()[0]?.userId ?? '');
  }

  private isCurrentLoad(version: number, userId: string | undefined): boolean {
    return version === this.loadVersion && this.auth.user()?.id === userId;
  }

  private errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : 'Operácia sa nepodarila. Skús to znova.';
  }
}
