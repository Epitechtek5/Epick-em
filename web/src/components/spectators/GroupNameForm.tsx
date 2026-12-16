import type { IconSvgElement } from '@hugeicons/react'
import { useId, useRef, useState, type FormEvent } from 'react'

import { TextField } from '@/components/form/TextField'
import { Button } from '@/components/ui/button'
import { Icon } from '@/components/ui/icon'
import { groupErrorKey, GROUP_NAME_MAX, validGroupName } from '@/features/spectators/errors'
import { useI18n, type MessageKey } from '@/i18n/context'

// Nom d'un groupe (création ou renommage) : 1 à 100 caractères, vérifiés avant l'envoi ; une erreur
// du serveur est rattachée au champ, qui reprend le focus.
export function GroupNameForm({
  label,
  submitLabel,
  busyLabel,
  icon,
  initial = '',
  onSubmit,
  onCancel,
}: {
  label: string
  submitLabel: string
  busyLabel: string
  icon: IconSvgElement
  initial?: string
  onSubmit: (name: string) => Promise<void>
  onCancel?: () => void
}) {
  const { t } = useI18n()
  const id = useId()
  const input = useRef<HTMLInputElement>(null)
  const [name, setName] = useState(initial)
  const [error, setError] = useState<MessageKey | null>(null)
  const [busy, setBusy] = useState(false)

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    if (!validGroupName(name)) {
      setError('spectators.errors.name')
      input.current?.focus()
      return
    }
    setBusy(true)
    setError(null)
    try {
      await onSubmit(name.trim())
    } catch (caught) {
      setError(groupErrorKey(caught))
      input.current?.focus()
    } finally {
      setBusy(false)
    }
  }

  return (
    <form noValidate className="flex flex-wrap items-end gap-3" onSubmit={(event) => void submit(event)}>
      <div className="min-w-56 flex-1">
        <TextField
          ref={input}
          id={`${id}-name`}
          label={label}
          value={name}
          maxLength={GROUP_NAME_MAX}
          autoComplete="off"
          error={error ? t(error) : undefined}
          onChange={(event) => {
            setName(event.target.value)
            setError(null)
          }}
        />
      </div>
      <div className="flex flex-wrap gap-2 pb-px">
        <Button type="submit" disabled={busy}>
          <Icon icon={icon} />
          {busy ? busyLabel : submitLabel}
        </Button>
        {onCancel ? (
          <Button type="button" variant="ghost" disabled={busy} onClick={onCancel}>
            {t('common.cancel')}
          </Button>
        ) : null}
      </div>
    </form>
  )
}
