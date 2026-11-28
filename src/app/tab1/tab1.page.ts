import { DatePipe } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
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
  IonSelect,
  IonSelectOption,
  IonSpinner,
  IonTitle,
  IonToast,
  IonToolbar,
} from '@ionic/angular';

import type { Group, GroupCurrency, GroupPerson, MemberBalance } from '../models/group';
import { AuthService } from '../services/auth.service';
import { GroupService } from '../services/group.service';
import { formatMoney } from '../utils/money';

@Component({
  selector: 'app-tab1',
  templateUrl: './tab1.page.html',
  styleUrls: ['./tab1.page.scss'],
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
    IonSelect,
    IonSelectOption,
    IonSpinner,
    IonTitle,
    IonToast,
    IonToolbar,
  ],
})
export class Tab1Page {
  readonly auth = inject(AuthService);

  private readonly service = inject(GroupService);
  private readonly router = inject(Router);
  private readonly alerts = inject(AlertController);
  private loadVersion = 0;

  readonly groups = this.service.groups;
  readonly selectedGroupId = signal<string | null>(null);
  readonly groupForm = signal<'create' | 'join' | null>(null);

  readonly selectedGroup = computed(() =>
    this.groups().find((group) => group.id === this.selectedGroupId()),
  );

  readonly loading = signal(false);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly toast = signal('');
  readonly money = formatMoney;

  groupName = '';
  joinCode = '';
  currency: GroupCurrency = 'EUR';

  openGroup(group: Group): void {
    this.selectedGroupId.set(group.id);
  }

  memberCountLabel(group: Group): string {
    const count = group.members.filter((member) => member.isActive).length;

    if (count === 1) return '1 člen';
    if (count >= 2 && count <= 4) return `${count} členovia`;

    return `${count} členov`;
  }

  async ionViewWillEnter(): Promise<void> {
    await this.loadGroups();
  }

  async loadGroups(): Promise<void> {
    if (this.busy()) return;

    const version = ++this.loadVersion;

    this.loading.set(true);
    this.error.set('');

    try {
      await this.service.loadGroups();
    } catch (error: unknown) {
      if (version === this.loadVersion) {
        this.error.set(this.message(error));
      }
    } finally {
      if (version === this.loadVersion) this.loading.set(false);
    }
  }

  async createGroup(): Promise<void> {
    await this.run(async () => {
      await this.service.createGroup(this.groupName, this.currency);
      this.groupName = '';
      this.groupForm.set(null);
      this.toast.set('Skupina bola vytvorená.');
    });
  }

  async joinGroup(): Promise<void> {
    await this.run(async () => {
      await this.service.joinGroup(this.joinCode);
      this.joinCode = '';
      this.toast.set('Pripojil si sa ku skupine.');
    });
  }

  async leaveGroup(group: Group): Promise<void> {
    if (this.busy() || this.loading()) return;

    const confirmed = await this.confirm(
      'Opustiť skupinu?',
      group.name,
      'Odchod je možný po vyrovnaní všetkých vzájomných dlhov v skupine. História zostane zachovaná.',
      'Opustiť',
    );

    if (!confirmed) return;

    await this.run(async () => {
      await this.service.leaveGroup(group.id);
      this.toast.set('Opustil si skupinu.');
    });
  }

  async removeMember(group: Group, member: GroupPerson): Promise<void> {
    if (!this.isOwner(group) || !member.isActive || member.userId === this.auth.user()?.id || this.busy()) return;

    const confirmed = await this.confirm(
      'Odstrániť člena?',
      member.displayName,
      'Člen stratí prístup. Jeho výdavky aj nezaplatené dlhy zostanú v histórii. Pozývací kód skupiny sa zmení.',
      'Odstrániť',
    );

    if (!confirmed) return;

    await this.run(async () => {
      await this.service.removeMember(group.id, member.userId);
      this.toast.set('Člen bol odstránený. Dlhy a história zostali zachované.');
    });
  }

  async confirmFormer(group: Group, member: GroupPerson, balance: MemberBalance): Promise<void> {
    if (!this.isOwner(group) || member.isActive || balance.cents === 0 || this.busy()) return;

    const debtor = balance.cents < 0 ? member.userId : balance.otherId;
    const creditor = balance.cents < 0 ? balance.otherId : member.userId;
    const from = balance.cents < 0 ? member.displayName : balance.otherName;
    const to = balance.cents < 0 ? balance.otherName : member.displayName;

    const confirmed = await this.confirm(
      'Potvrdiť skutočnú platbu?',
      `${from} → ${to}: ${this.money(Math.abs(balance.cents), group.currency)}`,
      'Potvrď až po skutočnom odovzdaní peňazí. Celý tento vzájomný dlh sa vyrovná a do aktivity sa uloží, kto platbu potvrdil.',
      'Platba prebehla',
    );

    if (!confirmed) return;

    await this.run(async () => {
      await this.service.confirmFormer(group, debtor, creditor);
      this.toast.set('Vyrovnanie s bývalým členom je zaevidované.');
    });
  }

  isOwner(group: Group): boolean {
    return group.ownerId === this.auth.user()?.id;
  }

  async copyCode(group: Group): Promise<void> {
    try {
      await navigator.clipboard.writeText(group.inviteCode);
      this.toast.set('Kód je skopírovaný.');
    } catch {
      this.toast.set('Kód označ a skopíruj ručne.');
    }
  }

  async openAccount(): Promise<void> {
    await this.router.navigateByUrl('/auth');
  }

  private async run(action: () => Promise<void>): Promise<void> {
    if (this.busy() || this.loading()) return;

    this.busy.set(true);
    this.error.set('');

    try {
      await action();
    } catch (error: unknown) {
      this.error.set(this.message(error));
    } finally {
      this.busy.set(false);
    }
  }

  private async confirm(header: string, subHeader: string, message: string, text: string): Promise<boolean> {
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
