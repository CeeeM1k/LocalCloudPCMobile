import type {
  AndroidProjectFile,
  SharedFilePublicInfo,
  SyncLogEntry,
  VaultAlbum,
  VaultFile,
  VaultFolder,
  VaultSnapshot,
  WifiSyncSettings,
} from '../types/vault';

export async function fetchVaultSnapshot(): Promise<VaultSnapshot> {
  const res = await fetch('/api/vault');
  if (!res.ok) {
    throw new Error('Could not load vault contents.');
  }
  return (await res.json()) as VaultSnapshot;
}

export async function createFolder(name: string, parentId: string | null = null): Promise<VaultFolder> {
  const res = await fetch('/api/folders', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, parentId }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Could not create folder.');
  }
  const data = (await res.json()) as { folder: VaultFolder };
  return data.folder;
}

export async function deleteFolder(id: string): Promise<void> {
  const res = await fetch(`/api/folders/${id}`, { method: 'DELETE' });
  if (!res.ok) {
    throw new Error('Could not delete folder.');
  }
}

export async function createAlbum(name: string, fileIds: string[] = []): Promise<VaultAlbum> {
  const res = await fetch('/api/albums', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, fileIds }),
  });
  if (!res.ok) throw new Error('Could not create album.');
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
  if (!res.ok) throw new Error('Could not update album.');
  const data = (await res.json()) as { album: VaultAlbum };
  return data.album;
}

export async function deleteAlbum(id: string): Promise<void> {
  const res = await fetch(`/api/albums/${id}`, { method: 'DELETE' });
  if (!res.ok) throw new Error('Could not delete album.');
}

export function uploadFileWithProgress(
  file: File,
  folderId: string | null,
  onProgress: (percent: number) => void,
  options?: { albumId?: string | null; deviceFolder?: string; syncOrigin?: 'mobile' | 'pc' },
): Promise<VaultFile> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/files/upload', true);
    xhr.setRequestHeader('X-File-Name', encodeURIComponent(file.name));
    xhr.setRequestHeader('X-Mime-Type', file.type || 'application/octet-stream');
    if (folderId) xhr.setRequestHeader('X-Folder-Id', folderId);
    if (options?.albumId) xhr.setRequestHeader('X-Album-Id', options.albumId);
    if (options?.deviceFolder) xhr.setRequestHeader('X-Device-Folder', options.deviceFolder);
    if (options?.syncOrigin) xhr.setRequestHeader('X-Sync-Origin', options.syncOrigin);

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
          reject(new Error('Invalid server response during upload.'));
        }
      } else {
        reject(new Error(`Upload failed (${xhr.status})`));
      }
    };

    xhr.onerror = () => reject(new Error('Network error during file upload.'));
    xhr.send(file);
  });
}

export async function createNoteFile(
  name: string,
  content: string,
  folderId: string | null,
): Promise<VaultFile> {
  const res = await fetch('/api/files/note', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, content, folderId }),
  });
  if (!res.ok) throw new Error('Could not create note.');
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
  if (!res.ok) throw new Error('Could not update file.');
  const data = (await res.json()) as { file: VaultFile };
  return data.file;
}

export async function batchUpdateFiles(
  ids: string[],
  action: 'star' | 'unstar' | 'trash' | 'restore' | 'lock' | 'unlock' | 'sync' | 'add_to_album',
  albumId?: string,
): Promise<void> {
  const res = await fetch('/api/files/batch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ids, action, albumId }),
  });
  if (!res.ok) throw new Error('Batch operation failed.');
}

export async function deleteFile(id: string, permanent = false): Promise<void> {
  const res = await fetch(`/api/files/${id}${permanent ? '?permanent=true' : ''}`, {
    method: 'DELETE',
  });
  if (!res.ok) throw new Error('Could not delete file.');
}

export async function restoreFile(id: string): Promise<VaultFile> {
  const res = await fetch(`/api/files/${id}/restore`, { method: 'POST' });
  if (!res.ok) throw new Error('Could not restore file.');
  const data = (await res.json()) as { file: VaultFile };
  return data.file;
}

export async function emptyTrash(): Promise<void> {
  const res = await fetch('/api/trash/empty', { method: 'POST' });
  if (!res.ok) throw new Error('Could not empty trash.');
}

export async function updateSyncSettings(settings: Partial<WifiSyncSettings>): Promise<WifiSyncSettings> {
  const res = await fetch('/api/sync/settings', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(settings),
  });
  if (!res.ok) throw new Error('Could not update sync settings.');
  const data = (await res.json()) as { syncSettings: WifiSyncSettings };
  return data.syncSettings;
}

async function deviceRequest<T>(url: string, method: string, body?: unknown): Promise<T> {
  const res = await fetch(url, { method, headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined });
  if (!res.ok) throw new Error('Не удалось обновить список устройств.');
  return (await res.json()) as T;
}
export async function updatePairedDevice(id: string, patch: { name?: string; folderPath?: string }): Promise<void> {
  await deviceRequest(`/api/devices/${encodeURIComponent(id)}`, 'PATCH', patch);
}
export async function removePairedDevice(id: string): Promise<void> {
  await deviceRequest(`/api/devices/${encodeURIComponent(id)}`, 'DELETE');
}

export async function testPcHandshake(targetUrl?: string): Promise<{
  service: string;
  pcDeviceName: string;
  protocol: string;
  mdnsService: string;
}> {
  const base = targetUrl && targetUrl.startsWith(window.location.origin) ? '' : '';
  const res = await fetch(`${base}/api/sync/handshake`);
  if (!res.ok) throw new Error('PC host unreachable.');
  return (await res.json()) as {
    service: string;
    pcDeviceName: string;
    protocol: string;
    mdnsService: string;
  };
}

export async function runWifiSyncNow(): Promise<{
  syncedFiles: number;
  transferredBytes: number;
  lastSyncAt: string;
  syncLogs: SyncLogEntry[];
}> {
  const res = await fetch('/api/sync/run', { method: 'POST' });
  if (!res.ok) throw new Error('Sync failed.');
  return (await res.json()) as {
    syncedFiles: number;
    transferredBytes: number;
    lastSyncAt: string;
    syncLogs: SyncLogEntry[];
  };
}

export async function setLockedFolderPin(pin: string): Promise<void> {
  const res = await fetch('/api/locked/pin', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pin }),
  });
  if (!res.ok) throw new Error('Could not set Locked Folder PIN.');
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
    throw new Error(err.error || 'Shared file not found.');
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
  if (!res.ok) throw new Error('Could not fetch Android project files.');
  const data = (await res.json()) as { files: AndroidProjectFile[] };
  return data.files;
}

export async function downloadZipArchive(url: string, filename: string): Promise<void> {
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) {
    throw new Error(`Archive download failed (${res.status}).`);
  }
  const blob = await res.blob();
  const magic = new Uint8Array(await blob.slice(0, 2).arrayBuffer());
  if (magic[0] !== 0x50 || magic[1] !== 0x4b) {
    throw new Error('Downloaded file is not a valid ZIP archive.');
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

