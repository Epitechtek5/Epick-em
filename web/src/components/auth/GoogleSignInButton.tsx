import { useEffect, useState } from 'react'

import { Button } from '@/components/ui/button'
import { authorizeGoogleLink } from '@/features/security/api'
import { securityErrorKey } from '@/features/security/errors'
import { useI18n, type MessageKey } from '@/i18n/context'
import { authorizeGoogle } from '@/lib/api/auth'
import { useAuth } from '@/lib/auth/auth-context'
import { redirectToGoogle } from '@/lib/auth/google-flow'
import { cn } from '@/lib/utils'

export function GoogleLogo() {
  return (
    <svg viewBox="0 0 48 48" aria-hidden="true" className="size-4">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5Z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6C44.4 38.04 46.98 31.88 46.98 24.55Z" />
      <path fill="#FBBC05" d="M10.53 28.59A14.4 14.4 0 0 1 9.75 24c0-1.59.27-3.13.76-4.59l-7.98-6.19A23.87 23.87 0 0 0 0 24c0 3.87.93 7.52 2.56 10.78l7.97-6.19Z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.91-5.8l-7.73-6c-2.15 1.45-4.92 2.3-8.18 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48Z" />
    </svg>
  )
}

interface GoogleSignInButtonProps {
  // Lie Google au compte connecté au lieu d'ouvrir une session.
  linking?: boolean
  // Page à rejoindre après la connexion.
  from?: string
  disabled?: boolean
}

// Demande l'URL d'autorisation au serveur (state, nonce et PKCE y sont créés) puis redirige
// vers Google. Le retour est traité par GoogleCallbackPage.
export function GoogleSignInButton({ linking = false, from, disabled = false }: GoogleSignInButtonProps) {
  const { t } = useI18n()
  const { userId, cancelSecondFactor } = useAuth()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<MessageKey | null>(null)

  // Retour arrière depuis Google : la page peut être restaurée telle quelle (bfcache).
  useEffect(() => {
    const onPageShow = () => setBusy(false)
    window.addEventListener('pageshow', onPageShow)
    return () => window.removeEventListener('pageshow', onPageShow)
  }, [])

  async function start() {
    setBusy(true)
    setError(null)
    try {
      if (!linking) cancelSecondFactor()
      const authorization = await (linking ? authorizeGoogleLink() : authorizeGoogle())
      // Le bouton reste occupé : le navigateur quitte la page.
      redirectToGoogle(authorization, { accountId: linking ? userId : null, from })
    } catch (caught) {
      setError(securityErrorKey(caught))
      setBusy(false)
    }
  }

  return (
    <div className={cn('grid gap-4', linking && 'justify-items-start')}>
      {linking ? null : (
        <p className="flex items-center gap-3 text-sm text-muted-foreground before:h-px before:flex-1 before:bg-border after:h-px after:flex-1 after:bg-border">
          {t('security.or')}
        </p>
      )}
      <Button type="button" variant="outline" disabled={disabled || busy} onClick={start}>
        <GoogleLogo />
        {t(busy ? 'security.google.redirecting' : linking ? 'security.google.link' : 'security.google.continue')}
      </Button>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {t(error)}
        </p>
      ) : null}
    </div>
  )
}
