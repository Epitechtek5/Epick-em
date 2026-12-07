import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Platform } from 'react-native';
import { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import { TournamentDateField } from '../src/components/tournaments/date-field';
import i18n from '../src/i18n';

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('@react-native-community/datetimepicker', () => ({
  __esModule: true,
  DateTimePickerAndroid: { open: jest.fn() },
  default: ({
    onValueChange,
  }: {
    onValueChange: (event: unknown, date: Date) => void;
  }) => {
    const { Button } =
      jest.requireActual<typeof import('react-native')>('react-native');
    return (
      <Button
        title="Select 15:30"
        onPress={() => onValueChange({}, new Date('2027-01-03T15:30:00Z'))}
      />
    );
  },
}));

const originalOS = Platform.OS;
const value = '2027-01-02T10:00:00Z';
beforeEach(async () => {
  await i18n.changeLanguage('en');
});
afterEach(() => {
  Platform.OS = originalOS;
});

it('keeps an iOS date edit tentative until confirmed and allows clearing an optional date', async () => {
  Platform.OS = 'ios';
  const onChange = jest.fn();
  await render(
    <TournamentDateField
      label="Registration closes"
      value={value}
      onChange={onChange}
      optional
    />,
  );
  await fireEvent.press(screen.getByLabelText('Registration closes'));
  await fireEvent.press(screen.getByText('Select 15:30'));
  await fireEvent.press(screen.getByText('Cancel'));
  expect(onChange).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByLabelText('Registration closes'));
  await fireEvent.press(screen.getByText('Select 15:30'));
  await fireEvent.press(screen.getByText('Confirm'));
  expect(onChange).toHaveBeenLastCalledWith('2027-01-03T15:30:00.000Z');
  await fireEvent.press(screen.getByText(i18n.t('tournaments.clearDate')));
  expect(onChange).toHaveBeenLastCalledWith(null);
});

it('carries the existing local time into the Android time picker and saves the completed selection', async () => {
  Platform.OS = 'android';
  const onChange = jest.fn();
  const open = jest.mocked(DateTimePickerAndroid.open);
  await render(
    <TournamentDateField
      label="Start date"
      value={value}
      onChange={onChange}
    />,
  );
  await fireEvent.press(screen.getByLabelText('Start date'));
  const day = new Date(2027, 0, 4);
  const event = { nativeEvent: { timestamp: day.getTime(), utcOffset: 0 } };
  const datePicker = open.mock.calls[0][0];
  expect(datePicker.mode).toBe('date');
  await act(() => datePicker.onValueChange!(event, day));
  const timePicker = open.mock.calls[1][0];
  expect(timePicker).toEqual(
    expect.objectContaining({ mode: 'time', is24Hour: true }),
  );
  expect(timePicker.value.getDate()).toBe(day.getDate());
  expect(timePicker.value.getHours()).toBe(new Date(value).getHours());
  expect(onChange).not.toHaveBeenCalled();
  const chosen = new Date(2027, 0, 4, 18, 45);
  await act(() => timePicker.onValueChange!(event, chosen));
  expect(onChange).toHaveBeenCalledWith(chosen.toISOString());
});

it('jumps to a distant agenda day on Android with a single native picker', async () => {
  Platform.OS = 'android';
  const onChange = jest.fn();
  const day = new Date(2028, 9, 23);
  await render(
    <TournamentDateField
      label="Choose a day"
      value={value}
      onChange={onChange}
      mode="date"
    />,
  );
  await fireEvent.press(screen.getByLabelText('Choose a day'));
  const open = jest.mocked(DateTimePickerAndroid.open);
  const event = { nativeEvent: { timestamp: day.getTime(), utcOffset: 0 } };
  await act(() => open.mock.calls[0][0].onValueChange!(event, day));
  expect(open).toHaveBeenCalledTimes(1);
  expect(onChange).toHaveBeenCalledWith(day.toISOString());
});
