import { Link, useLocation, useNavigate } from 'react-router'

import { SecondFactorForm } from '@/components/security/SecondFactorForm'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { useDocumentTitle } from '@/hooks/use-document-title'
import { useI18n } from '@/i18n/context'
import { useAuth } from '@/lib/auth/auth-context'
import type { LoginLocationState } from './LoginPage'

// Second facteur d'une connexion par mot de passe ou par Google. Une fois les jetons reçus,
// GuestRoute mène à la page visée.
export default function SecondFactorPage() {
  const { t } = useI18n()
  useDocumentTitle(t('security.challenge.title'))
  const { challenge, verifySecondFactor, cancelSecondFactor } = useAuth()
  const location = useLocation()
  const navigate = useNavigate()
  const from = (location.state as LoginLocationState | null)?.from

  return (
    <Card className="w-full max-w-md">
      <CardHeader>
        <CardTitle>{t('security.challenge.title')}</CardTitle>
        <CardDescription>{t('security.challenge.description')}</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        {challenge ? (
          <SecondFactorForm
            submitLabel={t('security.challenge.submit')}
            submittingLabel={t('security.code.verifying')}
            onSubmit={verifySecondFactor}
          >
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                cancelSecondFactor()
                navigate('/login', { replace: true, state: { from } })
              }}
            >
              {t('common.cancel')}
            </Button>
          </SecondFactorForm>
        ) : (
          <>
            <p role="alert" className="text-sm text-destructive">
              {t('security.errors.challengeExpired')}
            </p>
            <Button asChild>
              <Link to="/login" replace state={{ from }}>
                {t('auth.backToLogin')}
              </Link>
            </Button>
          </>
        )}
      </CardContent>
    </Card>
  )
}
