import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react'

import { TextField } from '@/components/form/TextField'
import { Button } from '@/components/ui/button'
import { useI18n, type MessageKey } from '@/i18n/context'
import { securityErrorCode, securityErrorKey } from '@/features/security/errors'

interface SecondFactorFormProps {
  submitLabel: string
  submittingLabel: string
  // Le premier code d'une configuration vient forcément de l'application.
  allowRecovery?: boolean
  // Sans code : simple confirmation (compte sans double authentification).
  codeRequired?: boolean
  variant?: 'default' | 'destructive'
  // Boutons supplémentaires (annuler) ; une fonction reçoit l'état d'envoi.
  children?: ReactNode | ((submitting: boolean) => ReactNode)
  onSubmittingChange?: (submitting: boolean) => void
  onSubmit: (code: string) => Promise<void>
}

// Saisie d'un code de l'application ou d'un code de récupération, avec erreur annoncée et
// rattachée au champ. Le code refusé est effacé : il ne peut pas servir deux fois.
export function SecondFactorForm({
  submitLabel,
  submittingLabel,
  allowRecovery = true,
  codeRequired = true,
  variant = 'default',
  children,
  onSubmittingChange,
  onSubmit,
}: SecondFactorFormProps) {
  const { t } = useI18n()
  const id = useId()
  const [recovery, setRecovery] = useState(false)
  const [code, setCode] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [fieldError, setFieldError] = useState<MessageKey | null>(null)
  const [formError, setFormError] = useState<MessageKey | null>(null)
  const [failures, setFailures] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const mounted = useRef(true)

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  // Après un refus, le focus revient sur le champ (une fois le formulaire réactivé).
  useEffect(() => {
    if (failures > 0) inputRef.current?.focus()
  }, [failures])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    // Le formulaire peut être affiché dans une boîte de dialogue d'une autre page.
    event.stopPropagation()
    if (submitting) return
    setFormError(null)
    if (codeRequired && !code.trim()) {
      setFieldError('security.code.required')
      setFailures((current) => current + 1)
      return
    }
    setFieldError(null)
    setSubmitting(true)
    onSubmittingChange?.(true)
    try {
      await onSubmit(code.trim())
    } catch (error) {
      if (!mounted.current) return
      setCode('')
      const key = securityErrorKey(error)
      if (codeRequired && securityErrorCode(error) === 'invalid_second_factor') {
        setFieldError(key)
        setFailures((current) => current + 1)
      } else {
        setFormError(key)
      }
    } finally {
      onSubmittingChange?.(false)
      if (mounted.current) setSubmitting(false)
    }
  }

  return (
    <form onSubmit={submit} noValidate aria-busy={submitting} className="grid gap-4">
      {formError ? (
        <p role="alert" className="rounded-lg border border-destructive p-4 text-sm text-destructive">
          {t(formError)}
        </p>
      ) : null}
      {codeRequired ? (
        <div className="grid gap-2">
          <TextField
            key={recovery ? 'recovery' : 'totp'}
            ref={inputRef}
            id={`${id}-code`}
            label={t(recovery ? 'security.code.recovery' : 'security.code.totp')}
            hint={t(recovery ? 'security.code.recoveryHint' : 'security.code.totpHint')}
            inputMode={recovery ? 'text' : 'numeric'}
            autoComplete={recovery ? 'off' : 'one-time-code'}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            className="font-mono tracking-widest"
            value={code}
            readOnly={submitting}
            onChange={(event) => {
              setCode(event.target.value)
              setFieldError(null)
            }}
            error={fieldError ? t(fieldError) : undefined}
          />
          {fieldError ? (
            <p role="alert" className="sr-only">
              {t(fieldError)}
            </p>
          ) : null}
          {allowRecovery ? (
            <Button
              type="button"
              variant="link"
              className="h-auto justify-self-start px-0"
              disabled={submitting}
              onClick={() => {
                setRecovery((current) => !current)
                setCode('')
                setFieldError(null)
                setFormError(null)
              }}
            >
              {t(recovery ? 'security.code.useTotp' : 'security.code.useRecovery')}
            </Button>
          ) : null}
        </div>
      ) : null}
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        {typeof children === 'function' ? children(submitting) : children}
        <Button type="submit" variant={variant} disabled={submitting}>
          {submitting ? submittingLabel : submitLabel}
        </Button>
      </div>
    </form>
  )
}
