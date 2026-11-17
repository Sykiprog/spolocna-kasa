import { Component, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import {
  IonHeader,
  IonToolbar,
  IonTitle,
  IonContent,
  IonInput,
  IonSelect,
  IonSelectOption,
  IonButton,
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
  ],
})
export class Tab1Page {
  private readonly groupService = inject(GroupService);

  readonly groups = this.groupService.groups;
  readonly error = signal('');
  readonly message = signal('');

  groupName = '';
  currency: GroupCurrency = 'EUR';

  createGroup(): void {
    this.error.set('');
    this.message.set('');

    try {
      const group = this.groupService.createGroup(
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
    }
  }
}