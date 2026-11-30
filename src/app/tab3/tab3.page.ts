import { DatePipe } from '@angular/common';
import { Component, computed, inject, signal, viewChild } from '@angular/core';
import type { OnDestroy } from '@angular/core';
import { Router } from '@angular/router';
import {
  AlertController,
  IonButton,
  IonButtons,
  IonContent,
  IonHeader,
  IonIcon,
  IonModal,
  IonSelect,
  IonSelectOption,
  IonSpinner,
  IonTitle,
  IonToast,
  IonToggle,
  IonToolbar,
} from '@ionic/angular';

import { AuthService } from '../services/auth.service';
import { GroupService } from '../services/group.service';
import { ReceiptService } from '../services/receipt.service';
import type { GroupSettlements, SettlementMember, SettlementTransaction } from '../services/settlement.service';
import { SettlementService } from '../services/settlement.service';
import { formatMoney, formatTableMoney } from '../utils/money';

type DebtFilter = 'all' | 'receivable' | 'payable';

@Component({
  selector: 'app-tab3',
  templateUrl: './tab3.page.html',
  styleUrls: ['./tab3.page.scss'],
  standalone: true,
  imports: [
    DatePipe,
    IonButton,
    IonButtons,
    IonContent,
    IonHeader,
    IonIcon,
    IonModal,
    IonSelect,
    IonSelectOption,
    IonSpinner,
    IonTitle,
    IonToast,
    IonToggle,
    IonToolbar,
  ],
})
export class Tab3Page implements OnDestroy {
  private readonly auth = inject(AuthService);
  private readonly groupsService = inject(GroupService);
  private readonly settlementsService = inject(SettlementService);
  private readonly receipts = inject(ReceiptService);
  private readonly alerts = inject(AlertController);
  private readonly router = inject(Router);
  private readonly content = viewChild(IonContent);

  private readonly loaded = signal<{
    userId: string;
    groupId: string;
    data: GroupSettlements;
  } | null>(null);

  private readonly viewer = signal<{
    userId: string;
    groupId: string;
    url: string;
  } | null>(null);

  private loadVersion = 0;
  private receiptVersion = 0;

  readonly money = formatMoney;
  readonly tableMoney = formatTableMoney;
  readonly groups = this.groupsService.groups;
  readonly selectedGroupId = signal<string | null>(null);

  readonly selectedGroup = computed(() => this.groups().find((group) => group.id === this.selectedGroupId()));

  readonly settlement = computed(() => {
    const result = this.loaded();

    return result && result.userId === this.auth.user()?.id && result.groupId === this.selectedGroup()?.id
      ? result.data
      : null;
  });

  readonly filter = signal<DebtFilter>('all');
  readonly showPaid = signal(false);
  readonly loading = signal(false);
  readonly paymentBusy = signal(false);
  readonly receiptBusy = signal(false);
  readonly error = signal('');

  readonly isOwner = computed(() => this.selectedGroup()?.ownerId === this.auth.user()?.id);

  readonly owedToMe = computed(() =>
    (this.settlement()?.members ?? []).reduce((sum, member) => sum + member.receivable_cents, 0),
  );

  readonly iOwe = computed(() =>
    (this.settlement()?.members ?? []).reduce((sum, member) => sum + member.payable_cents, 0),
  );

  readonly visibleMembers = computed(() =>
    (this.settlement()?.members ?? [])
      .map((member) => ({
        ...member,
        transactions: member.transactions.filter(
          (tx) => (this.showPaid() || !tx.paid) && (this.filter() === 'all' || tx.direction === this.filter()),
        ),
      }))
      .filter((member) => member.transactions.length > 0),
  );

  readonly selectedMemberId = signal<string | null>(null);

  readonly selectedMember = computed(() =>
    this.settlement()?.members.find((member) => member.user_id === this.selectedMemberId()),
  );

  readonly memberDifference = computed(() => {
    const member = this.selectedMember();

    return member ? Math.abs(member.receivable_cents - member.payable_cents) : 0;
  });

  readonly selectedTransactions = computed(() =>
    (this.selectedMember()?.transactions ?? []).filter(
      (tx) => (this.showPaid() || !tx.paid) && (this.filter() === 'all' || tx.direction === this.filter()),
    ),
  );

  readonly bulkOpen = signal(false);
  readonly bulkConfirming = signal(false);
  readonly bulkMessage = signal('');

