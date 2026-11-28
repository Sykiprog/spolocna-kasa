import { DatePipe } from '@angular/common';
import { Component, computed, inject, signal, viewChild } from '@angular/core';
import type { OnDestroy } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import {
  AlertController,
  IonButton,
  IonButtons,
  IonContent,
  IonHeader,
  IonIcon,
  IonInput,
  IonModal,
  IonSelect,
  IonSelectOption,
  IonSpinner,
  IonTextarea,
  IonTitle,
  IonToast,
  IonToolbar,
} from '@ionic/angular';

import type { Expense, ExpenseData, SplitMode } from '../models/expense';
import { AuthService } from '../services/auth.service';
import { ExpenseService } from '../services/expense.service';
import { GroupService } from '../services/group.service';
import { ReceiptService } from '../services/receipt.service';
import { equalShares, formatMoney, parseAmountToCents } from '../utils/money';

interface LoadedExpenses extends ExpenseData {
  userId: string;
  groupId: string;
}

@Component({
  selector: 'app-tab2',
  templateUrl: './tab2.page.html',
  styleUrls: ['./tab2.page.scss'],
  standalone: true,
  imports: [
    DatePipe,
    FormsModule,
    IonButton,
    IonButtons,
    IonContent,
    IonHeader,
    IonIcon,
    IonInput,
    IonModal,
    IonSelect,
    IonSelectOption,
    IonSpinner,
    IonTextarea,
    IonTitle,
    IonToast,
    IonToolbar,
  ],
})
export class Tab2Page implements OnDestroy {
  private readonly auth = inject(AuthService);
  private readonly groupService = inject(GroupService);
  private readonly expenseService = inject(ExpenseService);
  private readonly receipts = inject(ReceiptService);
  private readonly alerts = inject(AlertController);
  private readonly content = viewChild(IonContent);
  private readonly router = inject(Router);

  private readonly selection = signal<{
    userId: string;
    groupId: string;
  } | null>(null);

  private readonly loaded = signal<LoadedExpenses | null>(null);

  private loadVersion = 0;
  private formScope = '';
  private draftId = crypto.randomUUID();
  private receiptFile: File | null = null;
  private uploadedPath: string | null = null;
  private viewerVersion = 0;

  private readonly viewer = signal<{
    userId: string;
    url: string;
  } | null>(null);

  readonly editing = signal<Expense | null>(null);
  readonly filter = signal<'all' | 'mine'>('all');
  readonly groups = this.groupService.groups;
  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly receiptBusy = signal(false);
  readonly preview = signal('');
  readonly photoRemoved = signal(false);
  readonly error = signal('');
  readonly toast = signal('');
  readonly money = formatMoney;
  

  readonly receiptUrl = computed(() =>
    this.viewer()?.userId === this.auth.user()?.id ? (this.viewer()?.url ?? '') : '',
  );

  readonly selectedGroup = computed(() => {
    const selection = this.selection();

    return selection?.userId === this.auth.user()?.id
      ? (this.groups().find((group) => group.id === selection?.groupId) ?? null)
      : null;
  });

  private readonly currentData = computed(() => {
    const data = this.loaded();

    return data && data.userId === this.auth.user()?.id && data.groupId === this.selectedGroup()?.id ? data : null;
  });

  readonly members = computed(() => this.currentData()?.members ?? []);
  readonly activeMembers = computed(() => this.members().filter((member) => member.isActive));
  readonly expenses = computed(() => this.currentData()?.expenses ?? []);
  readonly expenseDetailId = signal<string | null>(null);
  readonly formOpen = signal(false);

  readonly expenseDetail = computed(() =>
    this.expenses().find((expense) => expense.id === this.expenseDetailId()),
  );

  readonly ready = computed(() => !this.loading() && this.currentData() !== null);

  readonly totalCents = computed(() => this.expenses().reduce((sum, expense) => sum + expense.amountCents, 0));

  readonly mine = computed(() => this.expenses().filter((expense) => expense.paidBy === this.auth.user()?.id));

