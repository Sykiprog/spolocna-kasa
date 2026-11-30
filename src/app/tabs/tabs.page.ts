import { Component } from '@angular/core';
import { IonTabs, IonTabBar, IonTabButton, IonIcon, IonLabel } from '@ionic/angular';
import { addIcons } from 'ionicons';
import {
  addOutline,
  arrowBackOutline,
  arrowDownOutline,
  arrowUpOutline,
  chevronDownOutline,
  chevronForwardOutline,
  documentTextOutline,
  ellipsisHorizontal,
  pencilOutline,
  peopleOutline,
  personCircle,
  personOutline,
  refreshOutline,
  scanOutline,
  timeOutline,
  walletOutline,
} from 'ionicons/icons';

@Component({
  selector: 'app-tabs',
  host: { class: 'kasa-ui' },
  templateUrl: './tabs.page.html',
  styleUrls: ['./tabs.page.scss'],
  standalone: true,
  imports: [IonTabs, IonTabBar, IonTabButton, IonIcon, IonLabel],
})
export class TabsPage {
  constructor() {
    addIcons({
      addOutline,
      arrowBackOutline,
      arrowDownOutline,
      arrowUpOutline,
      chevronDownOutline,
      chevronForwardOutline,
      documentTextOutline,
      ellipsisHorizontal,
      pencilOutline,
      peopleOutline,
      personCircle,
      personOutline,
      refreshOutline,
      scanOutline,
      timeOutline,
      walletOutline,
    });
  }
}
