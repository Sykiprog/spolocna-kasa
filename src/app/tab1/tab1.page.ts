import { DatePipe } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import {
  IonHeader,
  IonToolbar,
  IonTitle,
  IonContent,
  IonInput,
  IonSelect,
  IonSelectOption,
  IonButton,
  IonButtons,
  IonSpinner,
  IonToast,
} from '@ionic/angular';

import type { Group, GroupCurrency } from '../models/group';
import { AuthService } from '../services/auth.service';
import { GroupService } from '../services/group.service';

@Component({
  selector: 'app-tab1',
  templateUrl: './tab1.page.html',
  styleUrls: ['./tab1.page.scss'],
  standalone: true,
  imports: [
    FormsModule,
    DatePipe,
    IonHeader,
    IonToolbar,
    IonTitle,
    IonContent,
    IonInput,
    IonSelect,
    IonSelectOption,
    IonButton,
    IonButtons,
    IonSpinner,
    IonToast,
  ],
})
export class Tab1Page {
  readonly auth = inject(AuthService);

  private readonly groupService = inject(GroupService);
  private readonly router = inject(Router);
  private loadVersion = 0;

  readonly groups = this.groupService.groups;
  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly joining = signal(false);
  readonly busy = computed(() => this.saving() || this.joining());

  readonly error = signal('');
  readonly joinError = signal('');
  readonly toast = signal('');

  groupName = '';
  joinCode = '';
  currency: GroupCurrency = 'EUR';

  async ionViewWillEnter(): Promise<void> {
    this.groupName = '';
    this.joinCode = '';
    this.toast.set('');

    await this.loadGroups();
  }

  async loadGroups(): Promise<void> {
    const version = ++this.loadVersion;

    this.loading.set(true);
    this.error.set('');
    this.joinError.set('');

    try {
      await this.groupService.loadGroups();
    } catch (error) {
      if (version === this.loadVersion) {
        this.error.set(this.errorMessage(error));
      }
    } finally {
      if (version === this.loadVersion) {
        this.loading.set(false);
      }
    }
  }

  async createGroup(): Promise<void> {
    if (this.busy() || this.loading()) {
      return;
    }

    this.saving.set(true);
    this.error.set('');

    try {
      const group = await this.groupService.createGroup(this.groupName, this.currency);

      this.groupName = '';
      this.toast.set(`Skupina „${group.name}“ bola vytvorená.`);
    } catch (error) {
      this.error.set(this.errorMessage(error));
    } finally {
      this.saving.set(false);
    }
  }

  async joinGroup(): Promise<void> {
    if (this.busy() || this.loading()) {
      return;
    }

    this.joining.set(true);
    this.joinError.set('');

    try {
      const group = await this.groupService.joinGroup(this.joinCode);

      this.joinCode = '';
      this.toast.set(`Si členom skupiny „${group.name}“.`);
    } catch (error) {
      this.joinError.set(this.errorMessage(error));
    } finally {
      this.joining.set(false);
    }
  }

  async copyCode(group: Group): Promise<void> {
    try {
      await navigator.clipboard.writeText(group.inviteCode);
      this.toast.set('Pozývací kód je skopírovaný.');
    } catch {
      this.toast.set('Kód môžeš označiť a skopírovať ručne.');
    }
  }

  async openAccount(): Promise<void> {
    await this.router.navigateByUrl('/auth');
  }

  private errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : 'Operácia sa nepodarila. Skús to znova.';
  }
}
