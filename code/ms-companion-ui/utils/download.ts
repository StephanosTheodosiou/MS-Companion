import { Directory, File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { Platform } from 'react-native';

import { getDeviceValue, removeDeviceValue, setDeviceValue } from '@/utils/localDatabase';

const FOLDER_KEY = 'downloadFolder';

export interface DownloadFile {
  name: string;
  mimeType: string;
  content: string;
  encoding: 'utf8' | 'base64';
}

export type DownloadResult =
  | { kind: 'saved'; folder: string }
  | { kind: 'shared' }
  | { kind: 'downloaded' }
  | { kind: 'cancelled' };

export function folderName(uri: string): string {
  const parts = decodeURIComponent(uri)
    .split(/[/:]/)
    .filter((part) => part.length > 0);
  return parts[parts.length - 1] ?? 'the folder you chose';
}

function toBytes(base64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function downloadInBrowser(file: DownloadFile): DownloadResult {
  const data = file.encoding === 'base64' ? toBytes(file.content) : file.content;
  const url = URL.createObjectURL(new Blob([data], { type: file.mimeType }));
  const link = document.createElement('a');
  link.href = url;
  link.download = file.name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return { kind: 'downloaded' };
}

async function writeInto(folder: Directory, file: DownloadFile): Promise<DownloadResult> {
  const target = folder.createFile(file.name, file.mimeType);
  await target.write(file.content, { encoding: file.encoding });
  return { kind: 'saved', folder: folderName(folder.uri) };
}

async function pickFolder(): Promise<Directory | null> {
  try {
    const folder = await Directory.pickDirectoryAsync();
    await setDeviceValue(FOLDER_KEY, folder.uri);
    return folder;
  } catch {
    return null;
  }
}

async function saveOnAndroid(file: DownloadFile): Promise<DownloadResult> {
  const remembered = await getDeviceValue<string>(FOLDER_KEY);
  if (remembered) {
    try {
      return await writeInto(new Directory(remembered), file);
    } catch (e) {
      console.warn('The remembered download folder no longer works; asking again', e);
      await removeDeviceValue(FOLDER_KEY);
    }
  }
  const folder = await pickFolder();
  if (!folder) return { kind: 'cancelled' };
  return writeInto(folder, file);
}

async function shareFile(file: DownloadFile): Promise<DownloadResult> {
  const target = new File(Paths.cache, file.name);
  if (target.exists) target.delete();
  target.create();
  await target.write(file.content, { encoding: file.encoding });
  await Sharing.shareAsync(target.uri, {
    mimeType: file.mimeType,
    UTI: file.mimeType === 'application/pdf' ? 'com.adobe.pdf' : 'public.json',
    dialogTitle: `Save ${file.name}`,
  });
  return { kind: 'shared' };
}

export async function downloadFile(file: DownloadFile): Promise<DownloadResult> {
  if (Platform.OS === 'web') return downloadInBrowser(file);
  if (Platform.OS === 'android') {
    try {
      return await saveOnAndroid(file);
    } catch (e) {
      console.warn('Could not save into a folder; opening the share sheet instead', e);
    }
  }
  return shareFile(file);
}

export async function rememberedDownloadFolder(): Promise<string | null> {
  const uri = await getDeviceValue<string>(FOLDER_KEY);
  return uri ? folderName(uri) : null;
}

export async function forgetDownloadFolder(): Promise<void> {
  await removeDeviceValue(FOLDER_KEY);
}

export function downloadMessage(result: DownloadResult, name: string): string | null {
  if (result.kind === 'saved') return `${name} was saved to ${result.folder}.`;
  if (result.kind === 'downloaded') return `${name} was downloaded.`;
  return null;
}