  readonly myTotalCents = computed(() => this.mine().reduce((sum, expense) => sum + expense.amountCents, 0));

  readonly visibleExpenses = computed(() => (this.filter() === 'mine' ? this.mine() : this.expenses()));

  readonly editingLocked = computed(() => {
    const expense = this.editing();
    return expense ? this.hasFormerMembers(expense) : false;
  });

  readonly formMembers = computed(() => (this.editingLocked() ? this.members() : this.activeMembers()));

  title = '';
  description = '';
  amount = '';
  participantIds: string[] = [];
  splitMode: SplitMode = 'equal';
  shareAmounts: Record<string, string> = {};

  async openAccount(): Promise<void> {
  await this.router.navigateByUrl('/auth');
  }

  async ionViewWillEnter(): Promise<void> {
    await this.loadPage();
  }

  ionViewWillLeave(): void {
    this.closeReceipt();
  }

  ngOnDestroy(): void {
    this.clearPhotoDraft();
    this.closeReceipt();
  }

  async loadPage(groupId?: string): Promise<void> {
    if (this.saving()) return;

    const version = ++this.loadVersion;
    const userId = this.auth.user()?.id;

    this.closeReceipt();
    this.loading.set(true);
    this.error.set('');

    try {
      if (!userId) throw new Error('Najprv sa prihlás.');

      await this.groupService.loadGroups();

      if (!this.isCurrentLoad(version, userId)) return;

      const previous = this.selection();
      const wanted = groupId ?? (previous?.userId === userId ? previous.groupId : '');

      const group = this.groups().find((item) => item.id === wanted) ?? this.groups()[0];

      if (!group) {
        this.selection.set(null);
        this.loaded.set(null);
        this.resetForm();
        return;
      }

      this.selection.set({ userId, groupId: group.id });

      const data = await this.expenseService.load(group.id);

      if (!this.isCurrentLoad(version, userId)) return;

      this.loaded.set({ ...data, userId, groupId: group.id });

      const edited = this.editing();

      if (this.formScope !== `${userId}:${group.id}` || data.expenses.some((expense) => expense.id === this.draftId)) {
        this.resetForm();
      } else if (
        edited &&
        !data.expenses.some((expense) => expense.id === edited.id && expense.version === edited.version)
      ) {
        this.resetForm();
        this.toast.set('Výdavok sa zmenil. Otvor úpravu znova.');
      } else if (!edited) {
        this.participantIds = this.participantIds.filter((id) =>
          this.activeMembers().some((member) => member.userId === id),
        );
      }
    } catch (error: unknown) {
      if (this.isCurrentLoad(version, userId)) {
        this.loaded.set(null);
        this.error.set(this.message(error));
      }
    } finally {
      if (version === this.loadVersion) this.loading.set(false);
    }
  }

  splitPreview(): {
    valid: boolean;
    shares: Record<string, number>;
    note: string;
  } {
    try {
      const total = parseAmountToCents(this.amount);

      if (!this.participantIds.length) {
        throw new Error('Vyber aspoň jedného účastníka.');
      }

      const shares =
        this.splitMode === 'equal'
          ? equalShares(total, this.participantIds)
          : Object.fromEntries(
              this.participantIds.map((id) => [id, parseAmountToCents(this.shareAmounts[id] ?? '', true)]),
            );

      const difference = total - Object.values(shares).reduce((sum, value) => sum + value, 0);

      const currency = this.selectedGroup()?.currency ?? 'EUR';

      return {
        valid: difference === 0,
        shares,
        note:
          difference === 0
            ? 'Rozdelená celá suma.'
            : difference > 0
              ? `Ešte rozdeliť: ${this.money(difference, currency)}`
              : `Podiely sú vyššie o ${this.money(-difference, currency)}.`,
      };
    } catch (error: unknown) {
      return {
        valid: false,
        shares: {},
        note: this.message(error),
      };
    }
  }

  setSplitMode(mode: SplitMode): void {
    this.splitMode = mode;

    if (mode === 'custom' && !Object.keys(this.shareAmounts).length) {
      this.fillEqualShares();
    }
  }

