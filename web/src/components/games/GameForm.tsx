import { GameGallery } from './GameGallery'
import type { GalleryItem } from '@/features/games/gallery'
import { useEffect, useRef, useState, type FormEvent } from 'react'

import { ErrorSummary, type ErrorSummaryItem } from '@/components/form/ErrorSummary'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { validateGame } from '@/features/games/validation'
import type { GameField, GameFieldErrors, GameValues } from '@/features/games/types'
import { useI18n, type MessageKey } from '@/i18n/context'

const EMPTY_VALUES: GameValues = { name: '', description: '' }

interface GameFormProps {
  initial?: GameValues & { images?: string[] }
  submitLabel: string
  busy: boolean
  // Erreurs renvoyées par le serveur (ex. 409 sur le nom) et message global.
  serverErrors?: Partial<Record<GameField, MessageKey>>
  formError?: MessageKey | null
  onSubmit: (values: GameValues, images: GalleryItem[]) => void
  onCancel: () => void
}

const IDS: Record<GameField, string> = {
  name: 'game-name',
  description: 'game-description',
}

export function GameForm({
  initial = EMPTY_VALUES,
  submitLabel,
  busy: submitting,
  serverErrors,
  formError,
  onSubmit,
  onCancel,
}: GameFormProps) {
  const { t } = useI18n()
  const [reading, setReading] = useState(false)
  const [images, setImages] = useState<GalleryItem[]>(initial.images ?? [])
  const busy = reading || submitting
  const summaryRef = useRef<HTMLDivElement>(null)
  const [values, setValues] = useState<GameValues>(initial)
  const [errors, setErrors] = useState<GameFieldErrors>({})
  const [focusSummary, setFocusSummary] = useState(0)

  useEffect(() => {
    if (focusSummary) summaryRef.current?.focus()
  }, [focusSummary])

  // Une erreur renvoyée par le serveur ramène le focus sur le résumé.
  useEffect(() => {
    if ((serverErrors && Object.keys(serverErrors).length > 0) || formError) {
      summaryRef.current?.focus()
    }
  }, [serverErrors, formError])

  function submit(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    const found = validateGame(values)
    setErrors(found)
    if (Object.keys(found).length > 0) {
      setFocusSummary((n) => n + 1)
      return
    }
    onSubmit(values, images)
  }

  const messages: Partial<Record<GameField, string>> = {}
  for (const field of Object.keys(IDS) as GameField[]) {
    const key = errors[field] ?? serverErrors?.[field]
    if (key) messages[field] = t(key)
  }
  const items: ErrorSummaryItem[] = [
    ...(Object.keys(IDS) as GameField[]).flatMap((field) =>
      messages[field] ? [{ fieldId: IDS[field], message: messages[field] }] : [],
    ),
    ...(formError ? [{ message: t(formError) }] : []),
  ]
  const descriptionLength = Array.from(values.description).length

  const describe = (field: GameField, extra?: string) =>
    [extra, messages[field] ? `${IDS[field]}-error` : null].filter(Boolean).join(' ') || undefined

  return (
    <form onSubmit={submit} noValidate aria-busy={busy} className="grid gap-6">
      <ErrorSummary
        ref={summaryRef}
        items={items}
        title={t('games.validation.fixErrors')}
      />
      <p className="text-sm text-muted-foreground">{t('games.formHint')}</p>

      <div className="grid gap-2">
        <Label htmlFor={IDS.name}>{t('games.name')}</Label>
        <Input
          id={IDS.name}
          value={values.name}
          required
          autoComplete="off"
          aria-invalid={messages.name ? true : undefined}
          aria-describedby={describe('name')}
          onChange={(event) => setValues({ ...values, name: event.target.value })}
        />
        {messages.name ? (
          <p id="game-name-error" className="text-sm text-destructive">
            <span className="font-medium">{t('common.error')}</span> {messages.name}
          </p>
        ) : null}
      </div>

      <div className="grid gap-2">
        <Label htmlFor={IDS.description}>{t('games.descriptionField')}</Label>
        <Textarea
          id={IDS.description}
          value={values.description}
          aria-invalid={messages.description ? true : undefined}
          aria-describedby={describe('description', 'game-description-count')}
          onChange={(event) => setValues({ ...values, description: event.target.value })}
        />
        <p id="game-description-count" className="text-sm text-muted-foreground">
          {t('games.descriptionCount', { count: descriptionLength })}
        </p>
        {messages.description ? (
          <p id="game-description-error" className="text-sm text-destructive">
            <span className="font-medium">{t('common.error')}</span> {messages.description}
          </p>
        ) : null}
      </div>

      <GameGallery items={images} onChange={setImages} onReading={setReading} busy={busy} />

      <div className="flex flex-wrap gap-3">
        <Button type="submit" disabled={busy}>
          {busy ? t('games.saving') : submitLabel}
        </Button>
        <Button type="button" variant="outline" onClick={onCancel}>
          {t('common.cancel')}
        </Button>
      </div>
    </form>
  )
}
