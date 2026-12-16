import { useId } from 'react'

import { Label } from '@/components/ui/label'
import { NativeSelect } from '@/components/ui/native-select'

export interface FilterOption {
  value: string
  label: string
}

// Section de la liste (<optgroup>) : saisons, tournois…
export interface FilterSection {
  label: string
  options: readonly FilterOption[]
}

// Filtre d'un classement : liste native libellée (clavier et lecteurs d'écran gérés par le
// navigateur). Le choix reste sur le même élément : le focus clavier ne saute pas.
export function FilterSelect({
  label,
  value,
  options,
  onChange,
  disabled,
}: {
  label: string
  value: string
  options: ReadonlyArray<FilterOption | FilterSection>
  onChange: (value: string) => void
  disabled?: boolean
}) {
  const id = useId()
  return (
    <div className="grid min-w-48 gap-1">
      <Label htmlFor={id}>{label}</Label>
      <NativeSelect id={id} value={value} disabled={disabled} onChange={(event) => onChange(event.target.value)} className="h-9">
        {options.map((entry) =>
          'options' in entry ? (
            entry.options.length > 0 ? (
              <optgroup key={entry.label} label={entry.label}>
                {entry.options.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </optgroup>
            ) : null
          ) : (
            <option key={entry.value} value={entry.value}>
              {entry.label}
            </option>
          ),
        )}
      </NativeSelect>
    </div>
  )
}
