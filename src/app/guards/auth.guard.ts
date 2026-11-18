import { inject } from '@angular/core';
import { Router, type CanActivateFn } from '@angular/router';

import { AuthService } from '../services/auth.service';

export const authGuard: CanActivateFn = async () => {
  const auth = inject(AuthService);
  const router = inject(Router);

  try {
    await auth.initialize();

    return auth.user() ? true : router.parseUrl('/auth');
  } catch {
    return router.parseUrl('/auth');
  }
};
