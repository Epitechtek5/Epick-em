import { CloudDownloadIcon, LinkSquare01Icon } from '@hugeicons/core-free-icons'

import { Icon } from '@/components/ui/icon'
import { safeSourceUrl } from '@/features/external/format'
import { useI18n } from '@/i18n/context'
import { cn } from '@/lib/utils'

// Pastille « importé depuis … » : le nom de la source vient du serveur.
export function SourceBadge({ name, className }: { name: string; className?: string }) {
  const { t } = useI18n()
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full bg-sky-100 px-2.5 py-0.5 text-xs font-semibold text-sky-900 ring-1 ring-sky-500/30 ring-inset dark:bg-sky-500/20 dark:text-sky-100',
        className,
      )}
    >
      <Icon icon={CloudDownloadIcon} size={14} />
      {t('external.badge', { source: name })}
    </span>
  )
}

// Lien vers la page d'origine, dans un nouvel onglet ; rien si l'adresse n'est pas sûre.
export function SourceLink({ url, label, className }: { url: string | null | undefined; label: string; className?: string }) {
  const { t } = useI18n()
  const href = safeSourceUrl(url)
  if (!href) return null
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className={cn('inline-flex items-center gap-1 font-medium text-primary underline underline-offset-4 dark:text-violet-300', className)}
    >
      {label}
      <Icon icon={LinkSquare01Icon} size={14} />
      <span className="sr-only">{t('external.newTab')}</span>
    </a>
  )
}
