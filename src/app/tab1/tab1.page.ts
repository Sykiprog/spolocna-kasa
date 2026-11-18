import { Component, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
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
} from '@ionic/angular';
import { GroupService } from '../services/group.service';
import type { GroupCurrency } from '../models/group';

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
  ],
})
export class Tab1Page {
  private readonly groupService = inject(GroupService);
  private readonly router = inject(Router);
  private loadVersion = 0;

  readonly groups = this.groupService.groups;
  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly error = signal('');
  readonly message = signal('');

  groupName = '';
  currency: GroupCurrency = 'EUR';

  async ionViewWillEnter(): Promise<void> {
    this.groupName = '';
    this.message.set('');
    await this.loadGroups();
  }

  async loadGroups(): Promise<void> {
    const version = ++this.loadVersion;

    this.loading.set(true);
    this.error.set('');

    try {
      await this.groupService.loadGroups();
    } catch (error) {
      if (version === this.loadVersion) {
        this.error.set(
          error instanceof Error
            ? error.message
            : 'Skupiny sa nepodarilo načítať.',
        );
      }
    } finally {
      if (version === this.loadVersion) {
        this.loading.set(false);
      }
    }
  }

  async createGroup(): Promise<void> {
    if (this.saving() || this.loading()) {
      return;
    }

    this.saving.set(true);
    this.error.set('');
    this.message.set('');

    try {
      const group = await this.groupService.createGroup(
        this.groupName,
        this.currency,
      );

      this.groupName = '';
      this.message.set(`Skupina „${group.name}“ bola vytvorená.`);
    } catch (error) {
      this.error.set(
        error instanceof Error
          ? error.message
          : 'Skupinu sa nepodarilo vytvoriť.',
      );
    } finally {
      this.saving.set(false);
    }
  }

  async openAccount(): Promise<void> {
    await this.router.navigateByUrl('/auth');
  }
}