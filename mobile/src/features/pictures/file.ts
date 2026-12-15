import { Platform } from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import { File, Paths } from 'expo-file-system';

const MAX_BYTES = 2 * 1024 * 1024;
const formats = ['image/jpeg', 'image/png', 'image/webp'];
export async function pickImage() {
  // Android grants read access to the selected content URI. A copy in
  // Expo Go's shared cache can be outside this project's readable directory.
  const copyToCacheDirectory = Platform.OS !== 'android';
  const result = await DocumentPicker.getDocumentAsync({
    type: formats,
    multiple: false,
    copyToCacheDirectory,
  });
  if (result.canceled) return;
  const asset = result.assets[0];
  const file = new File(asset.uri);
  try {
    if ((asset.size ?? 0) > MAX_BYTES || file.size > MAX_BYTES)
      throw new Error('pictures.tooLarge');
    const bytes = await file.base64();
    if (
      (bytes.length * 3) / 4 -
        (bytes.endsWith('==') ? 2 : bytes.endsWith('=') ? 1 : 0) >
      MAX_BYTES
    )
      throw new Error('pictures.tooLarge');
    const type = bytes.startsWith('/9j/')
      ? 'image/jpeg'
      : bytes.startsWith('iVBORw0KGgo')
        ? 'image/png'
        : bytes.startsWith('UklGR') && bytes.slice(11, 16) === 'XRUJQ'
          ? 'image/webp'
          : undefined;
    if (!type) throw new Error('pictures.format');
    return { data_url: 'data:' + type + ';base64,' + bytes };
  } finally {
    // Only remove the private cache copy, never the source chosen by the user.
    if (
      copyToCacheDirectory &&
      file.exists &&
      file.uri.startsWith(Paths.cache.uri.replace(/\/$/, '') + '/')
    )
      file.delete();
  }
}
