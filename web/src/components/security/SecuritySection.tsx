import {
  Alert02Icon,
  RefreshIcon,
  SecurityCheckIcon,
  Shield01Icon,
  Unlink04Icon,
} from '@hugeicons/core-free-icons'
import { QRCodeSVG } from 'qrcode.react'
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'

import { GoogleLogo, GoogleSignInButton } from '@/components/auth/GoogleSignInButton'
import { SectionCard } from '@/components/common/page-blocks'
import { StateMessage } from '@/components/games/StateMessage'
import { Button } from '@/components/ui/button'
import { Icon } from '@/components/ui/icon'
import {
  disableTotp,
  enableTotp,
  regenerateRecoveryCodes,
  setupTotp,
  unlinkGoogle,
  type SecurityStatus,
  type TotpSetup,
} from '@/features/security/api'
import { securityErrorKey } from '@/features/security/errors'
import { useI18n, type MessageKey } from '@/i18n/context'
import { endSession, refreshSession } from '@/lib/auth/session'
import { cn } from '@/lib/utils'
import { CopyButton } from './CopyButton'
import { RecoveryCodesDialog } from './RecoveryCodesDialog'
import { SecondFactorForm } from './SecondFactorForm'
import { SecurityActionDialog } from './SecurityActionDialog'

// Teintes des badges de statut (contraste AA), comme celles des tournois.
const BADGE_ON =
  'bg-emerald-50 text-emerald-800 ring-emerald-600/30 dark:bg-emerald-500/15 dark:text-emerald-200 dark:ring-emerald-400/30'
const BADGE_OFF = 'bg-muted text-foreground/80 ring-foreground/15'

function Method({
  icon,
  title,
  active,
  badge,
  children,
}: {
  icon: ReactNode
  title: string
  active: boolean
  badge: string
  children: ReactNode
}) {
  const id = useId()
  return (
    <section aria-labelledby={id} className="grid content-start gap-4 rounded-xl p-4 ring-1 ring-foreground/10">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 id={id} className="flex items-center gap-2 font-semibold">
          {icon}
          {title}
        </h3>
        <span
          className={cn(
            'inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset',
            active ? BADGE_ON : BADGE_OFF,
          )}
        >
          {badge}
        </span>
      </div>
      {children}
    </section>
  )
}

function Hint({ children }: { children: ReactNode }) {
  return <p className="text-sm text-muted-foreground">{children}</p>
}

// Action sensible qui révoque les jetons de rafraîchissement du compte : reconnexion.
const signOutAfterChange = () => endSession('securityChanged')

interface SecuritySectionProps {
  status: SecurityStatus | null
  failed: boolean
  onReload: () => void
  // Retour réussi d'une liaison Google.
  googleLinked?: boolean
}

// Sécurité du compte : liaison Google et double authentification (TOTP, codes de récupération).
export function SecuritySection({ status, failed, onReload, googleLinked = false }: SecuritySectionProps) {
  const { t } = useI18n()
  const [codes, setCodes] = useState<{ values: string[]; signsOut: boolean } | null>(null)

  function closeCodes() {
    if (codes?.signsOut) {
      signOutAfterChange()
      return
    }
    setCodes(null)
    onReload()
  }

  return (
    <SectionCard
      id="account-security-section"
      icon={SecurityCheckIcon}
      title={t('security.title')}
      subtitle={t('security.description')}
    >
      {googleLinked ? <StateMessage kind="success">{t('security.google.linkedNotice')}</StateMessage> : null}
      {failed ? (
        <StateMessage
          kind="error"
          action={
            <Button variant="outline" size="sm" onClick={onReload}>
              {t('common.retry')}
            </Button>
          }
        >
          {t('security.loadError')}
        </StateMessage>
      ) : null}
      {!status && !failed ? <StateMessage kind="loading">{t('security.loading')}</StateMessage> : null}
      {status ? (
        <>
          {status.two_factor_available && !status.two_factor_enabled ? (
            <p className="flex items-start gap-3 rounded-xl border border-amber-600/30 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-400/30 dark:bg-amber-500/15 dark:text-amber-100">
              <Icon icon={Alert02Icon} size={20} className="shrink-0" />
              {t('security.twoFactor.reminder')}
            </p>
          ) : null}
          <div className="grid gap-4 lg:grid-cols-2">
            <GoogleMethod status={status} />
            <TwoFactorMethod
              status={status}
              onCodes={(values, signsOut) => setCodes({ values, signsOut })}
            />
          </div>
        </>
      ) : null}
      {codes ? <RecoveryCodesDialog codes={codes.values} signsOut={codes.signsOut} onClose={closeCodes} /> : null}
    </SectionCard>
  )
}

