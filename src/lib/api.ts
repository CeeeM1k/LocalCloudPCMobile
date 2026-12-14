import type {
  AndroidProjectFile,
  DiscoveredDevice,
  SharedFilePublicInfo,
  SyncLogEntry,
  UserProfile,
  VaultAlbum,
  VaultFile,
  VaultFolder,
  VaultNetworkInfo,
  VaultSnapshot,
  WifiSyncSettings,
} from '../types/vault';

export async function fetchVaultSnapshot(userId?: string): Promise<VaultSnapshot> {
  const qs = userId ? `?userId=${encodeURIComponent(userId)}` : '';
  const res = await fetch(`/api/vault${qs}`);
  if (!res.ok) {
    throw new Error('Не удалось загрузить галерею.');
  }
  return (await res.json()) as VaultSnapshot;
}

export interface WebSessionInfo {
  authenticated: boolean;
  hasPassword: boolean;
  host: boolean;
}

export async function fetchWebSession(): Promise<WebSessionInfo> {
  const res = await fetch('/api/session', { cache: 'no-store' });
  if (!res.ok) throw new Error('Не удалось проверить сессию.');
  return (await res.json()) as WebSessionInfo;
}

export async function loginWeb(password: string): Promise<void> {
  const res = await fetch('/api/session/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Неверный пароль.');
  }
}

export async function logoutWeb(): Promise<void> {
  await fetch('/api/session/logout', { method: 'POST' });
}

export async function setWebPassword(password: string, currentPassword?: string): Promise<void> {
  const res = await fetch('/api/session/password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(currentPassword ? { password, currentPassword } : { password }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Не удалось сохранить пароль.');
  }
}

export async function clearWebPassword(currentPassword: string): Promise<void> {
  const res = await fetch('/api/session/password', {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ currentPassword }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Не удалось отключить пароль.');
  }
}

export async function createUser(name: string, syncFolderPath: string): Promise<{ user: UserProfile; activeUserId: string }> {
  const res = await fetch('/api/users', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, syncFolderPath }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Не удалось создать пользователя.');
  }
  return (await res.json()) as { user: UserProfile; activeUserId: string };
}

