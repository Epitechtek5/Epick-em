import { useState } from 'react'
import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import type { RegistrationField } from '@/features/tournaments/types'
import { RegistrationFieldsEditor } from './RegistrationFieldsEditor'

function Form() {
  const [fields, setFields] = useState<RegistrationField[]>([])
  return <RegistrationFieldsEditor id="registration" fields={fields} onChange={setFields} invalid />
}

it('keeps edited keys, options and required flags with the right field while reordering', async () => {
  const user = userEvent.setup()
  render(<Form />)
  const add = screen.getByRole('button', { name: 'Ajouter un champ' })
  await user.click(add)
  const label = screen.getByLabelText('Libellé')
  await user.type(label, 'Plateforme')
  const key = screen.getByLabelText('Clé')
  expect(key).toHaveValue('plateforme')
  await user.clear(key)
  await user.type(key, 'platform')
  await user.type(label, ' préférée')
  expect(key).toHaveValue('platform')
  await user.selectOptions(screen.getByLabelText('Type'), 'select')
  fireEvent.change(screen.getByLabelText('Choix proposés'), { target: { value: 'PC\nConsole\n' } })
  expect(screen.getByLabelText('Choix proposés')).toHaveValue('PC\nConsole')
  await user.click(screen.getByLabelText('Obligatoire'))
  await user.click(add)
  await user.type(screen.getAllByLabelText('Libellé')[1], 'Rang')
  await user.click(screen.getByRole('button', { name: 'Monter le champ Rang' }))
  expect(within(screen.getAllByRole('listitem')[0]).getByLabelText('Clé')).toHaveValue('rang')
  await user.click(screen.getByRole('button', { name: 'Descendre le champ Rang' }))
  const first = within(screen.getAllByRole('listitem')[0])
  expect(first.getByLabelText('Obligatoire')).toBeChecked()
  expect(first.getByLabelText('Choix proposés')).toHaveValue('PC\nConsole')
  await user.selectOptions(first.getByLabelText('Type'), 'text')
  await user.selectOptions(first.getByLabelText('Type'), 'select')
  expect(first.getByLabelText('Choix proposés')).toHaveValue('')
  await user.click(screen.getByRole('button', { name: 'Retirer le champ Plateforme préférée' }))
  expect(screen.getAllByRole('listitem')).toHaveLength(1)
  expect(screen.getByLabelText('Libellé')).toHaveValue('Rang')
})
