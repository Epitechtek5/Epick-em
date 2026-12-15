import { Cancel01Icon, Image01Icon, Upload04Icon } from '@hugeicons/core-free-icons'
import { useId, useRef, useState } from 'react'

import { Button } from '@/components/ui/button'
import { Icon } from '@/components/ui/icon'
import { listDefaults, readPicture, usePicture, type PictureChoice } from '@/features/pictures'
import { useAsyncResource } from '@/hooks/use-async-resource'
import { useI18n } from '@/i18n/context'
import { cn } from '@/lib/utils'

interface PicturePickerProps {
  source?: string | null
  choice: PictureChoice
  onChange: (choice: PictureChoice) => void
  onReading: (reading: boolean) => void
  disabled?: boolean
}

export function PicturePicker({ source, choice, onChange, onReading, disabled }: PicturePickerProps) {
  const { t } = useI18n()
  const id = useId()
  const input = useRef<HTMLInputElement>(null)
  const { state, reload } = useAsyncResource(listDefaults, [])
  const preview = usePicture(source)
  const [invalid, setInvalid] = useState(false)

  function select(next: PictureChoice) {
    setInvalid(false)
    onChange(next)
  }

  async function upload(file: File) {
    onReading(true)
    try {
      select(await readPicture(file))
    } catch {
      setInvalid(true)
    } finally {
      onReading(false)
    }
  }

  return (
    <fieldset disabled={disabled} className="grid min-w-0 gap-3 rounded-2xl border bg-muted/25 p-4">
      <legend className="px-1 text-sm font-medium">{t('pictures.label')}</legend>
      <div className="flex items-center gap-3">
        <div className="grid size-16 shrink-0 place-items-center overflow-hidden rounded-xl border bg-background text-primary">
          {preview ? <img src={preview} alt={t('pictures.preview')} referrerPolicy="no-referrer" className="size-full object-cover" />
            : <Icon icon={Image01Icon} size={26} />}
        </div>
        <div className="grid min-w-0 gap-1.5">
          <div className="flex flex-wrap gap-1">
            <input ref={input} hidden type="file" accept="image/png,image/jpeg,image/webp"
              aria-label={t('pictures.upload')} aria-describedby={id}
              onChange={(event) => {
                const file = event.target.files?.[0]
                event.target.value = ''
                if (file) void upload(file)
              }}
            />
            <Button type="button" size="sm" variant="outline" aria-describedby={id} onClick={() => input.current?.click()}>
              <Icon icon={Upload04Icon} /> {t('pictures.upload')}
            </Button>
            {source ? (
              <Button type="button" variant="ghost" size="icon" aria-label={t('pictures.remove')} onClick={() => select(null)}>
                <Icon icon={Cancel01Icon} />
              </Button>
            ) : null}
          </div>
          <p id={id} className="text-xs text-muted-foreground">{t('pictures.hint')}</p>
        </div>
      </div>
      {invalid ? <p role="alert" className="text-sm text-destructive">{t('pictures.invalid')}</p> : null}
      {state.status === 'error' ? (
        <Button type="button" variant="outline" onClick={reload}>{t('common.retry')}</Button>
      ) : null}
      {state.status === 'success' && state.data.length ? (
        <div className="flex flex-wrap gap-2">
          {state.data.map(({ id, data_url }, index) => (
            <button type="button" key={id} aria-label={t('pictures.preset', { number: index + 1 })}
              aria-pressed={choice?.preset === id || preview === data_url}
              onClick={() => select({ preset: id, data_url })}
              className={cn('size-11 cursor-pointer overflow-hidden rounded-xl transition hover:scale-105',
                'outline-offset-2 focus-visible:outline-2 aria-pressed:ring-2 aria-pressed:ring-primary aria-pressed:ring-offset-2')}
            >
              <img src={data_url} alt="" className="size-full object-cover" />
            </button>
          ))}
        </div>
      ) : null}
    </fieldset>
  )
}