  fillEqualShares(): void {
    try {
      const shares = equalShares(parseAmountToCents(this.amount), this.participantIds);

      this.shareAmounts = Object.fromEntries(
        Object.entries(shares).map(([id, cents]) => [id, (cents / 100).toFixed(2).replace('.', ',')]),
      );
    } catch (error: unknown) {
      this.error.set(this.message(error));
    }
  }

  selectAllMembers(): void {
    this.participantIds = this.activeMembers().map((member) => member.userId);
  }

  clearMembers(): void {
    this.participantIds = [];
  }

  payerName(): string {
    return this.memberName(this.editing()?.paidBy ?? this.auth.user()?.id ?? '');
  }

  async saveExpense(): Promise<void> {
    const group = this.selectedGroup();
    const userId = this.auth.user()?.id;

    if (!group || !userId || !this.ready() || this.saving()) return;

    this.saving.set(true);
    this.error.set('');

    try {
      const split = this.splitPreview();

      if (!split.valid) throw new Error(split.note);

      const edited = this.editing();
      const id = edited?.id ?? this.draftId;

      if (this.receiptFile && !this.uploadedPath) {
        this.uploadedPath = await this.receipts.upload(group.id, id, this.receiptFile);
      }

      if (this.auth.user()?.id !== userId) {
        throw new Error('Prihlásenie sa zmenilo. Obnov skupinu.');
      }

      const receiptPath = this.uploadedPath ?? (this.photoRemoved() ? null : (edited?.receiptPath ?? null));

      const expense = await this.expenseService.save({
        id,
        groupId: group.id,
        title: this.title,
        description: this.description,
        amountCents: parseAmountToCents(this.amount),
        participantIds: [...this.participantIds],
        expectedVersion: edited?.version ?? null,
        splitMode: this.splitMode,
        customShares: this.splitMode === 'custom' ? split.shares : {},
        receiptPath,
      });

      this.uploadedPath = null;

      const data = this.currentData();

      if (data) {
        const expenses = [expense, ...data.expenses.filter((item) => item.id !== expense.id)];

        expenses.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt) || a.id.localeCompare(b.id));

        this.loaded.set({ ...data, expenses });
      }

      if (edited?.receiptPath && edited.receiptPath !== expense.receiptPath) {
        void this.receipts.cleanup(edited.receiptPath);
      }

      this.resetForm();
      this.formOpen.set(false);