  readonly bulkReport = computed(() => this.bulkSummary('report'));
  readonly bulkConfirm = computed(() => this.bulkSummary('confirm'));

  readonly receiptUrl = computed(() => {
    const viewer = this.viewer();

    return viewer && viewer.userId === this.auth.user()?.id && viewer.groupId === this.selectedGroup()?.id
      ? viewer.url
      : '';
  });

  async openAccount(): Promise<void> {
    await this.router.navigateByUrl('/auth');
  }

  async ionViewWillEnter(): Promise<void> {
    await this.loadPage();
  }

  openMember(memberId: string): void {
    this.selectedMemberId.set(memberId);
    void this.content()?.scrollToTop();
  }

  closeMember(): void {
    this.selectedMemberId.set(null);
    void this.content()?.scrollToTop();
  }

  ionViewWillLeave(): void {
    this.closeReceipt();
  }

  ngOnDestroy(): void {
    this.closeReceipt();
  }

  setFilter(value: DebtFilter): void {
    this.filter.set(value);
  }

  setShowPaid(event: Event): void {
    this.showPaid.set((event.target as HTMLInputElement).checked);
  }

  async loadPage(groupId?: string): Promise<void> {
    if (this.loading()) return;

    const version = ++this.loadVersion;
    const userId = this.auth.user()?.id;

    this.closeReceipt();
    this.loading.set(true);
    this.error.set('');
    this.loaded.set(null);

    try {
      if (!userId) throw new Error('Najprv sa prihlás.');

      await this.groupsService.loadGroups();

      if (userId !== this.auth.user()?.id || version !== this.loadVersion) return;

      const wanted = groupId ?? this.selectedGroupId();

      const group = this.groups().find((item) => item.id === wanted) ?? this.groups()[0];

      if (this.selectedGroupId() !== (group?.id ?? null)) {
        this.selectedMemberId.set(null);
      }

      this.selectedGroupId.set(group?.id ?? null);

      if (group) {
        const data = await this.settlementsService.load(group.id);

        if (userId === this.auth.user()?.id && version === this.loadVersion) {
          this.loaded.set({
            userId,
            groupId: group.id,
            data,
          });
        }
      }
    } catch (error: unknown) {
      if (userId === this.auth.user()?.id) {
        this.error.set(this.message(error));
      }
    } finally {
      if (version === this.loadVersion) {
        this.loading.set(false);
      }
    }
  }

  private bulkSummary(action: 'report' | 'confirm'): {
    count: number;
    cents: number;
  } {
    const matching = (this.selectedMember()?.transactions ?? []).filter(
      (tx) =>
        !tx.paid &&
        (action === 'report'
          ? tx.direction === 'payable' && !tx.payment_reported
          : tx.direction === 'receivable' && tx.payment_reported),
    );

    return {
      count: matching.length,
      cents: matching.reduce((total, tx) => total + tx.amount_cents, 0),
    };
  }

  async runBulk(action: 'report' | 'confirm'): Promise<void> {
    const group = this.selectedGroup();
    const member = this.selectedMember();
    const revision = this.settlement()?.revision;
    const userId = this.auth.user()?.id;
    const summary = action === 'report' ? this.bulkReport() : this.bulkConfirm();

    if (
      !group ||
      !member ||
      !revision ||
      !userId ||
      !summary.count ||
      this.loading() ||
      this.paymentBusy() ||
      this.bulkConfirming()
    ) {
      return;
    }

    this.bulkConfirming.set(true);

    try {
      const report = action === 'report';
      const accepted = await this.ask(
        report ? 'Označiť platby ako odoslané?' : 'Potvrdiť prijaté platby?',
        `${member.display_name} · ${this.money(summary.cents, group.currency)}`,
        report
          ? `Označ ${summary.count} položiek iba po skutočnom odoslaní platieb.`
          : `Potvrď ${summary.count} položiek iba po skutočnom prijatí platieb.`,
        report ? 'Označiť ako odoslané' : 'Potvrdiť prijatie',
      );

      if (!accepted) return;

      this.bulkOpen.set(false);

      if (
        userId !== this.auth.user()?.id ||
        group.id !== this.selectedGroup()?.id ||
        member.user_id !== this.selectedMember()?.user_id ||
        revision !== this.settlement()?.revision ||
        this.loading() ||
        this.paymentBusy()
      ) {
        this.error.set('Prehľad sa zmenil. Skontroluj položky a potvrď ich znova.');
        return;
      }

      this.paymentBusy.set(true);
      this.error.set('');

      try {
        const count = await this.settlementsService.bulkUpdate(group.id, member.user_id, action, revision);

        await this.loadPage(group.id);
        this.bulkMessage.set(`Spracované položky: ${count}`);
      } catch (error: unknown) {
        if (userId === this.auth.user()?.id) {
          const message = this.message(error);

          if (message.includes('Obnov prehľad')) {
            await this.loadPage(group.id);
          }

          this.error.set(message);
        }
      } finally {
        this.paymentBusy.set(false);
      }
    } finally {
      this.bulkConfirming.set(false);
    }
  }