export async function updateUser(
  id: string,
  patch: { name?: string; syncFolderPath?: string },
): Promise<UserProfile> {
  const res = await fetch(`/api/users/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Не удалось обновить профиль.');
  }
  const data = (await res.json()) as { user: UserProfile };
  return data.user;
}

export async function switchActiveUser(userId: string): Promise<{ activeUserId: string; user: UserProfile }> {
  const res = await fetch('/api/users/switch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ userId }),
  });
  if (!res.ok) throw new Error('Не удалось переключить пользователя.');
  return (await res.json()) as { activeUserId: string; user: UserProfile };
}

export async function scanUserFolder(userId: string): Promise<{ imported: number; folderPath: string; note?: string }> {
  const res = await fetch(`/api/users/${encodeURIComponent(userId)}/scan-folder`, {
    method: 'POST',
  });
  if (!res.ok) throw new Error('Не удалось просканировать папку.');
  return (await res.json()) as { imported: number; folderPath: string; note?: string };
}

export async function discoverNetworkDevices(): Promise<{ devices: DiscoveredDevice[]; network: VaultNetworkInfo }> {
  const res = await fetch('/api/network/discover');
  if (!res.ok) throw new Error('Ошибка получения списка устройств.');
  return (await res.json()) as { devices: DiscoveredDevice[]; network: VaultNetworkInfo };
}

export async function scanNetworkDevices(): Promise<{ devices: DiscoveredDevice[]; network: VaultNetworkInfo }> {
  const res = await fetch('/api/network/scan', { method: 'POST' });
  if (!res.ok) throw new Error('Ошибка активного поиска в сети.');
  return (await res.json()) as { devices: DiscoveredDevice[]; network: VaultNetworkInfo };
}

export async function pingPairingDevice(userId?: string, deviceName?: string): Promise<void> {
  await fetch('/api/pair/ping', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ userId, deviceName }),
  }).catch(() => {});
}

export async function createFolder(name: string, parentId: string | null = null, userId?: string): Promise<VaultFolder> {
  const res = await fetch('/api/folders', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(userId ? { 'X-User-Id': userId } : {}),
    },
    body: JSON.stringify({ name, parentId, userId }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Не удалось создать папку.');
  }
  const data = (await res.json()) as { folder: VaultFolder };
  return data.folder;
}

export async function deleteFolder(id: string): Promise<void> {
  const res = await fetch(`/api/folders/${id}`, { method: 'DELETE' });
  if (!res.ok) {
    throw new Error('Не удалось удалить папку.');
  }
}

export async function createAlbum(name: string, fileIds: string[] = [], userId?: string): Promise<VaultAlbum> {
  const res = await fetch('/api/albums', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(userId ? { 'X-User-Id': userId } : {}),
    },
    body: JSON.stringify({ name, fileIds, userId }),
  });
  if (!res.ok) throw new Error('Не удалось создать альбом.');
  const data = (await res.json()) as { album: VaultAlbum };
  return data.album;
}

export async function updateAlbum(
  id: string,
  patch: { name?: string; addFileId?: string; removeFileId?: string },
): Promise<VaultAlbum> {
  const res = await fetch(`/api/albums/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  if (!res.ok) throw new Error('Не удалось обновить альбом.');
  const data = (await res.json()) as { album: VaultAlbum };
  return data.album;
}

export async function deleteAlbum(id: string): Promise<void> {
  const res = await fetch(`/api/albums/${id}`, { method: 'DELETE' });
  if (!res.ok) throw new Error('Не удалось удалить альбом.');
}

export function uploadFileWithProgress(
  file: File,
  folderId: string | null,
  onProgress: (percent: number) => void,
  options?: { albumId?: string | null; deviceFolder?: string; syncOrigin?: 'mobile' | 'pc'; userId?: string },
): Promise<VaultFile> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/files/upload', true);
    xhr.setRequestHeader('Content-Type', file.type || 'application/octet-stream');
    xhr.setRequestHeader('X-File-Name', encodeURIComponent(file.name));
    xhr.setRequestHeader('X-Mime-Type', file.type || 'application/octet-stream');
    if (folderId) xhr.setRequestHeader('X-Folder-Id', folderId);
    if (options?.albumId) xhr.setRequestHeader('X-Album-Id', options.albumId);
    if (options?.deviceFolder) xhr.setRequestHeader('X-Device-Folder', options.deviceFolder);
    if (options?.syncOrigin) xhr.setRequestHeader('X-Sync-Origin', options.syncOrigin);
    if (options?.userId) xhr.setRequestHeader('X-User-Id', options.userId);

    xhr.upload.onprogress = (evt) => {
      if (evt.lengthComputable) {
        onProgress(Math.round((evt.loaded / evt.total) * 100));
      }
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          const parsed = JSON.parse(xhr.responseText) as { file: VaultFile };
          resolve(parsed.file);
        } catch {
          reject(new Error('Некорректный ответ сервера.'));
        }
      } else {
        reject(new Error(`Ошибка загрузки (${xhr.status})`));
      }
    };

    xhr.onerror = () => reject(new Error('Сетевая ошибка при загрузке файла.'));
    xhr.send(file);
  });
}

export async function createNoteFile(
  name: string,
  content: string,
  folderId: string | null,
  userId?: string,
): Promise<VaultFile> {
  const res = await fetch('/api/files/note', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(userId ? { 'X-User-Id': userId } : {}),
    },
    body: JSON.stringify({ name, content, folderId, userId }),
  });
  if (!res.ok) throw new Error('Не удалось создать заметку.');
  const data = (await res.json()) as { file: VaultFile };
  return data.file;
}

