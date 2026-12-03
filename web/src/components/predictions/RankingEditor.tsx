import { Add01Icon, ArrowDown01Icon, ArrowUp01Icon, Cancel01Icon } from '@hugeicons/core-free-icons'
import { useEffect, useId, useRef, useState } from 'react'

import { Button } from '@/components/ui/button'
import { Icon } from '@/components/ui/icon'
import { useI18n } from '@/i18n/context'

// Classement pronostiqué d'une mêlée générale : les participants placés, dans l'ordre, puis ceux
// qui restent. Entièrement au clavier ; chaque changement est annoncé et le focus suit l'élément.
export function RankingEditor({
  participants,
  ranking,
  nameOf,
  disabled,
  onChange,
}: {
  participants: readonly string[]
  ranking: readonly string[]
  nameOf: (id: string) => string
  disabled?: boolean
  onChange: (ranking: string[]) => void
}) {
  const { t } = useI18n()
  const prefix = useId()
  const [announcement, setAnnouncement] = useState('')
  const focusTarget = useRef<string | null>(null)
  useEffect(() => {
    if (!focusTarget.current) return
    document.getElementById(focusTarget.current)?.focus()
    focusTarget.current = null
  })

  const remaining = participants.filter((id) => !ranking.includes(id))
  const buttonId = (id: string, action: 'up' | 'down' | 'add' | 'remove') => `${prefix}-${id}-${action}`

  function add(id: string) {
    onChange([...ranking, id])
    setAnnouncement(t('predictions.match.added', { name: nameOf(id), rank: ranking.length + 1 }))
    const following = remaining[remaining.indexOf(id) + 1] ?? remaining.find((other) => other !== id)
    focusTarget.current = following ? buttonId(following, 'add') : buttonId(id, 'remove')
  }

  function remove(id: string) {
    onChange(ranking.filter((other) => other !== id))
    setAnnouncement(t('predictions.match.removed', { name: nameOf(id) }))
    focusTarget.current = buttonId(id, 'add')
  }

  function move(index: number, delta: -1 | 1) {
    const target = index + delta
    if (target < 0 || target >= ranking.length) return
    const next = [...ranking]
    ;[next[index], next[target]] = [next[target], next[index]]
    onChange(next)
    const id = ranking[index]
    setAnnouncement(t('predictions.match.moved', { name: nameOf(id), rank: target + 1 }))
    const atEdge = delta === -1 ? target === 0 : target === ranking.length - 1
    focusTarget.current = buttonId(id, atEdge ? (delta === -1 ? 'down' : 'up') : delta === -1 ? 'up' : 'down')
  }

  return (
    <div className="grid gap-3">
      {ranking.length > 0 ? (
        <ol aria-label={t('predictions.match.rankingList')} className="grid gap-1.5">
          {ranking.map((id, index) => {
            const name = nameOf(id)
            return (
              <li key={id} className="flex items-center gap-2 rounded-lg bg-primary/5 px-3 py-1.5 ring-1 ring-primary/30">
                <span className="min-w-0 flex-1 truncate text-sm font-medium">{t('predictions.match.position', { rank: index + 1, name })}</span>
                <Button
                  id={buttonId(id, 'up')}
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t('predictions.match.up', { name })}
                  disabled={disabled || index === 0}
                  onClick={() => move(index, -1)}
                >
                  <Icon icon={ArrowUp01Icon} />
                </Button>
                <Button
                  id={buttonId(id, 'down')}
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t('predictions.match.down', { name })}
                  disabled={disabled || index === ranking.length - 1}
                  onClick={() => move(index, 1)}
                >
                  <Icon icon={ArrowDown01Icon} />
                </Button>
                <Button
                  id={buttonId(id, 'remove')}
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t('predictions.match.remove', { name })}
                  disabled={disabled}
                  onClick={() => remove(id)}
                >
                  <Icon icon={Cancel01Icon} />
                </Button>
              </li>
            )
          })}
        </ol>
      ) : null}
      {remaining.length > 0 ? (
        <ul aria-label={t('predictions.match.remaining')} className="flex flex-wrap gap-2">
          {remaining.map((id) => (
            <li key={id} className="min-w-0">
              <Button
                id={buttonId(id, 'add')}
                type="button"
                variant="outline"
                className="max-w-full"
                aria-label={t('predictions.match.add', { name: nameOf(id) })}
                disabled={disabled}
                onClick={() => add(id)}
              >
                <Icon icon={Add01Icon} />
                <span className="truncate">{nameOf(id)}</span>
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      <p role="status" className="sr-only">
        {announcement}
      </p>
    </div>
  )
}
