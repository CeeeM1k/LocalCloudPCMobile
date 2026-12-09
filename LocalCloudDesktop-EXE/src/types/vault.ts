export interface VaultFolder {
  id: string;
  name: string;
  parentId: string | null;
  createdAt: string;
}

export interface VaultAlbum {
  id: string;
  name: string;
  coverFileId: string | null;
  createdAt: string;
}

export type SyncState = 'synced' | 'pending' | 'local_only';

export interface VaultFile {
  id: string;
  name: string;
  folderId: string | null;
  albumIds: string[];
  deviceFolder: string;
  mimeType: string;
  size: number;
  sha256: string;
  takenAt: string;
  createdAt: string;
  updatedAt: string;
  starred: boolean;
  trashed: boolean;
  locked: boolean;
  syncState: SyncState;
  cameraMeta: string | null;
  shareToken: string | null;
  hasPin: boolean;
}

export interface SyncFolderRule {
  path: string;
  label: string;
  enabled: boolean;
}

export interface WifiSyncSettings {
  enabled: boolean;
  pcHostUrl: string;
  pcDeviceName: string;
  pairingCode: string;
  discoveryMdns: boolean;
  wifiOnly: boolean;
  allowedSsids: string[];
  chargingOnly: boolean;
  minBatteryPercent: number;
  uploadQuality: 'original' | 'storage_saver';
  conflictPolicy: 'skip_hash' | 'keep_both' | 'overwrite';
  twoWayDelete: boolean;
  syncFolders: SyncFolderRule[];
  syncRootPath: string;
  lastSyncAt: string | null;
}

export interface PairedDevice { id: string; name: string; folderPath: string; pairedAt: string; lastSeenAt: string | null; }

export interface SyncLogEntry {
  id: string;
  fileId: string;
  fileName: string;
  direction: 'mobile_to_pc' | 'pc_to_mobile';
  status: 'synced' | 'skipped' | 'queued';
  bytes: number;
  timestamp: string;
}

export interface VaultStorageStats {
  vaultUsedBytes: number;
  trashUsedBytes: number;
  totalFiles: number;
  syncedCount: number;
  pendingCount: number;
  diskFreeBytes: number | null;
  diskTotalBytes: number | null;
}

export interface VaultNetworkInfo {
  appUrl: string | null;
  lanUrls: string[];
  hostname: string;
  port: number;
  mdnsService: string;
}

export interface VaultSnapshot {
  folders: VaultFolder[];
  albums: VaultAlbum[];
  files: VaultFile[];
  stats: VaultStorageStats;
  network: VaultNetworkInfo;
  syncSettings: WifiSyncSettings;
  pairedDevices: PairedDevice[];
  syncLogs: SyncLogEntry[];
  hasLockedPin: boolean;
}

export interface SharedFilePublicInfo {
  token: string;
  name: string;
  mimeType: string;
  size: number;
  createdAt: string;
  requiresPin: boolean;
}

export interface AndroidProjectFile {
  path: string;
  content: string;
  size: number;
}
