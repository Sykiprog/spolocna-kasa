import { Injectable, inject } from '@angular/core';

import { AuthService } from './auth.service';
import { SupabaseService } from './supabase.service';

const BUCKET = 'expense-receipts';

const TYPES: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

@Injectable({ providedIn: 'root' })
export class ReceiptService {
  private readonly storage = inject(SupabaseService).client.storage.from(BUCKET);
  private readonly auth = inject(AuthService);

  validate(file: File): void {
    if (!TYPES[file.type] || file.size === 0 || file.size > 5 * 1024 * 1024) {
      throw new Error('Vyber JPG, PNG alebo WebP, najviac 5 MB.');
    }
  }

  async upload(groupId: string, expenseId: string, file: File): Promise<string> {
    this.validate(file);

    const userId = this.auth.user()?.id;

    if (!userId) throw new Error('Najprv sa prihlás.');

    const path = `${groupId}/${userId}/${expenseId}/${crypto.randomUUID()}.${TYPES[file.type]}`;

    const { error } = await this.storage.upload(path, file, {
      upsert: false,
      contentType: file.type,
    });

    if (error) throw new Error(error.message);

    if (this.auth.user()?.id !== userId) {
      throw new Error('Prihlásenie sa zmenilo. Obnov skupinu.');
    }

    return path;
  }

  async download(path: string): Promise<Blob> {
    const userId = this.auth.user()?.id;

    if (!userId) throw new Error('Najprv sa prihlás.');

    const { data, error } = await this.storage.download(path);

    if (error) throw new Error(error.message);

    if (this.auth.user()?.id !== userId) {
      throw new Error('Prihlásenie sa zmenilo. Obnov skupinu.');
    }

    return data;
  }

  async cleanup(path: string | null): Promise<void> {
    if (!path || path.split('/')[1] !== this.auth.user()?.id) return;

    try {
      await this.storage.remove([path]);
    } catch {
      // Upratanie fotky nemení úspešné uloženie výdavku.
    }
  }
}
