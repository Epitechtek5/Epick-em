import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router'

import { SecondFactorForm } from '@/components/security/SecondFactorForm'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { getSecurity, linkGoogle } from '@/features/security/api'
import { securityErrorCode, securityErrorKey } from '@/features/security/errors'
import { useDocumentTitle } from '@/hooks/use-document-title'
import { useNoReferrer } from '@/hooks/use-no-referrer'
import { useI18n, type MessageKey } from '@/i18n/context'
import { useAuth } from '@/lib/auth/auth-context'
import { consumeGoogle, type GoogleCallback } from '@/lib/auth/google-flow'

// Retour de Google (?code=…&state=…). Rien n'est considéré comme connecté ici : le serveur
// échange le code, et les jetons ne sont émis qu'après l'éventuel second facteur. Les
// paramètres sont retirés de l'URL (et de l'historique) dès la lecture.
export default function GoogleCallbackPage() {
  const { t } = useI18n()
  useNoReferrer()
  const { userId, isAuthenticated, completeGoogle } = useAuth()
  const { search, pathname } = useLocation()
  const navigate = useNavigate()
  const started = useRef(false)
  const account = useRef(userId)
  const [linking, setLinking] = useState(false)
  // Liaison en attente d'un code de second facteur.
  const [link, setLink] = useState<{ callback: GoogleCallback; accountId: string | null } | null>(null)
  const [error, setError] = useState<MessageKey | null>(null)
  const title = t(linking ? 'security.google.link' : 'security.google.continue')
  useDocumentTitle(title)

  useEffect(() => {
    account.current = userId
  }, [userId])

  useEffect(() => {
    // Une seule lecture, y compris avec le double montage de StrictMode.
    if (started.current) return
    started.current = true

    async function finish() {
      const callback = consumeGoogle(search, userId)
      if (!callback.linking) {
        const outcome = await completeGoogle(callback)
        if (outcome === 'second_factor') {
          navigate('/second-factor', { replace: true, state: { from: callback.from } })
        } else if (outcome === 'signed_in') {
          navigate(callback.from, { replace: true })
        }
        return
      }
      setLinking(true)
      const { two_factor_enabled } = await getSecurity()
      if (two_factor_enabled) {
        setLink({ callback, accountId: userId })
        return
      }
      await finishLink(callback, userId)
    }

    async function finishLink(callback: GoogleCallback, accountId: string | null) {
      if (account.current !== accountId) {
        setError('security.errors.invalidOauthState')
        return
      }
      await linkGoogle(callback)
      navigate('/account', { replace: true, state: { googleLinked: true } })
    }

    finish().catch((caught: unknown) => setError(securityErrorKey(caught)))
    if (search) navigate(pathname, { replace: true })
  }, [search, pathname, userId, completeGoogle, navigate])

  async function confirmLink(code: string) {
    if (!link) return
    if (account.current !== link.accountId) {
      setLink(null)
      setError('security.errors.invalidOauthState')
      return
    }
    try {
      await linkGoogle(link.callback, code)
    } catch (caught) {
      // Un code refusé laisse la demande valable ; toute autre erreur impose de recommencer.
      if (securityErrorCode(caught) === 'invalid_second_factor') throw caught
      setLink(null)
      setError(securityErrorKey(caught))
      return
    }
    navigate('/account', { replace: true, state: { googleLinked: true } })
  }

  const back = isAuthenticated ? '/account' : '/login'
  return (
    <Card className="w-full max-w-md">
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <CardDescription>
          {error
            ? t('security.google.callbackFailed')
            : t(link ? 'security.google.linkCode' : linking ? 'security.google.linking' : 'security.google.signingIn')}
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        {error ? (
          <>
            <p role="alert" className="text-sm text-destructive">
              {t(error)}
            </p>
            <Button asChild>
              <Link to={back} replace>
                {t(isAuthenticated ? 'security.google.backToAccount' : 'auth.backToLogin')}
              </Link>
            </Button>
          </>
        ) : link ? (
          <SecondFactorForm
            submitLabel={t('security.google.link')}
            submittingLabel={t('security.code.verifying')}
            onSubmit={confirmLink}
          >
            {(submitting) => (
              <Button
                type="button"
                variant="outline"
                disabled={submitting}
                onClick={() => navigate('/account', { replace: true })}
              >
                {t('common.cancel')}
              </Button>
            )}
          </SecondFactorForm>
        ) : (
          <p role="status" aria-busy="true" className="text-sm text-muted-foreground">
            {t('common.loading')}
          </p>
        )}
      </CardContent>
    </Card>
  )
}
