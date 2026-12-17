import { Add01Icon, ArrowLeft01Icon, ArrowRight01Icon } from '@hugeicons/core-free-icons'
import { useState } from 'react'

import { PicturePicker } from '@/components/PicturePicker'
import { Button } from '@/components/ui/button'
import { Icon } from '@/components/ui/icon'
import type { GalleryItem } from '@/features/games/gallery'
import { MAX_IMAGES } from '@/features/games/validation'
import { useI18n } from '@/i18n/context'
import { GameImage } from './GameImage'

interface GalleryProps {
  items: GalleryItem[]
  onChange: (items: GalleryItem[]) => void
  onReading: (busy: boolean) => void
  busy: boolean
}

export function GameGallery({ items, onChange, onReading, busy }: GalleryProps) {
  const { t } = useI18n()
  const [index, setIndex] = useState(0)
  const current = items[index]
  const number = index + 1
  const legacy = items.some((item) => typeof item === 'string' && !item.startsWith('/pictures/'))

  function move(to: number) {
    const next = [...items]
    next.splice(index, 1)
    next.splice(to, 0, current)
    setIndex(to)
    onChange(next)
  }

  return (
    <fieldset className="grid gap-3" disabled={busy}>
      <legend className="mb-1 text-sm font-medium">{t('games.images')}</legend>
      <p className="text-sm text-muted-foreground">{t('games.imagesHint')}</p>
      {legacy && <p className="text-sm font-medium text-primary">{t('pictures.legacy')}</p>}
      <div className="flex flex-wrap items-center gap-2">
        {items.map((item, i) => (
          <button type="button" key={i} aria-label={t('games.imageNumber', { number: i + 1 })}
            aria-pressed={i === index} onClick={() => setIndex(i)}
            className="cursor-pointer rounded-xl aria-pressed:ring-2 aria-pressed:ring-primary aria-pressed:ring-offset-2"
          >
            <GameImage src={typeof item === 'string' ? item : item.data_url} name="" className="size-14 rounded-xl" />
          </button>
        ))}
        {items.length > 0 && !legacy ? (
          <Button type="button" variant="outline" disabled={items.length >= MAX_IMAGES || !current}
            onClick={() => setIndex(items.length)}>
            <Icon icon={Add01Icon} /> {t('games.addImage')}
          </Button>
        ) : null}
      </div>
      {current && items.length > 1 && !legacy ? (
        <div className="flex items-center gap-2 text-sm">
          <Button type="button" size="icon" variant="outline" aria-label={t('games.moveUp', { number })}
            disabled={index === 0} onClick={() => move(index - 1)}>
            <Icon icon={ArrowLeft01Icon} />
          </Button>
          {t('games.imageNumber', { number })}
          <Button type="button" size="icon" variant="outline" aria-label={t('games.moveDown', { number })}
            disabled={index === items.length - 1} onClick={() => move(index + 1)}>
            <Icon icon={ArrowRight01Icon} />
          </Button>
        </div>
      ) : null}
      <PicturePicker
        source={typeof current === 'string' ? current : current?.data_url}
        choice={typeof current === 'string' ? undefined : current}
        onReading={onReading}
        disabled={busy}
        onChange={(choice) => {
          const next = legacy ? [] : [...items]
          next.splice(legacy ? 0 : index, 1, ...(choice ? [choice] : []))
          onChange(next)
          setIndex(Math.max(0, Math.min(index, next.length - 1)))
        }}
      />
    </fieldset>
  )
}
