import { ClipboardCopyIcon, Tick02Icon } from '@hugeicons/core-free-icons'
import { useState } from 'react'

import { Button } from '@/components/ui/button'
import { Icon } from '@/components/ui/icon'
import { useI18n } from '@/i18n/context'

// Copie dans le presse-papiers, avec résultat annoncé (aria-live).
export function CopyButton({ label, value }: { label: string; value: string }) {
  const { t } = useI18n()
  const [result, setResult] = useState<'idle' | 'copied' | 'failed'>('idle')

  async function copy() {
    try {
      await navigator.clipboard.writeText(value)
      setResult('copied')
    } catch {
      setResult('failed')
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button type="button" variant="outline" onClick={copy}>
        <Icon icon={result === 'copied' ? Tick02Icon : ClipboardCopyIcon} />
        {label}
      </Button>
      <span aria-live="polite" className="text-sm text-muted-foreground empty:hidden">
        {result === 'copied' ? t('security.copied') : result === 'failed' ? t('security.copyFailed') : null}
      </span>
    </div>
  )
}
