import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import {
  IonContent,
  IonInput,
  IonButton,
} from '@ionic/angular';
import { AuthService } from '../services/auth.service';

@Component({
  selector: 'app-auth',
  templateUrl: './auth.page.html',
  styleUrls: ['./auth.page.scss'],
  standalone: true,
  imports: [FormsModule, IonContent, IonInput, IonButton],
})
export class AuthPage {
  readonly auth = inject(AuthService);
  private readonly router = inject(Router);

  readonly registerMode = signal(false);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly message = signal('');

  name = '';
  email = '';
  password = '';

  async ionViewWillEnter(): Promise<void> {
    this.busy.set(true);

    try {
      await this.auth.initialize();
    } catch (error) {
      this.error.set(this.errorMessage(error));
    } finally {
      this.busy.set(false);
    }
  }

  toggleMode(): void {
    if (this.busy()) {
      return;
    }

    this.registerMode.update((value) => !value);
    this.password = '';
    this.error.set('');
    this.message.set('');
  }

  async submit(): Promise<void> {
    if (this.busy()) {
      return;
    }

    this.busy.set(true);
    this.error.set('');
    this.message.set('');

    try {
      if (!this.email.trim() || !this.password) {
        throw new Error('Vyplň e-mail a heslo.');
      }

      if (this.registerMode()) {
        const signedIn = await this.auth.register(
          this.name,
          this.email,
          this.password,
        );

        this.password = '';

        if (!signedIn) {
          this.message.set(
            'Registrácia prebehla. Pred prihlásením potvrď svoj e-mail.',
          );
          return;
        }
      } else {
        await this.auth.login(this.email, this.password);
        this.password = '';
      }

      await this.openGroups();
    } catch (error) {
      this.error.set(this.errorMessage(error));
    } finally {
      this.busy.set(false);
    }
  }

  async openGroups(): Promise<void> {
    await this.router.navigateByUrl('/tabs/tab1', {
      replaceUrl: true,
    });
  }

  async logout(): Promise<void> {
    if (this.busy()) {
      return;
    }

    this.busy.set(true);
    this.error.set('');
    this.message.set('');

    try {
      await this.auth.logout();
      this.password = '';
      this.message.set('Si odhlásený.');
    } catch (error) {
      this.error.set(this.errorMessage(error));
    } finally {
      this.busy.set(false);
    }
  }

  private errorMessage(error: unknown): string {
    const message =
      error instanceof Error
        ? error.message
        : 'Operácia sa nepodarila. Skús to znova.';

    if (/invalid login credentials/i.test(message)) {
      return 'E-mail alebo heslo nie je správne.';
    }

    if (/email not confirmed/i.test(message)) {
      return 'Pred prihlásením potvrď svoj e-mail.';
    }

    if (/failed to fetch|network/i.test(message)) {
      return 'Spojenie sa nepodarilo. Skontroluj internet.';
    }

    return message;
  }
}