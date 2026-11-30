import { useState } from 'react'

import { Button } from '@/components/ui/button'
import { useI18n, type MessageKey } from '@/i18n/context'
import { forgotPassword } from '@/lib/api/auth'
import { ApiError, NetworkError } from '@/lib/api/client'

// Compte créé avec Google : le mot de passe se choisit avec le lien de réinitialisation
// habituel, envoyé ici à l'adresse du compte (la page « Mot de passe oublié » est réservée
// aux visiteurs).
export function SetPasswordNotice({ email }: { email: string }) {
  const { t } = useI18n()
  const [state, setState] = useState<'idle' | 'sending' | 'sent'>('idle')
  const [error, setError] = useState<MessageKey | null>(null)

  async function send() {
    setState('sending')
    setError(null)
    try {
      await forgotPassword(email)
      setState('sent')
    } catch (caught) {
      setState('idle')
      if (caught instanceof NetworkError) setError('auth.errors.network')
      else if (caught instanceof ApiError && caught.status === 429) setError('auth.errors.tooManyRequests')
      else setError('auth.errors.unexpected')
    }
  }

  return (
    <div className="grid justify-items-start gap-3 text-sm">
      <p className="text-muted-foreground">{t('security.password.explanation')}</p>
      {state === 'sent' ? (
        <p role="status" className="rounded-lg border border-primary p-4">
          {t('security.password.sent', { email })}
        </p>
      ) : (
        <Button type="button" disabled={state === 'sending'} onClick={send}>
          {t(state === 'sending' ? 'security.password.sending' : 'security.password.send')}
        </Button>
      )}
      {error ? (
        <p role="alert" className="text-destructive">
          {t(error)}
        </p>
      ) : null}
    </div>
  )
}
