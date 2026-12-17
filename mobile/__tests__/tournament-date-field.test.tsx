import { fireEvent, render, screen } from '@testing-library/react-native';
import { TournamentDateField } from '../src/components/tournaments/date-field';
import i18n from '../src/i18n';

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

beforeEach(async () => {
  await i18n.changeLanguage('en');
});

const date = new Date(2027, 0, 2, 10, 0).toISOString();

it('selects a calendar day and local time, committing only on confirmation', async () => {
  const onChange = jest.fn();
  await render(
    <TournamentDateField label="Start date" value={date} onChange={onChange} />,
  );
  await fireEvent.press(screen.getByLabelText('Start date'));
  await fireEvent.press(screen.getByLabelText('Next month'));
  expect(screen.getByText('February 2027')).toBeOnTheScreen();
  await fireEvent.press(screen.getByLabelText('Previous month'));
  await fireEvent.press(
    screen.getByRole('button', { name: 'Sunday, January 3, 2027' }),
  );
  await fireEvent.changeText(screen.getByLabelText('Time (HH:MM)'), '15:30');
  expect(onChange).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByText('Confirm'));
  expect(onChange).toHaveBeenCalledWith(
    new Date(2027, 0, 3, 15, 30).toISOString(),
  );
});

it('keeps impossible dates in the dialog and lets the user cancel or clear a value', async () => {
  const onChange = jest.fn();
  await render(
    <TournamentDateField
      label="Deadline"
      value={date}
      onChange={onChange}
      optional
    />,
  );
  await fireEvent.press(screen.getByLabelText('Deadline'));
  await fireEvent.changeText(screen.getByLabelText('YYYY-MM-DD'), '2027-02-29');
  await fireEvent.press(screen.getByText('Confirm'));
  expect(screen.getByRole('alert')).toHaveTextContent(
    'This local date or time is invalid.',
  );
  await fireEvent.press(screen.getByText('Cancel'));
  expect(onChange).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByText(i18n.t('tournaments.clearDate')));
  expect(onChange).toHaveBeenCalledWith(null);
});

it('jumps to a distant date without asking for a time', async () => {
  const onChange = jest.fn();
  await render(
    <TournamentDateField
      label="Choose a day"
      value={date}
      onChange={onChange}
      mode="date"
    />,
  );
  await fireEvent.press(screen.getByLabelText('Choose a day'));
  await fireEvent.changeText(screen.getByLabelText('YYYY-MM-DD'), '2028-10-23');
  expect(screen.getByText('October 2028')).toBeOnTheScreen();
  expect(screen.queryByLabelText('Time (HH:MM)')).toBeNull();
  await fireEvent.press(screen.getByText('Confirm'));
  expect(onChange).toHaveBeenCalledWith(
    new Date(2028, 9, 23, 12).toISOString(),
  );
});

it('keeps a locked date visible and prevents editing or clearing it', async () => {
  const onChange = jest.fn();
  await render(
    <TournamentDateField
      label="Check-in"
      value={date}
      onChange={onChange}
      optional
      disabled
    />,
  );
  expect(screen.getByLabelText('Check-in')).toBeDisabled();
  expect(screen.queryByText(i18n.t('tournaments.clearDate'))).toBeNull();
  expect(onChange).not.toHaveBeenCalled();
});
