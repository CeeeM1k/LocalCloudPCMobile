export interface UserProfile {
  id: string;
  name: string;
  syncFolderPath: string;
  avatarColor: string;
  createdAt: string;
}

export interface DiscoveredDevice {
  id: string;
  name: string;
  ip: string;
  url: string;
  platform: 'android' | 'windows' | 'web' | 'localcloud';
  userId: string | null;
  userName: string | null;
  lastSeenAt: string;
  online: boolean;
}

export interface VaultFolder {
  id: string;
  ownerId: string;
  name: string;
  parentId: string | null;
  createdAt: string;
}

export interface VaultAlbum {
  id: string;
  ownerId: string;
  name: string;
  coverFileId: string | null;
  createdAt: string;
}

export type SyncState = 'synced' | 'pending' | 'local_only';

export interface VaultFile {
  id: string;
  ownerId: string;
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
  lastSyncAt: string | null;
}

export interface SyncLogEntry {
  id: string;
  ownerId: string;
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
  users: UserProfile[];
  activeUserId: string;
  currentUser: UserProfile;
  folders: VaultFolder[];
  albums: VaultAlbum[];
  files: VaultFile[];
  stats: VaultStorageStats;
  network: VaultNetworkInfo;
  discoveredDevices: DiscoveredDevice[];
  syncSettings: WifiSyncSettings;
  syncLogs: SyncLogEntry[];
  hasLockedPin: boolean;
  authRequired?: boolean;
  authHasPassword?: boolean;
  authIsHost?: boolean;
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
