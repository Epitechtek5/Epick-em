import type { IconSvgElement } from '@hugeicons/react'
import { useRef, useState } from 'react'

import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Icon } from '@/components/ui/icon'
import { useI18n } from '@/i18n/context'
import { SecondFactorForm } from './SecondFactorForm'

interface SecurityActionDialogProps {
  // Libellés déjà traduits.
  label: string
  title: string
  description: string
  icon?: IconSvgElement
  variant?: 'outline' | 'destructive'
  codeRequired: boolean
  onConfirm: (code: string) => Promise<void>
}

// Confirmation d'un changement de sécurité, avec le second facteur quand il est actif. La
// boîte reste ouverte tant que le serveur refuse le code, et ne peut pas être fermée (Annuler,
// Échap) pendant la requête : l'action ne serait pas annulée pour autant.
export function SecurityActionDialog({
  label,
  title,
  description,
  icon,
  variant = 'outline',
  codeRequired,
  onConfirm,
}: SecurityActionDialogProps) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const confirmed = useRef(false)

  return (
    <AlertDialog open={open} onOpenChange={(next) => (submitting ? undefined : setOpen(next))}>
      <Button
        type="button"
        variant={variant}
        onClick={() => {
          confirmed.current = false
          setOpen(true)
        }}
      >
        {icon ? <Icon icon={icon} /> : null}
        {label}
      </Button>
      <AlertDialogContent
        onCloseAutoFocus={(event) => {
          // La suite (codes de récupération, retour à la connexion) place elle-même le focus.
          if (confirmed.current) event.preventDefault()
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <SecondFactorForm
          submitLabel={label}
          submittingLabel={t('security.code.verifying')}
          codeRequired={codeRequired}
          variant={variant === 'destructive' ? 'destructive' : 'default'}
          onSubmittingChange={setSubmitting}
          onSubmit={async (code) => {
            await onConfirm(code)
            confirmed.current = true
            setOpen(false)
          }}
        >
          <AlertDialogCancel disabled={submitting}>{t('common.cancel')}</AlertDialogCancel>
        </SecondFactorForm>
      </AlertDialogContent>
    </AlertDialog>
  )
}
