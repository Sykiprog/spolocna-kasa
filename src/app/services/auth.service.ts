import { Injectable, inject, signal } from '@angular/core';
import type { User } from '@supabase/supabase-js';
import { SupabaseService } from './supabase.service';

@Injectable({
  providedIn: 'root',
})
export class AuthService {
  private readonly client = inject(SupabaseService).client;
  private readonly userState = signal<User | null>(null);

  readonly user = this.userState.asReadonly();

  constructor() {
    this.client.auth.onAuthStateChange((event, session) => {
      this.userState.set(
        event === 'SIGNED_OUT' ? null : (session?.user ?? null),
      );
    });
  }

  async initialize(): Promise<void> {
    const { data, error } = await this.client.auth.getSession();

    if (error) {
      throw error;
    }

    this.userState.set(data.session?.user ?? null);
  }

  async register(
    name: string,
    email: string,
    password: string,
  ): Promise<boolean> {
    if (!name.trim() || name.trim().length > 40) {
      throw new Error('Meno musí mať 1 až 40 znakov.');
    }

    if (password.length < 8) {
      throw new Error('Heslo musí mať aspoň 8 znakov.');
    }

    const { data, error } = await this.client.auth.signUp({
      email: email.trim(),
      password,
      options: {
        data: {
          display_name: name.trim(),
        },
      },
    });

    if (error) {
      throw error;
    }

    this.userState.set(data.session?.user ?? null);

    return Boolean(data.session);
  }

  async login(email: string, password: string): Promise<void> {
    const { data, error } = await this.client.auth.signInWithPassword({
      email: email.trim(),
      password,
    });

    if (error) {
      throw error;
    }

    this.userState.set(data.user);
  }

  async logout(): Promise<void> {
    const { error } = await this.client.auth.signOut({
      scope: 'local',
    });

    if (error) {
      throw error;
    }

    this.userState.set(null);
  }
}