import { Copy01Icon } from '@hugeicons/core-free-icons'
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { ApiError } from '@/lib/api/http'
import { SOLO } from '@/test/tournaments'
import { CopyTournamentDialog } from './CopyTournamentDialog'

it('validates the copy name and dates and retains input after a name conflict', async () => {
  const user = userEvent.setup()
  const onCopy = vi.fn().mockRejectedValueOnce(new ApiError(409, { error: 'tournament_name_taken' })).mockResolvedValueOnce({})
  render(<CopyTournamentDialog source={SOLO} icon={Copy01Icon} label="Dupliquer" title="Copie"
    defaultName="Copie du tournoi" idPrefix="copy" description="Copier la configuration" submitLabel="Confirmer" onCopy={onCopy} />)
  await user.click(screen.getByRole('button', { name: 'Dupliquer' }))
  const submit = () => user.click(screen.getByRole('button', { name: 'Confirmer' }))
  const name = screen.getByLabelText('Nom')
  const changeDate = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })
  await user.clear(name)
  await submit()
  expect(name).toHaveAttribute('aria-invalid', 'true')
  await user.type(name, ' Coupe ')
  changeDate('Début', '')
  await submit()
  expect(await screen.findByText('Saisissez une date et une heure valides.')).toBeVisible()
  changeDate('Début', '2027-01-03T10:00')
  changeDate('Fin', '2027-01-02T18:00')
  await submit()
  expect(await screen.findByText('La fin ne peut pas précéder le début.')).toBeVisible()
  expect(onCopy).not.toHaveBeenCalled()
  changeDate('Fin', '2027-01-03T18:00')
  await submit()
  expect(await screen.findByText('Un tournoi porte déjà ce nom pour ce jeu.')).toBeVisible()
  expect(name).toHaveValue(' Coupe ')
  await user.type(name, '2')
  await submit()
  expect(onCopy).toHaveBeenLastCalledWith({
    name: 'Coupe 2', start_date: new Date('2027-01-03T10:00').toISOString(), end_date: new Date('2027-01-03T18:00').toISOString(),
  })
  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
})
