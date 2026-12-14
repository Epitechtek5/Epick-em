import { useState } from 'react';
import { Platform, Text } from 'react-native';
import {
  render,
  screen,
  fireEvent,
  waitFor,
  act,
} from '@testing-library/react-native';
import * as DocumentPicker from 'expo-document-picker';
import { pickImage } from '@/features/pictures/file';
import {
  picturePath,
  resolvePicture,
  savePicture,
  type PictureChoice,
} from '@/features/pictures/api';
import { saveGallery } from '@/features/games/pictures';
import { Picture, PicturePicker } from '@/components/pictures/Picture';
import i18n from '@/i18n';

const mockBase64 = jest.fn();
const mockDelete = jest.fn();
jest.mock('expo-document-picker', () => ({ getDocumentAsync: jest.fn() }));
jest.mock('expo-file-system', () => ({
  Paths: { cache: { uri: 'file:///cache/' } },
  File: class {
    uri = 'file:///cache/image';
    exists = true;
    delete = mockDelete;
    size = 12;
    base64 = mockBase64;
  },
}));
const data_url = 'data:image/png;base64,iVBORw0KGgo=';
const preview = { id: '2', data_url };
function response(body?: unknown, status = body ? 200 : 204) {
  return { ok: status < 400, status, json: async () => body } as Response;
}
function select(size?: number) {
  jest.mocked(DocumentPicker.getDocumentAsync).mockResolvedValueOnce({
    canceled: false,
    assets: [
      { name: 'sample', lastModified: 0, uri: 'file:///cache/image', size },
    ],
  });
}
beforeEach(async () => {
  await i18n.changeLanguage('en');
  process.env.EXPO_PUBLIC_API_URL = 'http://localhost:8080';
  globalThis.fetch = jest.fn().mockResolvedValue(response());
});
it.each([
  ['iVBORw0KGgo=', 'png'],
  ['/9j/', 'jpeg'],
  ['UklGRiIAAABXRUJQ', 'webp'],
])(
  'reads %s from the device and sends only the image bytes',
  async (bytes, format) => {
    select();
    mockBase64.mockResolvedValueOnce(bytes);
    const picture = await pickImage();
    expect(picture).toEqual({
      data_url: 'data:image/' + format + ';base64,' + bytes,
    });
    await savePicture('key', 'teams', 'team', picture);
    expect(fetch).toHaveBeenCalledWith(
      'http://localhost:8080/pictures/teams/team',
      expect.objectContaining({ method: 'PUT', body: JSON.stringify(picture) }),
    );
  },
);
it('handles cancellation and enforces the limit on file size and actual bytes', async () => {
  jest
    .mocked(DocumentPicker.getDocumentAsync)
    .mockResolvedValueOnce({ canceled: true, assets: null });
  await expect(pickImage()).resolves.toBeUndefined();
  select(2 * 1024 * 1024 + 1);
  await expect(pickImage()).rejects.toThrow('pictures.tooLarge');
  expect(mockBase64).not.toHaveBeenCalled();
  expect(mockDelete).toHaveBeenCalledTimes(Platform.OS === 'android' ? 0 : 1);
  select(1);
  mockBase64.mockResolvedValueOnce('A'.repeat(3000000) + '==');
  await expect(pickImage()).rejects.toThrow('pictures.tooLarge');
  select();
  mockBase64.mockResolvedValueOnce('R0lGODdh');
  await expect(pickImage()).rejects.toThrow('pictures.format');
});
it('uses the Android document grant without copying or deleting the selected file', async () => {
  const platform = Platform.OS;
  try {
    Platform.OS = 'android';
    jest.mocked(DocumentPicker.getDocumentAsync).mockResolvedValueOnce({
      canceled: false,
      assets: [
        {
          name: 'photo.png',
          lastModified: 0,
          uri: 'content://com.android.providers.media.documents/document/image%3A1',
          size: 12,
        },
      ],
    });
    mockBase64.mockResolvedValueOnce('iVBORw0KGgo=');
    expect(await pickImage()).toEqual({ data_url });
    expect(DocumentPicker.getDocumentAsync).toHaveBeenCalledWith(
      expect.objectContaining({ copyToCacheDirectory: false }),
    );
    expect(mockDelete).not.toHaveBeenCalled();
  } finally {
    Platform.OS = platform;
  }
});
it('does not request untrusted paths or write unchanged choices', async () => {
  await savePicture('key', 'users', 'user', undefined);
  expect(() => picturePath('users', '../me')).toThrow();
  expect(() => picturePath('games', 'game', 10)).toThrow();
  await expect(
    resolvePicture('/pictures/users/../../me'),
  ).resolves.toBeUndefined();
  expect(fetch).not.toHaveBeenCalled();
});
function Editor() {
  const [choice, setChoice] = useState<PictureChoice>();
  return <PicturePicker kind="users" value={choice} onChange={setChoice} />;
}
it('selects and clears presets and files, keeps the selection on cancel and displays import errors', async () => {
  jest.mocked(fetch).mockResolvedValueOnce(response([preview]));
  await render(<Editor />);
  const press = async (label: string) =>
    fireEvent.press(await screen.findByLabelText(label));
  await press('Gallery');
  await press('Preset 2');
  expect(
    screen.getByLabelText('Preset 2').props.accessibilityState.selected,
  ).toBe(true);
  await press('Gallery');
  expect(screen.queryByLabelText('Preset 2')).toBeNull();
  await press('Remove picture');
  expect(screen.queryByLabelText('Image preview')).toBeNull();
  select();
  mockBase64.mockResolvedValueOnce('iVBORw0KGgo=');
  await press('Upload');
  expect((await screen.findByLabelText('Image preview')).props.source.uri).toBe(
    data_url,
  );
  jest
    .mocked(DocumentPicker.getDocumentAsync)
    .mockResolvedValueOnce({ canceled: true, assets: null });
  await press('Upload');
  expect(screen.getByLabelText('Image preview')).toBeOnTheScreen();
  select(3000000);
  await press('Upload');
  expect(
    await screen.findByText(i18n.t('pictures.tooLarge')),
  ).toBeOnTheScreen();
  jest.mocked(fetch).mockResolvedValueOnce(response({}, 500));
  await press('Gallery');
  expect(
    await screen.findByText(i18n.t('pictures.loadFailed')),
  ).toBeOnTheScreen();
});
it('loads the public route, refreshes the same record on save and uses a fallback for unreadable and missing images', async () => {
  jest.mocked(fetch).mockResolvedValueOnce(response({ data_url }));
  await render(
    <Picture
      kind="tournaments"
      id="cup"
      size={60}
      publicView
      fallback={<Text>fallback</Text>}
    />,
  );
  await waitFor(() =>
    expect(
      screen.container.queryAll((node) => node.type === 'Image')[0].props.source
        .uri,
    ).toBe(data_url),
  );
  expect(fetch).toHaveBeenCalledWith(
    'http://localhost:8080/public/pictures/tournaments/cup',
    expect.anything(),
  );
  await fireEvent(
    screen.container.queryAll((node) => node.type === 'Image')[0],
    'error',
  );
  expect(screen.getByText('fallback')).toBeOnTheScreen();
  await act(async () => savePicture('key', 'tournaments', 'cup', null));
  expect(fetch).toHaveBeenCalledTimes(3);
  expect(screen.getByText('fallback')).toBeOnTheScreen();
});
it('keeps moved images available across partial save failures and clears legacy entries explicitly', async () => {
  const original = [picturePath('games', 'g', 0), picturePath('games', 'g', 1)];
  const snapshots = new Map<string, string>();
  jest
    .mocked(fetch)
    .mockResolvedValueOnce(response({ data_url }))
    .mockResolvedValueOnce(response({}, 400));
  await expect(
    saveGallery('token', 'g', original, [original[1]], snapshots),
  ).rejects.toThrow();
  await saveGallery('token', 'g', original, [original[1]], snapshots);
  expect(fetch).toHaveBeenCalledTimes(4);
  expect(fetch).toHaveBeenLastCalledWith(
    'http://localhost:8080' + original[1],
    expect.objectContaining({ method: 'DELETE' }),
  );
  await saveGallery(
    'token',
    'g',
    ['https://example.test/legacy'],
    [],
    snapshots,
  );
  expect(fetch).toHaveBeenLastCalledWith(
    'http://localhost:8080' + original[0],
    expect.objectContaining({ method: 'DELETE' }),
  );
  await saveGallery(
    'token',
    'g',
    original,
    [original[0], { preset: '2', data_url }],
    snapshots,
  );
  expect(fetch).toHaveBeenLastCalledWith(
    'http://localhost:8080' + original[1],
    expect.objectContaining({ method: 'PUT', body: '{"preset":"2"}' }),
  );
  await expect(
    saveGallery('token', 'g', original, [original[1]], new Map()),
  ).rejects.toThrow('Missing picture');
});

it('reloads a replaced tournament picture after the catalog refreshes even if its path is unchanged', async () => {
  const replacement = data_url + 'new';
  jest
    .mocked(fetch)
    .mockResolvedValueOnce(response({ data_url }))
    .mockResolvedValueOnce(response({ data_url: replacement }));
  const previewFor = (record: object) => (
    <Picture
      publicView
      kind="tournaments"
      id="cup"
      record={record}
      size={60}
      fallback={null}
    />
  );
  const first = { id: 'cup' };
  const view = await render(previewFor(first));
  const displayed = () =>
    screen.container.queryAll((node) => node.type === 'Image')[0].props.source
      .uri;
  await waitFor(() => expect(displayed()).toBe(data_url));
  await view.rerender(previewFor(first));
  expect(fetch).toHaveBeenCalledTimes(1);
  await view.rerender(previewFor({ ...first }));
  await waitFor(() => expect(displayed()).toBe(replacement));
});
