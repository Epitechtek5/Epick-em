import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'

import {
  googleCallback,
  login as loginRequest,
  loginSecondFactor,
  revokeSession,
  type Credentials,
  type LoginResult,
  type MfaChallenge,
} from '@/lib/api/auth'
import { ApiError } from '@/lib/api/http'
import { getErrorCode } from '@/lib/api/errors'
import { AuthContext, type AuthContextValue, type SignInOutcome } from './auth-context'
import { cancelGoogle } from './google-flow'
import { decodeClaims } from './jwt'
import { clearSignOutReason, refreshSession } from './session'
import { watchSessionExpiry } from './session-expiry'
import { tokenStore, type AuthTokens } from './token-store'

// Révocation en arrière-plan : son échec ne bloque jamais l'interface.
function revokeInBackground({ accessToken, refreshToken }: AuthTokens) {
  if (refreshToken) void revokeSession({ accessToken, refreshToken }).catch(() => {})
}

export function AuthProvider({ children }: { children: ReactNode }) {
  // Le store est la source de vérité : il change aussi quand le client API renouvelle
  // ou ferme la session de lui-même.
  const tokens = useSyncExternalStore(tokenStore.subscribe, tokenStore.get)

  // Renouvelle la session avant l'expiration du jeton d'accès, et la ferme quand le
  // serveur refuse le renouvellement.
  useEffect(() => watchSessionExpiry(), [])

  const claims = useMemo(() => (tokens ? decodeClaims(tokens.accessToken) : null), [tokens])

  // Le défi ne vit qu'en mémoire : il disparaît au rechargement de la page.
  const [challenge, setChallenge] = useState<MfaChallenge | null>(null)
  // Numéro de la tentative de connexion en cours : la réponse d'une tentative remplacée ou
  // abandonnée n'ouvre jamais de session.
  const attempt = useRef(0)

  const openSession = useCallback((received: AuthTokens) => {
    setChallenge(null)
    clearSignOutReason()
    tokenStore.set(received)
  }, [])

  const signIn = useCallback(
    async (request: () => Promise<LoginResult>): Promise<SignInOutcome> => {
      const current = ++attempt.current
      setChallenge(null)
      const result = await request()
      if (current !== attempt.current) {
        if (result.kind === 'tokens') revokeInBackground(result.tokens)
        return 'cancelled'
      }
      if (result.kind === 'second_factor') {
        setChallenge(result.challenge)
        return 'second_factor'
      }
      openSession(result.tokens)
      return 'signed_in'
    },
    [openSession],
  )

  const login = useCallback(
    (credentials: Credentials) => {
      cancelGoogle()
      return signIn(() => loginRequest(credentials))
    },
    [signIn],
  )

  const completeGoogle = useCallback(
    (callback: { code: string; state: string }) => signIn(() => googleCallback(callback)),
    [signIn],
  )

  const verifySecondFactor = useCallback(
    async (code: string) => {
      const current = attempt.current
      if (!challenge || challenge.expiresAt <= Date.now()) {
        setChallenge(null)
        throw new ApiError(401, { error: 'challenge_expired' })
      }
      let received: AuthTokens
      try {
        received = await loginSecondFactor(challenge.mfaToken, code)
      } catch (error) {
        // Défi inconnu, expiré ou épuisé : il faut recommencer la connexion.
        if (error instanceof ApiError && error.status === 401 && getErrorCode(error.body) !== 'invalid_second_factor') {
          if (current === attempt.current) setChallenge(null)
          throw new ApiError(401, { error: 'challenge_expired' })
        }
        throw error
      }
      if (current !== attempt.current) {
        revokeInBackground(received)
        return
      }
      openSession(received)
    },
    [challenge, openSession],
  )

  const cancelSecondFactor = useCallback(() => {
    attempt.current += 1
    setChallenge(null)
  }, [])

  const logout = useCallback(() => {
    attempt.current += 1
    setChallenge(null)
    cancelGoogle()
    const snapshot = tokenStore.get()
    // La session locale est fermée tout de suite ; la révocation serveur se fait
    // en arrière-plan et son échec ne bloque jamais la déconnexion.
    tokenStore.clear()
    if (snapshot) revokeInBackground(snapshot)
  }, [])

  const refreshRole = useCallback(async () => {
    await refreshSession().catch(() => {})
  }, [])

  const value = useMemo<AuthContextValue>(() => {
    const role = claims?.role ?? null
    return {
      isAuthenticated: tokens !== null,
      // Nom affiché lu dans le jeton (la connexion se fait par adresse e-mail).
      username: tokens ? (claims?.username ?? '') : null,
      userId: tokens ? (claims?.sub ?? null) : null,
      role,
      isAdmin: role === 'admin',
      challenge,
      login,
      completeGoogle,
      verifySecondFactor,
      cancelSecondFactor,
      logout,
      refreshRole,
    }
  }, [tokens, claims, challenge, login, completeGoogle, verifySecondFactor, cancelSecondFactor, logout, refreshRole])

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
