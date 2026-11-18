import { Component } from '@angular/core';
import { IonContent, IonHeader, IonTitle, IonToolbar } from '@ionic/angular';

@Component({
  selector: 'app-tab3',
  templateUrl: 'tab3.page.html',
  standalone: true,
  imports: [IonContent, IonHeader, IonTitle, IonToolbar],
  styles: [
    `
      ion-content {
        --background: var(--ion-color-light);
      }

      .page {
        max-width: 720px;
        margin: 24px auto;
        padding: 24px;
        border-radius: 18px;
        background: var(--ion-background-color);
      }

      h1 {
        margin-top: 0;
      }

      p,
      li {
        line-height: 1.7;
      }

      .status {
        color: var(--ion-color-primary);
        font-weight: 700;
      }
    `,
  ],
})
export class Tab3Page {}