      this.toast.set(edited ? 'Výdavok bol upravený.' : 'Výdavok bol uložený.');
    } catch (error: unknown) {
      this.error.set(this.message(error));
    } finally {
      this.saving.set(false);
    }
  }

  resetForm(): void {
    this.clearPhotoDraft();
    this.photoRemoved.set(false);

    this.formScope = this.selectedGroup() ? `${this.auth.user()?.id}:${this.selectedGroup()?.id}` : '';

    this.editing.set(null);
    this.title = '';
    this.description = '';
    this.amount = '';
    this.splitMode = 'equal';
    this.shareAmounts = {};
    this.selectAllMembers();
    this.draftId = crypto.randomUUID();
    this.error.set('');
  }

  pickPhoto(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];

    input.value = '';

    if (!file || this.saving()) return;

    try {
      this.receipts.validate(file);
      this.clearPhotoDraft();
      this.receiptFile = file;
      this.preview.set(URL.createObjectURL(file));
      this.photoRemoved.set(false);
      this.error.set('');
    } catch (error: unknown) {
      this.error.set(this.message(error));
    }
  }

  removePhoto(): void {
    if (this.saving()) return;

    this.clearPhotoDraft();
    this.photoRemoved.set(true);
  }

  async showReceipt(path: string): Promise<void> {
    if (this.receiptBusy()) return;

    this.closeReceipt();

    const version = this.viewerVersion;
    const userId = this.auth.user()?.id;

    this.receiptBusy.set(true);

    try {
      const blob = await this.receipts.download(path);

      if (version === this.viewerVersion && userId && userId === this.auth.user()?.id) {
        this.viewer.set({
          userId,
          url: URL.createObjectURL(blob),
        });
      }
    } catch (error: unknown) {
      if (version === this.viewerVersion) {
        this.error.set(this.message(error));
      }
    } finally {
      this.receiptBusy.set(false);
    }
  }

  closeReceipt(): void {
    this.viewerVersion++;

    const viewer = this.viewer();

    if (viewer) URL.revokeObjectURL(viewer.url);

    this.viewer.set(null);
  }

  private clearPhotoDraft(): void {
    if (this.preview()) URL.revokeObjectURL(this.preview());

    this.preview.set('');
    this.receiptFile = null;

    if (this.uploadedPath) {
      void this.receipts.cleanup(this.uploadedPath);
    }

    this.uploadedPath = null;
  }

  memberName(id: string): string {
    const member = this.members().find((person) => person.userId === id);

    if (!member) return 'Neznámy člen';

    const duplicates = this.members().filter((person) => person.displayName === member.displayName).length > 1;

    return `${member.displayName}${
      duplicates ? ` (${id.slice(0, 6)})` : ''
    }${id === this.auth.user()?.id ? ' (ty)' : ''}${member.isActive ? '' : ' · bývalý člen'}`;
  }

  expenseShare(expense: Expense, id: string): number {
    return (
      (expense.splitMode === 'custom'
        ? expense.customShares
        : equalShares(expense.amountCents, expense.participantIds))[id] ?? 0
    );
  }

  hasFormerMembers(expense: Expense): boolean {
    return this.members().some(
      (member) =>
        !member.isActive && (member.userId === expense.paidBy || expense.participantIds.includes(member.userId)),
    );
  }

  canManage(expense: Expense): boolean {
    return expense.createdBy === this.auth.user()?.id;
  }

  openCreateExpense(): void {
    this.resetForm();
    this.formOpen.set(true);
    void this.content()?.scrollToTop();
  }

  closeExpenseForm(): void {
    if (this.saving()) return;

    this.resetForm();
    this.formOpen.set(false);
  }

  editExpense(expense: Expense): void {
    if (!this.canManage(expense) || this.saving() || this.loading()) return;

    this.resetForm();
    this.editing.set(expense);
    this.formOpen.set(true);
    this.title = expense.title;
    this.description = expense.description;
    this.amount = (expense.amountCents / 100).toFixed(2).replace('.', ',');
    this.participantIds = [...expense.participantIds];
    this.splitMode = expense.splitMode;

    this.shareAmounts = Object.fromEntries(
      Object.entries(expense.customShares).map(([id, cents]) => [id, (cents / 100).toFixed(2).replace('.', ',')]),
    );

    void this.content()?.scrollToTop(200);
  }

  async deleteExpense(expense: Expense): Promise<void> {
    if (!this.canManage(expense) || this.saving() || this.loading() || this.hasFormerMembers(expense)) return;

    const alert = await this.alerts.create({
      header: 'Vymazať výdavok?',
      message: 'Výdavok sa odstráni všetkým členom. Potvrdené platby zostanú zachované.',
      buttons: [
        { text: 'Zrušiť', role: 'cancel' },
        { text: 'Vymazať', role: 'confirm' },
      ],
    });

    await alert.present();

    if ((await alert.onDidDismiss()).role !== 'confirm' || this.saving() || this.loading()) return;

    this.saving.set(true);
    this.error.set('');

    try {
      await this.expenseService.remove(expense);

      const data = this.currentData();

      if (data) {
        this.loaded.set({
          ...data,
          expenses: data.expenses.filter((item) => item.id !== expense.id),
        });
      }

      if (this.editing()?.id === expense.id) {
        this.resetForm();
      }

      this.toast.set('Výdavok bol vymazaný.');
    } catch (error: unknown) {
      this.error.set(this.message(error));
    } finally {
      this.saving.set(false);
    }
  }

  private isCurrentLoad(version: number, userId: string | undefined): boolean {
    return version === this.loadVersion && userId === this.auth.user()?.id;
  }

  private message(error: unknown): string {
    return error instanceof Error ? error.message : 'Operácia sa nepodarila.';
  }
}
