import { configure } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
import { afterEach, vi } from 'vitest'

import { clearSignOutReason } from '@/lib/auth/session'
import { cancelGoogle } from '@/lib/auth/google-flow'
import { tokenStore } from '@/lib/auth/token-store'

afterEach(() => {
  vi.unstubAllGlobals()
  tokenStore.clear()
  clearSignOutReason()
  cancelGoogle()
})

// Les fiches de tournoi sont lourdes : une requête par rôle peut dépasser la seconde par défaut
// quand tous les fichiers de test tournent en parallèle (CI).
configure({ asyncUtilTimeout: 3000 })