export async function updateFile(
  id: string,
  patch: {
    name?: string;
    folderId?: string | null;
    albumIds?: string[];
    starred?: boolean;
    locked?: boolean;
    content?: string;
    imageDataUrl?: string;
    createShare?: boolean;
    sharePin?: string | null;
  },
): Promise<VaultFile> {
  const res = await fetch(`/api/files/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  if (!res.ok) throw new Error('Не удалось обновить файл.');
  const data = (await res.json()) as { file: VaultFile };
  return data.file;
}

export async function batchUpdateFiles(
  ids: string[],
  action: 'star' | 'unstar' | 'trash' | 'restore' | 'lock' | 'unlock' | 'sync' | 'add_to_album',
  albumId?: string,
  userId?: string,
): Promise<void> {
  const res = await fetch('/api/files/batch', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(userId ? { 'X-User-Id': userId } : {}),
    },
    body: JSON.stringify({ ids, action, albumId, userId }),
  });
  if (!res.ok) throw new Error('Ошибка групповой операции.');
}

export async function deleteFile(id: string, permanent = false): Promise<void> {
  const res = await fetch(`/api/files/${id}${permanent ? '?permanent=true' : ''}`, {
    method: 'DELETE',
  });
  if (!res.ok) throw new Error('Не удалось удалить файл.');
}

export async function restoreFile(id: string): Promise<VaultFile> {
  const res = await fetch(`/api/files/${id}/restore`, { method: 'POST' });
  if (!res.ok) throw new Error('Не удалось восстановить файл.');
  const data = (await res.json()) as { file: VaultFile };
  return data.file;
}

export async function emptyTrash(): Promise<void> {
  const res = await fetch('/api/trash/empty', { method: 'POST' });
  if (!res.ok) throw new Error('Не удалось очистить корзину.');
}

export async function updateSyncSettings(settings: Partial<WifiSyncSettings>): Promise<WifiSyncSettings> {
  const res = await fetch('/api/sync/settings', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(settings),
  });
  if (!res.ok) throw new Error('Не удалось сохранить настройки синхронизации.');
  const data = (await res.json()) as { syncSettings: WifiSyncSettings };
  return data.syncSettings;
}

export async function testPcHandshake(): Promise<{
  service: string;
  pcDeviceName: string;
  protocol: string;
  mdnsService: string;
}> {
  const res = await fetch('/api/sync/handshake');
  if (!res.ok) throw new Error('Сервер недоступен.');
  return (await res.json()) as {
    service: string;
    pcDeviceName: string;
    protocol: string;
    mdnsService: string;
  };
}

export async function runWifiSyncNow(userId?: string): Promise<{
  syncedFiles: number;
  transferredBytes: number;
  lastSyncAt: string;
  syncLogs: SyncLogEntry[];
}> {
  const qs = userId ? `?userId=${encodeURIComponent(userId)}` : '';
  const res = await fetch(`/api/sync/run${qs}`, { method: 'POST' });
  if (!res.ok) throw new Error('Ошибка синхронизации.');
  return (await res.json()) as {
    syncedFiles: number;
    transferredBytes: number;
    lastSyncAt: string;
    syncLogs: SyncLogEntry[];
  };
}

export async function setLockedFolderPin(pin: string, currentPin?: string): Promise<void> {
  const res = await fetch('/api/locked/pin', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(currentPin ? { pin, currentPin } : { pin }),
  });
  if (!res.ok) throw new Error('Не удалось установить PIN-код.');
}

export async function verifyLockedFolderPin(pin: string): Promise<boolean> {
  const res = await fetch('/api/locked/verify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pin }),
  });
  return res.ok;
}

export async function fetchSharedInfo(token: string): Promise<SharedFilePublicInfo> {
  const res = await fetch(`/api/share/${encodeURIComponent(token)}`);
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Ссылка не найдена.');
  }
  return (await res.json()) as SharedFilePublicInfo;
}

export async function verifySharePin(token: string, pin: string): Promise<boolean> {
  const res = await fetch(`/api/share/${encodeURIComponent(token)}/verify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pin }),
  });
  return res.ok;
}

export async function fetchAndroidProjectFiles(): Promise<AndroidProjectFile[]> {
  const res = await fetch('/api/android-project/files');
  if (!res.ok) throw new Error('Не удалось загрузить файлы Android-проекта.');
  const data = (await res.json()) as { files: AndroidProjectFile[] };
  return data.files;
}

export async function downloadZipArchive(url: string, filename: string): Promise<void> {
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) {
    throw new Error(`Ошибка скачивания архива (${res.status}).`);
  }
  const blob = await res.blob();
  const magic = new Uint8Array(await blob.slice(0, 2).arrayBuffer());
  if (magic[0] !== 0x50 || magic[1] !== 0x4b) {
    throw new Error('Скачанный файл не является корректным ZIP-архивом.');
  }
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(objectUrl), 10000);
}
