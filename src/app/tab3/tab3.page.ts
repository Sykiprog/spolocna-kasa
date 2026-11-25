import { DatePipe } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import type { OnDestroy } from '@angular/core';
import {
  AlertController,
  IonButton,
  IonButtons,
  IonContent,
  IonHeader,
  IonModal,
  IonSelect,
  IonSelectOption,
  IonSpinner,
  IonTitle,
  IonToolbar,
} from '@ionic/angular';

import { AuthService } from '../services/auth.service';
import { GroupService } from '../services/group.service';
import { ReceiptService } from '../services/receipt.service';
import type { GroupSettlements, SettlementMember, SettlementTransaction } from '../services/settlement.service';
import { SettlementService } from '../services/settlement.service';
import { formatMoney } from '../utils/money';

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
    IonModal,
    IonSelect,
    IonSelectOption,
    IonSpinner,
    IonTitle,
    IonToolbar,
  ],
})
export class Tab3Page implements OnDestroy {
  private readonly auth = inject(AuthService);
  private readonly groupsService = inject(GroupService);
  private readonly settlementsService = inject(SettlementService);
  private readonly receipts = inject(ReceiptService);
  private readonly alerts = inject(AlertController);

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

  readonly receiptUrl = computed(() => {
    const viewer = this.viewer();

    return viewer && viewer.userId === this.auth.user()?.id && viewer.groupId === this.selectedGroup()?.id
      ? viewer.url
      : '';
  });

  async ionViewWillEnter(): Promise<void> {
    await this.loadPage();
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
