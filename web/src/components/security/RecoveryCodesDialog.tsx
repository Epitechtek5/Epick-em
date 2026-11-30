import { Download01Icon, SecurityCheckIcon } from '@hugeicons/core-free-icons'

import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Icon } from '@/components/ui/icon'
import { useI18n } from '@/i18n/context'
import { CopyButton } from './CopyButton'

const FILE_NAME = 'epickem-recovery-codes.txt'

function download(codes: readonly string[]) {
  const url = URL.createObjectURL(new Blob([`${codes.join('\n')}\n`], { type: 'text/plain' }))
  const link = document.createElement('a')
  link.href = url
  link.download = FILE_NAME
  link.click()
  // Le navigateur lit le contenu après le clic.
  setTimeout(() => URL.revokeObjectURL(url), 0)
}

interface RecoveryCodesDialogProps {
  codes: readonly string[]
  // Les sessions du compte ont été révoquées : fermer mène à la connexion.
  signsOut: boolean
  onClose: () => void
}

// Seul affichage des codes de récupération. Échap ne ferme pas la fenêtre : les codes ne
// peuvent pas être revus, la fermeture est donc un choix explicite.
export function RecoveryCodesDialog({ codes, signsOut, onClose }: RecoveryCodesDialogProps) {
  const { t } = useI18n()

  return (
    <AlertDialog open>
      <AlertDialogContent
        className="max-h-[calc(100svh-2rem)] max-w-lg overflow-y-auto"
        onOpenAutoFocus={(event) => {
          // Sans bouton « Annuler », Radix ne place pas le focus lui-même.
          event.preventDefault()
          if (event.currentTarget instanceof HTMLElement) event.currentTarget.focus()
        }}
        onEscapeKeyDown={(event) => event.preventDefault()}
      >
        <AlertDialogHeader className="grid-cols-[auto_1fr] gap-x-3">
          <span className="row-span-2 grid size-10 place-items-center rounded-xl bg-primary/10 text-primary dark:bg-primary/25 dark:text-violet-200">
            <Icon icon={SecurityCheckIcon} size={20} />
          </span>
          <AlertDialogTitle>{t('security.recovery.title')}</AlertDialogTitle>
          <AlertDialogDescription>{t('security.recovery.description')}</AlertDialogDescription>
        </AlertDialogHeader>
        <ul aria-label={t('security.recovery.title')} className="grid grid-cols-1 gap-2 min-[26rem]:grid-cols-2">
          {codes.map((code) => (
            <li
              key={code}
              className="rounded-lg bg-primary/5 px-2 py-2 text-center font-mono text-sm font-semibold ring-1 ring-primary/20 ring-inset dark:bg-primary/15"
            >
              {code}
            </li>
          ))}
        </ul>
        <div className="flex flex-wrap gap-2">
          <CopyButton label={t('security.recovery.copy')} value={codes.join('\n')} />
          <Button type="button" variant="outline" onClick={() => download(codes)}>
            <Icon icon={Download01Icon} />
            {t('security.recovery.download')}
          </Button>
        </div>
        {signsOut ? <p className="text-sm text-muted-foreground">{t('security.recovery.signsOut')}</p> : null}
        <AlertDialogFooter>
          <Button type="button" onClick={onClose}>
            {t('security.recovery.saved')}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
