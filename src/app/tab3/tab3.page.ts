import { DatePipe } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import {
  IonButton,
  IonContent,
  IonHeader,
  IonSelect,
  IonSelectOption,
  IonTitle,
  IonToolbar, IonButtons } from '@ionic/angular';

import { GroupService } from '../services/group.service';
import type { GroupSettlements, SettlementBalance } from '../services/settlement.service';
import { SettlementService } from '../services/settlement.service';
import { formatMoney } from '../utils/money';


@Component({
  selector: 'app-tab3',
  templateUrl: 'tab3.page.html',
  styleUrls: ['tab3.page.scss'],
  standalone: true,
  imports: [IonButtons, IonButton, IonContent, IonHeader, IonSelect, IonSelectOption, IonTitle, IonToolbar, DatePipe],
})
export class Tab3Page {
  private readonly groupService = inject(GroupService);

  private readonly settlementService = inject(SettlementService);
  readonly settlement = signal<GroupSettlements | null>(null);
  readonly money = formatMoney;

  readonly groups = this.groupService.groups;
  readonly selectedGroupId = signal<string | null>(null);
  readonly loading = signal(false);
  readonly error = signal('');
  readonly paymentBusy = signal(false);
  readonly expandedMemberId = signal<string | null>(null);

  toggleDetails(memberId: string): void {
    const isOpen = this.expandedMemberId() === memberId;
    this.expandedMemberId.set(isOpen ? null : memberId);
  }

  readonly selectedGroup = computed(() =>
    this.groups().find((group) => group.id === this.selectedGroupId()),
  );

  ionViewWillEnter(): void {
    void this.loadPage();
  }

  async loadPage(groupId?: string): Promise<void> {
    if (this.loading()) return;

    this.loading.set(true);
    this.error.set('');
    this.settlement.set(null);  // vymaznání výsledků předchodího načtení

    try {
      await this.groupService.loadGroups();

      const wantedId = groupId ?? this.selectedGroupId();
      const group = this.groups().find((item) => item.id === wantedId)
        ?? this.groups()[0];

      this.selectedGroupId.set(group?.id ?? null);
      if (group) {
        this.settlement.set(await this.settlementService.load(group.id));
      }
    } catch (error: unknown) {
      this.selectedGroupId.set(null);
      this.error.set(
        error instanceof Error ? error.message : 'Skupiny sa nepodarilo načítať.',
      );
    } finally {
      this.loading.set(false);
    }
  }

  async markPaymentPaid(balance: SettlementBalance): Promise<void> {
    if (balance.balance_cents >= 0 || balance.payment_reported) return;

    await this.updatePayment((groupId, revision) =>
      this.settlementService.markPaid(groupId, balance.user_id, revision),
    );
  }

  async confirmPayment(balance: SettlementBalance): Promise<void> {
    if (balance.balance_cents <= 0 || !balance.payment_reported) return;

    await this.updatePayment((groupId, revision) =>
      this.settlementService.confirm(groupId, balance.user_id, revision),
    );
  }

  private async updatePayment(action: (groupId: string, revision: string) => Promise<void>,): Promise<void> {
    const group = this.selectedGroup();
    const data = this.settlement();

    if (!group || !data || this.loading() || this.paymentBusy()) return;

    this.paymentBusy.set(true);
    this.error.set('');

    try {
      await action(group.id, data.revision);
      await this.loadPage(group.id);
    } catch (error: unknown) {
      this.error.set(
        error instanceof Error ? error.message : 'Platbu sa nepodarilo uložiť.',
      );
    } finally {
      this.paymentBusy.set(false);
    }
  }

}