  async markPaid(tx: SettlementTransaction): Promise<void> {
    if (tx.direction !== 'payable' || tx.paid || tx.payment_reported) return;

    const confirmed = await this.ask(
      'Označiť platbu za odoslanú?',
      `${tx.title}: ${this.money(tx.amount_cents, this.selectedGroup()?.currency ?? 'EUR')}`,
      'Označ až po skutočnom zaplatení tejto sumy. Prijatie potom potvrdí príjemca alebo správca pri bývalom členovi.',
      'Platba odoslaná',
    );

    if (!confirmed) return;

    await this.updatePayment((id, revision) => this.settlementsService.markPaid(id, tx.id, revision));
  }

  async confirmPayment(member: SettlementMember, tx: SettlementTransaction): Promise<void> {
    if (tx.paid) return;

    const adminFormer = this.isOwner() && !member.is_active;

    if (!adminFormer && (tx.direction !== 'receivable' || !tx.payment_reported)) return;

    const confirmed = await this.ask(
      adminFormer ? 'Zaevidovať vyrovnanie?' : 'Potvrdiť prijatie?',
      `${tx.title}: ${this.money(tx.amount_cents, this.selectedGroup()?.currency ?? 'EUR')}`,
      'Potvrď iba skutočne zaplatenú sumu pri tomto výdavku. Dlhy v opačnom smere zostanú zachované.',
      'Platba prebehla',
    );

    if (!confirmed) return;

    await this.updatePayment((id, revision) => this.settlementsService.confirm(id, tx.id, tx.debtor_id, revision));
  }

  async showReceipt(path: string): Promise<void> {
    const userId = this.auth.user()?.id;
    const groupId = this.selectedGroup()?.id;

    if (!path || !userId || !groupId || this.receiptBusy() || this.loading()) return;

    this.closeReceipt();

    const version = this.receiptVersion;

    this.receiptBusy.set(true);
    this.error.set('');

    try {
      const blob = await this.receipts.download(path);

      if (version === this.receiptVersion && userId === this.auth.user()?.id && groupId === this.selectedGroup()?.id) {
        this.viewer.set({
          userId,
          groupId,
          url: URL.createObjectURL(blob),
        });
      }
    } catch (error: unknown) {
      if (version === this.receiptVersion) {
        this.error.set(this.message(error));
      }
    } finally {
      if (version === this.receiptVersion) {
        this.receiptBusy.set(false);
      }
    }
  }

  closeReceipt(): void {
    this.receiptVersion++;

    const viewer = this.viewer();

    if (viewer) {
      URL.revokeObjectURL(viewer.url);
    }

    this.viewer.set(null);
    this.receiptBusy.set(false);
  }

  private async updatePayment(action: (groupId: string, revision: string) => Promise<void>): Promise<void> {
    const group = this.selectedGroup();
    const data = this.settlement();

    if (!group || !data || this.loading() || this.paymentBusy()) return;

    this.paymentBusy.set(true);
    this.error.set('');

    try {
      await action(group.id, data.revision);
      await this.loadPage(group.id);
    } catch (error: unknown) {
      this.error.set(this.message(error));
    } finally {
      this.paymentBusy.set(false);
    }
  }

  private async ask(header: string, subHeader: string, message: string, text: string): Promise<boolean> {
    if (this.loading() || this.paymentBusy()) {
      return false;
    }

    const alert = await this.alerts.create({
      header,
      subHeader,
      message,
      buttons: [
        { text: 'Zrušiť', role: 'cancel' },
        { text, role: 'confirm' },
      ],
    });

    await alert.present();

    return (await alert.onDidDismiss()).role === 'confirm';
  }

  private message(error: unknown): string {
    return error instanceof Error ? error.message : 'Operácia sa nepodarila.';
  }
}
