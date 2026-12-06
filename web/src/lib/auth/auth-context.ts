import { createContext, useContext } from 'react'

import type { Credentials, MfaChallenge } from '@/lib/api/auth'
import type { Role } from './jwt'

// `second_factor` : identifiants acceptés, code à saisir ; `cancelled` : la tentative a été
// remplacée ou abandonnée pendant la requête, son résultat est ignoré.
export type SignInOutcome = 'signed_in' | 'second_factor' | 'cancelled'

export interface AuthContextValue {
  isAuthenticated: boolean
  username: string | null
  // Identifiant du compte (claim `sub`) ; sert à reconnaître le propriétaire d'une équipe.
  userId: string | null
  // Rôle lu dans le jeton d'accès ; sert uniquement à adapter l'interface.
  role: Role | null
  isAdmin: boolean
  // Défi de second facteur en attente (mémoire seule) : la session n'est pas encore ouverte.
  challenge: MfaChallenge | null
  login: (credentials: Credentials) => Promise<SignInOutcome>
  // Termine une connexion Google avec le code reçu sur l'URL de retour.
  completeGoogle: (callback: { code: string; state: string }) => Promise<SignInOutcome>
  // Répond au défi avec un code de l'application ou un code de récupération.
  verifySecondFactor: (code: string) => Promise<void>
  // Abandonne le défi en attente.
  cancelSecondFactor: () => void
  logout: () => void
  // Renouvelle la session pour relire le rôle (ex. après un 403 inattendu).
  refreshRole: () => Promise<void>
}

export const AuthContext = createContext<AuthContextValue | null>(null)

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext)
  if (!context) throw new Error('useAuth doit être utilisé dans <AuthProvider>')
  return context
}