function GoogleMethod({ status }: { status: SecurityStatus }) {
  const { t } = useI18n()
  return (
    <Method
      icon={<GoogleLogo />}
      title="Google"
      active={status.google_linked}
      badge={t(status.google_linked ? 'security.google.linked' : 'security.google.unlinked')}
    >
      <Hint>{t(status.google_linked ? 'security.google.linkedHint' : 'security.google.unlinkedHint')}</Hint>
      {status.google_linked ? (
        status.password_set ? (
          <div>
            <SecurityActionDialog
              label={t('security.google.unlink')}
              title={t('security.google.unlinkTitle')}
              description={t('security.google.unlinkConfirm')}
              icon={Unlink04Icon}
              variant="destructive"
              codeRequired={status.two_factor_enabled}
              onConfirm={async (code) => {
                await unlinkGoogle(code)
                signOutAfterChange()
              }}
            />
          </div>
        ) : (
          <Hint>{t('security.google.passwordFirst')}</Hint>
        )
      ) : status.google_available ? (
        <GoogleSignInButton linking from="/account" />
      ) : (
        <Hint>{t('security.google.unavailable')}</Hint>
      )}
    </Method>
  )
}

function TwoFactorMethod({
  status,
  onCodes,
}: {
  status: SecurityStatus
  onCodes: (codes: string[], signsOut: boolean) => void
}) {
  const { t } = useI18n()
  return (
    <Method
      icon={<Icon icon={Shield01Icon} size={18} className="text-primary dark:text-violet-300" />}
      title={t('security.twoFactor.title')}
      active={status.two_factor_enabled}
      badge={t(status.two_factor_enabled ? 'security.twoFactor.enabled' : 'security.twoFactor.disabled')}
    >
      {status.two_factor_enabled ? (
        <>
          <Hint>{t('security.twoFactor.enabledHint')}</Hint>
          <p className="text-sm">{t('security.twoFactor.remaining', { count: status.recovery_codes_remaining })}</p>
          <div className="flex flex-wrap gap-2">
            <SecurityActionDialog
              label={t('security.twoFactor.regenerate')}
              title={t('security.twoFactor.regenerateTitle')}
              description={t('security.twoFactor.regenerateConfirm')}
              icon={RefreshIcon}
              codeRequired
              onConfirm={async (code) => {
                // Le remplacement révoque les sessions : un jeton d'accès neuf laisse le temps
                // d'enregistrer les codes avant que la session ne se ferme d'elle-même.
                await refreshSession()
                onCodes(await regenerateRecoveryCodes(code), true)
              }}
            />
            <SecurityActionDialog
              label={t('security.twoFactor.disable')}
              title={t('security.twoFactor.disableTitle')}
              description={t('security.twoFactor.disableConfirm')}
              variant="destructive"
              codeRequired
              onConfirm={async (code) => {
                await disableTotp(code)
                signOutAfterChange()
              }}
            />
          </div>
        </>
      ) : status.two_factor_available ? (
        <TotpEnrollment onEnabled={(codes) => onCodes(codes, false)} />
      ) : (
        <Hint>{t('security.twoFactor.unavailable')}</Hint>
      )}
    </Method>
  )
}

// Configuration : clé (QR code et saisie manuelle) puis premier code. Rien n'est actif tant
// que le serveur n'a pas accepté ce code ; la clé n'est gardée que le temps de l'affichage.
function TotpEnrollment({ onEnabled }: { onEnabled: (codes: string[]) => void }) {
  const { t } = useI18n()
  const [setup, setSetup] = useState<TotpSetup | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<MessageKey | null>(null)
  const headingRef = useRef<HTMLParagraphElement>(null)

  useEffect(() => {
    if (setup) headingRef.current?.focus()
  }, [setup])

  async function start() {
    setBusy(true)
    setError(null)
    try {
      setSetup(await setupTotp())
    } catch (caught) {
      setError(securityErrorKey(caught))
    } finally {
      setBusy(false)
    }
  }

  if (!setup) {
    return (
      <>
        <Hint>{t('security.twoFactor.disabledHint')}</Hint>
        <div>
          <Button type="button" disabled={busy} onClick={start}>
            <Icon icon={Shield01Icon} />
            {t(busy ? 'security.twoFactor.settingUp' : 'security.twoFactor.setup')}
          </Button>
        </div>
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {t(error)}
          </p>
        ) : null}
      </>
    )
  }

  return (
    <div className="grid gap-4">
      <p ref={headingRef} tabIndex={-1} className="text-sm outline-none">
        {t('security.twoFactor.scan')}
      </p>
      {/* Fond blanc et marge dans les deux thèmes : lisible par les applications. */}
      <div className="justify-self-center rounded-xl bg-white p-3 ring-1 ring-foreground/10">
        <QRCodeSVG
          value={setup.otpauth_uri}
          size={176}
          marginSize={2}
          role="img"
          title={t('security.twoFactor.qrLabel')}
        />
      </div>
      <div className="grid gap-2">
        <p className="text-sm text-muted-foreground">{t('security.twoFactor.manual')}</p>
        <code
          aria-label={t('security.twoFactor.setupKey')}
          className="rounded-lg bg-muted px-3 py-2 font-mono text-sm break-all"
        >
          {setup.secret}
        </code>
        <CopyButton label={t('security.twoFactor.copyKey')} value={setup.secret} />
      </div>
      <SecondFactorForm
        submitLabel={t('security.twoFactor.enable')}
        submittingLabel={t('security.code.verifying')}
        allowRecovery={false}
        onSubmit={async (code) => onEnabled(await enableTotp(code))}
      >
        {(submitting) => (
          <Button type="button" variant="outline" disabled={submitting} onClick={() => setSetup(null)}>
            {t('common.cancel')}
          </Button>
        )}
      </SecondFactorForm>
    </div>
  )
}
