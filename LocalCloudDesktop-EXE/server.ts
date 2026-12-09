import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import dotenv from 'dotenv';
import express from 'express';
import type { Request, Response } from 'express';

dotenv.config();

interface StoredFolder {
  id: string;
  name: string;
  parentId: string | null;
  createdAt: string;
}

interface StoredAlbum {
  id: string;
  name: string;
  coverFileId: string | null;
  createdAt: string;
}

type SyncState = 'synced' | 'pending' | 'local_only';

interface StoredFile {
  id: string;
  name: string;
  folderId: string | null;
  albumIds: string[];
  deviceFolder: string;
  mimeType: string;
  size: number;
  sha256: string;
  diskName: string;
  takenAt: string;
  createdAt: string;
  updatedAt: string;
  starred: boolean;
  trashed: boolean;
  locked: boolean;
  syncState: SyncState;
  cameraMeta: string | null;
  shareToken: string | null;
  sharePinHash: string | null;
}

interface SyncFolderRule {
  path: string;
  label: string;
  enabled: boolean;
}

interface WifiSyncSettings {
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

interface SyncLogEntry {
  id: string;
  fileId: string;
  fileName: string;
  direction: 'mobile_to_pc' | 'pc_to_mobile';
  status: 'synced' | 'skipped' | 'queued';
  bytes: number;
  timestamp: string;
}

interface VaultDatabase {
  schemaVersion: number;
  folders: StoredFolder[];
  albums: StoredAlbum[];
  files: StoredFile[];
  syncSettings: WifiSyncSettings;
  syncLogs: SyncLogEntry[];
  lockedPinHash: string | null;
}

const PORT = Number(process.env.PORT) || 3000;
const APP_ROOT = process.env.LOCALCLOUD_APP_ROOT
  ? path.resolve(process.env.LOCALCLOUD_APP_ROOT)
  : process.cwd();
const VAULT_ROOT = process.env.LOCALCLOUD_DATA_DIR
  ? path.resolve(process.env.LOCALCLOUD_DATA_DIR)
  : path.resolve(process.cwd(), 'vault-data');
const FILES_DIR = path.join(VAULT_ROOT, 'files');
const INDEX_PATH = path.join(VAULT_ROOT, 'index.json');
const ANDROID_DIR = path.resolve(APP_ROOT, 'android');
const DESKTOP_DIR = path.resolve(APP_ROOT, 'desktop');
const CI_DIR = path.resolve(APP_ROOT, '.github');
const sseClients = new Set<Response>();

function broadcastSyncEvent(reason = 'vault_updated'): void {
  const payload = JSON.stringify({ reason, timestamp: new Date().toISOString() });
  for (const client of sseClients) {
    try {
      client.write(`event: vault_updated\ndata: ${payload}\n\n`);
    } catch {
      sseClients.delete(client);
    }
  }
}

function ensureDir(dirPath: string): void {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
  }
}

function sanitizeFileName(raw: string): string {
  const cleaned = raw
    .replace(/[\r\n\0]/g, '')
    .replace(/[\\/]+/g, '-')
    .trim();
  return cleaned.length > 0 ? cleaned.slice(0, 180) : 'untitled-file';
}

function sanitizeFolderName(raw: string): string {
  const cleaned = raw
    .replace(/[\r\n\0]/g, '')
    .replace(/[\\/]+/g, ' ')
    .trim();
  return cleaned.length > 0 ? cleaned.slice(0, 80) : 'New Collection';
}

function hashPin(pin: string): string {
  return crypto.createHash('sha256').update(`localcloud:${pin}`).digest('hex');
}

function sha256Buffer(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function getSafeExtension(fileName: string, mimeType: string): string {
  const ext = path.extname(fileName).replace(/[^a-zA-Z0-9.]/g, '').slice(0, 12);
  if (ext.startsWith('.') && ext.length > 1) {
    return ext.toLowerCase();
  }
  if (mimeType.startsWith('image/jpeg')) return '.jpg';
  if (mimeType.startsWith('image/png')) return '.png';
  if (mimeType.startsWith('image/webp')) return '.webp';
  if (mimeType === 'application/pdf') return '.pdf';
  if (mimeType === 'text/markdown') return '.md';
  if (mimeType.startsWith('text/')) return '.txt';
  return '.bin';
}

function defaultSyncSettings(): WifiSyncSettings {
  const lan = getNetworkInfo();
  return {
    enabled: true,
    pcHostUrl: lan.lanUrls[0] || lan.appUrl || `http://192.168.1.42:${PORT}`,
    pcDeviceName: `${os.hostname()} (localcloud)`,
    pairingCode: '482910',
    discoveryMdns: true,
    wifiOnly: true,
    allowedSsids: ['Home-WiFi-5G'],
    chargingOnly: false,
    minBatteryPercent: 20,
    uploadQuality: 'original',
    conflictPolicy: 'skip_hash',
    twoWayDelete: false,
    syncFolders: [
      { path: 'DCIM/Camera', label: 'Camera', enabled: true },
      { path: 'Pictures/Screenshots', label: 'Screenshots', enabled: true },
      { path: 'Movies/ScreenRecordings', label: 'Screen Recordings', enabled: false },
      { path: 'Download', label: 'Downloads', enabled: false },
    ],
    lastSyncAt: new Date().toISOString(),
  };
}

function readDb(): VaultDatabase {
  ensureDir(VAULT_ROOT);
  ensureDir(FILES_DIR);
  if (!fs.existsSync(INDEX_PATH)) {
    const seeded = seedInitialVault();
    writeDb(seeded);
    return seeded;
  }
  try {
    const raw = fs.readFileSync(INDEX_PATH, 'utf8');
    const parsed = JSON.parse(raw) as Partial<VaultDatabase>;
    if (!parsed.schemaVersion || parsed.schemaVersion < 2) {
      throw new Error(`Unsupported vault schema version: ${parsed.schemaVersion ?? 'missing'}`);
    }
    return parsed as VaultDatabase;
  } catch (error) {
    const backupPath = `${INDEX_PATH}.corrupt-${Date.now()}.bak`;
    try {
      fs.copyFileSync(INDEX_PATH, backupPath, fs.constants.COPYFILE_EXCL);
    } catch {
      // Keep the original file in place and fail safely if it cannot be backed up.
    }
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`Vault index is unreadable or unsupported (${reason}). Original data was preserved at ${backupPath}; restore it or move it aside before restarting.`);
  }
}

function writeDb(db: VaultDatabase): void {
  ensureDir(VAULT_ROOT);
  const tempPath = `${INDEX_PATH}.tmp`;
  fs.writeFileSync(tempPath, JSON.stringify(db, null, 2), 'utf8');
  fs.renameSync(tempPath, INDEX_PATH);
  broadcastSyncEvent('vault_updated');
}

function seedInitialVault(): VaultDatabase {
  const now = Date.now();
  const folderCamera: StoredFolder = {
    id: 'fld-camera',
    name: 'Camera Roll',
    parentId: null,
    createdAt: new Date(now - 86400000 * 14).toISOString(),
  };
  const folderDocs: StoredFolder = {
    id: 'fld-docs',
    name: 'Documents',
    parentId: null,
    createdAt: new Date(now - 86400000 * 10).toISOString(),
  };
  const folderNotes: StoredFolder = {
    id: 'fld-notes',
    name: 'Notes',
    parentId: null,
    createdAt: new Date(now - 86400000 * 7).toISOString(),
  };

  const albumTravel: StoredAlbum = {
    id: 'alb-travel',
    name: 'Trips & Landscapes',
    coverFileId: null,
    createdAt: new Date(now - 86400000 * 6).toISOString(),
  };
  const albumStudio: StoredAlbum = {
    id: 'alb-studio',
    name: 'Architecture & Daily',
    coverFileId: null,
    createdAt: new Date(now - 86400000 * 4).toISOString(),
  };

  const files: StoredFile[] = [];
  const syncLogs: SyncLogEntry[] = [];

  const starterImages: Array<{
    src: string;
    name: string;
    offsetMs: number;
    starred: boolean;
    albumIds: string[];
    deviceFolder: string;
    syncState: SyncState;
    cameraMeta: string;
  }> = [
    {
      src: 'vault_sample_cafe_1796731650096.jpg',
      name: 'IMG_20261208_084210.jpg',
      offsetMs: 3600000 * 2,
      starred: true,
      albumIds: [albumStudio.id],
      deviceFolder: 'DCIM/Camera',
      syncState: 'pending',
      cameraMeta: 'Pixel 8 Pro · f/1.7 · 1/240s · ISO 64',
    },
    {
      src: 'vault_sample_mountain_1796731440560.jpg',
      name: 'IMG_20261208_061500.jpg',
      offsetMs: 3600000 * 5,
      starred: true,
      albumIds: [albumTravel.id],
      deviceFolder: 'DCIM/Camera',
      syncState: 'synced',
      cameraMeta: 'Pixel 8 Pro · f/1.7 · 1/1200s · ISO 50',
    },
    {
      src: 'vault_sample_nightstreet_1796731652386.jpg',
      name: 'IMG_20261207_214819.jpg',
      offsetMs: 86400000 + 3600000 * 4,
      starred: true,
      albumIds: [albumTravel.id],
      deviceFolder: 'DCIM/Camera',
      syncState: 'synced',
      cameraMeta: 'Pixel 8 Pro · Night Sight · f/1.7 · 1/15s',
    },
    {
      src: 'vault_sample_architecture_1796731442476.jpg',
      name: 'IMG_20261207_141205.jpg',
      offsetMs: 86400000 + 3600000 * 10,
      starred: false,
      albumIds: [albumStudio.id],
      deviceFolder: 'DCIM/Camera',
      syncState: 'synced',
      cameraMeta: 'Pixel 8 Pro · 24mm · f/1.7 · ISO 100',
    },
    {
      src: 'vault_sample_coastal_1796731442997.jpg',
      name: 'IMG_20261204_173922.jpg',
      offsetMs: 86400000 * 4,
      starred: true,
      albumIds: [albumTravel.id],
      deviceFolder: 'DCIM/Camera',
      syncState: 'synced',
      cameraMeta: 'Pixel 8 Pro · 50mm · f/2.8 · ISO 200',
    },
    {
      src: 'vault_sample_botanical_1796731442565.jpg',
      name: 'IMG_20261204_092014.jpg',
      offsetMs: 86400000 * 4 + 3600000 * 6,
      starred: false,
      albumIds: [albumStudio.id],
      deviceFolder: 'Pictures/Screenshots',
      syncState: 'synced',
      cameraMeta: 'Pixel 8 Pro · Macro · f/2.2 · ISO 125',
    },
  ];

  for (const item of starterImages) {
    const sourcePath = path.resolve(APP_ROOT, 'src', 'assets', 'images', item.src);
    if (fs.existsSync(sourcePath)) {
      const id = `fil-${crypto.randomUUID().slice(0, 8)}`;
      const diskName = `${id}.jpg`;
      const destPath = path.join(FILES_DIR, diskName);
      const buf = fs.readFileSync(sourcePath);
      fs.writeFileSync(destPath, buf);
      const ts = new Date(now - item.offsetMs).toISOString();
      files.push({
        id,
        name: item.name,
        folderId: folderCamera.id,
        albumIds: item.albumIds,
        deviceFolder: item.deviceFolder,
        mimeType: 'image/jpeg',
        size: buf.length,
        sha256: sha256Buffer(buf),
        diskName,
        takenAt: ts,
        createdAt: ts,
        updatedAt: ts,
        starred: item.starred,
        trashed: false,
        locked: false,
        syncState: item.syncState,
        cameraMeta: item.cameraMeta,
        shareToken: null,
        sharePinHash: null,
      });

      if (item.albumIds.includes(albumTravel.id) && !albumTravel.coverFileId) {
        albumTravel.coverFileId = id;
      }
      if (item.albumIds.includes(albumStudio.id) && !albumStudio.coverFileId) {
        albumStudio.coverFileId = id;
      }

      if (item.syncState === 'synced') {
        syncLogs.push({
          id: `log-${crypto.randomUUID().slice(0, 8)}`,
          fileId: id,
          fileName: item.name,
          direction: 'mobile_to_pc',
          status: 'synced',
          bytes: buf.length,
          timestamp: ts,
        });
      }
    }
  }

  const syncGuide = `# LocalCloud Wi-Fi Sync Protocol

Mobile companion synced with your desktop **localcloud** host over local Wi-Fi.

## How Active Sync Works
1. **mDNS Discovery**: Android app listens on \`_localcloud._tcp.local.\` or pairs via QR code.
2. **SHA-256 Deduplication**: Before uploading, mobile compares file hashes against \`GET /api/sync/manifest\`.
3. **Unmetered Wi-Fi WorkManager**: Background sync respects charging rules, allowed SSIDs, and original-quality preferences.
`;

  const guideBuf = Buffer.from(syncGuide, 'utf8');
  const guideId = `fil-${crypto.randomUUID().slice(0, 8)}`;
  const guideDisk = `${guideId}.md`;
  fs.writeFileSync(path.join(FILES_DIR, guideDisk), guideBuf);
  const guideTs = new Date(now - 86400000 * 2).toISOString();
  files.push({
    id: guideId,
    name: 'LocalCloud Wi-Fi Sync Spec.md',
    folderId: folderDocs.id,
    albumIds: [],
    deviceFolder: 'Download',
    mimeType: 'text/markdown',
    size: guideBuf.length,
    sha256: sha256Buffer(guideBuf),
    diskName: guideDisk,
    takenAt: guideTs,
    createdAt: guideTs,
    updatedAt: guideTs,
    starred: false,
    trashed: false,
    locked: false,
    syncState: 'synced',
    cameraMeta: null,
    shareToken: null,
    sharePinHash: null,
  });

  return {
    schemaVersion: 2,
    folders: [folderCamera, folderDocs, folderNotes],
    albums: [albumTravel, albumStudio],
    files,
    syncSettings: defaultSyncSettings(),
    syncLogs: syncLogs.slice(0, 30),
    lockedPinHash: null,
  };
}

function getNetworkInfo() {
  const interfaces = os.networkInterfaces();
  const lanUrls: string[] = [];
  for (const netList of Object.values(interfaces)) {
    if (!netList) continue;
    for (const iface of netList) {
      if (iface.family === 'IPv4' && !iface.internal) {
        lanUrls.push(`http://${iface.address}:${PORT}`);
      }
    }
  }
  const appUrl =
    process.env.APP_URL && process.env.APP_URL !== 'MY_APP_URL' ? process.env.APP_URL : null;

  return {
    appUrl,
    lanUrls,
    hostname: os.hostname(),
    port: PORT,
    mdnsService: '_localcloud._tcp.local.',
  };
}

function getStorageStats(db: VaultDatabase) {
  let vaultUsedBytes = 0;
  let trashUsedBytes = 0;
  let totalFiles = 0;
  let syncedCount = 0;
  let pendingCount = 0;

  for (const f of db.files) {
    if (f.trashed) {
      trashUsedBytes += f.size;
    } else {
      vaultUsedBytes += f.size;
      totalFiles += 1;
      if (f.syncState === 'synced') syncedCount += 1;
      else pendingCount += 1;
    }
  }

  let diskFreeBytes: number | null = null;
  let diskTotalBytes: number | null = null;
  try {
    const stats = fs.statfsSync(VAULT_ROOT);
    diskFreeBytes = stats.bavail * stats.bsize;
    diskTotalBytes = stats.blocks * stats.bsize;
  } catch {
    // Ignore when statfsSync unavailable
  }

  return {
    vaultUsedBytes,
    trashUsedBytes,
    totalFiles,
    syncedCount,
    pendingCount,
    diskFreeBytes,
    diskTotalBytes,
  };
}

function toPublicFile(file: StoredFile) {
  return {
    id: file.id,
    name: file.name,
    folderId: file.folderId,
    albumIds: file.albumIds || [],
    deviceFolder: file.deviceFolder || 'DCIM/Camera',
    mimeType: file.mimeType,
    size: file.size,
    sha256: file.sha256,
    takenAt: file.takenAt || file.createdAt,
    createdAt: file.createdAt,
    updatedAt: file.updatedAt,
    starred: file.starred,
    trashed: file.trashed,
    locked: Boolean(file.locked),
    syncState: file.syncState || 'synced',
    cameraMeta: file.cameraMeta || null,
    shareToken: file.shareToken,
    hasPin: Boolean(file.sharePinHash),
  };
}

function collectAndroidFiles(dir: string, baseDir: string): Array<{ path: string; content: string; size: number }> {
  if (!fs.existsSync(dir)) return [];
  const results: Array<{ path: string; content: string; size: number }> = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectAndroidFiles(full, baseDir));
    } else if (entry.isFile()) {
      const rel = path.relative(baseDir, full).replace(/\\/g, '/');
      const content = fs.readFileSync(full, 'utf8');
      results.push({ path: rel, content, size: Buffer.byteLength(content, 'utf8') });
    }
  }
  return results.sort((a, b) => a.path.localeCompare(b.path));
}

function collectZipEntries(
  dir: string,
  baseDir: string,
  zipPrefix: string,
): Array<{ name: string; data: Buffer }> {
  if (!fs.existsSync(dir)) return [];
  const results: Array<{ name: string; data: Buffer }> = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist-exe' || entry.name === 'build') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectZipEntries(full, baseDir, zipPrefix));
    } else if (entry.isFile()) {
      const rel = path.relative(baseDir, full).replace(/\\/g, '/');
      results.push({ name: `${zipPrefix}/${rel}`, data: fs.readFileSync(full) });
    }
  }
  return results;
}

// Pure Node CRC32 + Store ZIP archive builder (zero external dependencies)
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function getDosDateTime(date = new Date()): { dosTime: number; dosDate: number } {
  const year = Math.max(1980, Math.min(2107, date.getFullYear()));
  const month = date.getMonth() + 1; // 1..12
  const day = date.getDate(); // 1..31
  const hours = date.getHours();
  const minutes = date.getMinutes();
  const seconds = Math.floor(date.getSeconds() / 2);
  const dosTime = (hours << 11) | (minutes << 5) | seconds;
  const dosDate = ((year - 1980) << 9) | (month << 5) | day;
  return { dosTime, dosDate };
}

function buildZipBuffer(entries: Array<{ name: string; data: Buffer }>): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  const seen = new Set<string>();
  const { dosTime, dosDate } = getDosDateTime();
  let offset = 0;
  let count = 0;

  for (const entry of entries) {
    const cleanName = entry.name.replace(/\\/g, '/').replace(/^\/+/, '');
    if (!cleanName || seen.has(cleanName)) continue;
    seen.add(cleanName);
    count += 1;

    const nameBuf = Buffer.from(cleanName, 'utf8');
    const isAscii = /^[\x20-\x7e]*$/.test(cleanName);
    const flags = isAscii ? 0 : 0x0800;
    const crc = crc32(entry.data);
    const uncompressedSize = entry.data.length;

    const deflated = entry.data.length > 0 ? zlib.deflateRawSync(entry.data, { level: 6 }) : entry.data;
    const useDeflate = deflated.length < uncompressedSize;
    const payload = useDeflate ? deflated : entry.data;
    const method = useDeflate ? 8 : 0;
    const versionNeeded = useDeflate ? 20 : 10;
    const compressedSize = payload.length;

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(versionNeeded, 4);
    localHeader.writeUInt16LE(flags, 6);
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(compressedSize, 18);
    localHeader.writeUInt32LE(uncompressedSize, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, payload);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(0x0014, 4); // MS-DOS/Windows compatible PKZIP 2.0
    centralHeader.writeUInt16LE(versionNeeded, 6);
    centralHeader.writeUInt16LE(flags, 8);
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(dosTime, 12);
    centralHeader.writeUInt16LE(dosDate, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(compressedSize, 20);
    centralHeader.writeUInt32LE(uncompressedSize, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0x00000020, 38); // FILE_ATTRIBUTE_ARCHIVE
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compressedSize;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(count, 8);
  eocd.writeUInt16LE(count, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDir, eocd]);
}

async function startServer() {
  readDb();

  const app = express();

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ status: 'ok', service: 'localcloud' });
  });

  app.get('/api/vault', (_req: Request, res: Response) => {
    const db = readDb();
    res.json({
      folders: db.folders,
      albums: db.albums,
      files: db.files.map(toPublicFile),
      stats: getStorageStats(db),
      network: getNetworkInfo(),
      syncSettings: { ...db.syncSettings, pairingCode: undefined },
      syncLogs: db.syncLogs,
      hasLockedPin: Boolean(db.lockedPinHash),
    });
  });

  // --- Wi-Fi Sync Protocol Endpoints (localcloud PC host compatible) ---
  app.get('/api/sync/events', (req: Request, res: Response) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();
    res.write(`event: connected\ndata: ${JSON.stringify({ status: 'listening' })}\n\n`);
    sseClients.add(res);
    const keepAlive = setInterval(() => {
      try {
        res.write(': keepalive\n\n');
      } catch {
        clearInterval(keepAlive);
        sseClients.delete(res);
      }
    }, 25000);
    req.on('close', () => {
      clearInterval(keepAlive);
      sseClients.delete(res);
    });
  });

  app.get('/api/sync/handshake', (_req: Request, res: Response) => {
    const db = readDb();
    const network = getNetworkInfo();
    res.json({
      service: 'localcloud',
      protocol: 'wifi-sync-v2',
      pcDeviceName: db.syncSettings.pcDeviceName,
      mdnsService: network.mdnsService,
      lanUrls: network.lanUrls,
      port: network.port,
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/api/sync/manifest', (_req: Request, res: Response) => {
    const db = readDb();
    res.json({
      files: db.files
        .filter((f) => !f.trashed)
        .map((f) => ({
          id: f.id,
          name: f.name,
          sha256: f.sha256,
          size: f.size,
          takenAt: f.takenAt,
          deviceFolder: f.deviceFolder,
        })),
    });
  });

  app.get('/api/sync/settings', (_req: Request, res: Response) => {
    const db = readDb();
    res.json({ syncSettings: { ...db.syncSettings, pairingCode: undefined } });
  });

  app.put('/api/sync/settings', express.json(), (req: Request, res: Response) => {
    const db = readDb();
    const incoming = req.body as Partial<WifiSyncSettings>;
    db.syncSettings = {
      ...db.syncSettings,
      ...incoming,
      syncFolders: Array.isArray(incoming.syncFolders)
        ? incoming.syncFolders
        : db.syncSettings.syncFolders,
      allowedSsids: Array.isArray(incoming.allowedSsids)
        ? incoming.allowedSsids
        : db.syncSettings.allowedSsids,
    };
    writeDb(db);
    res.json({ syncSettings: db.syncSettings });
  });

  app.post('/api/sync/run', (_req: Request, res: Response) => {
    const db = readDb();
    const now = new Date().toISOString();
    let syncedFiles = 0;
    let transferredBytes = 0;

    for (const file of db.files) {
      if (!file.trashed && file.syncState !== 'synced') {
        file.syncState = 'synced';
        file.updatedAt = now;
        syncedFiles += 1;
        transferredBytes += file.size;
        db.syncLogs.unshift({
          id: `log-${crypto.randomUUID().slice(0, 8)}`,
          fileId: file.id,
          fileName: file.name,
          direction: 'mobile_to_pc',
          status: 'synced',
          bytes: file.size,
          timestamp: now,
        });
      }
    }

    db.syncSettings.lastSyncAt = now;
    db.syncLogs = db.syncLogs.slice(0, 40);
    writeDb(db);
    res.json({
      syncedFiles,
      transferredBytes,
      lastSyncAt: now,
      syncLogs: db.syncLogs,
    });
  });

  // --- Albums CRUD ---
  app.post('/api/albums', express.json(), (req: Request, res: Response) => {
    const name = typeof req.body?.name === 'string' ? sanitizeFolderName(req.body.name) : '';
    const fileIds = Array.isArray(req.body?.fileIds) ? (req.body.fileIds as string[]) : [];
    if (!name) {
      res.status(400).json({ error: 'Album name is required.' });
      return;
    }
    const db = readDb();
    const album: StoredAlbum = {
      id: `alb-${crypto.randomUUID().slice(0, 8)}`,
      name,
      coverFileId: fileIds[0] || null,
      createdAt: new Date().toISOString(),
    };
    db.albums.push(album);
    for (const file of db.files) {
      if (fileIds.includes(file.id) && !file.albumIds.includes(album.id)) {
        file.albumIds.push(album.id);
      }
    }
    writeDb(db);
    res.status(201).json({ album });
  });

  app.patch('/api/albums/:id', express.json(), (req: Request, res: Response) => {
    const db = readDb();
    const album = db.albums.find((a) => a.id === req.params.id);
    if (!album) {
      res.status(404).json({ error: 'Album not found.' });
      return;
    }
    if (typeof req.body?.name === 'string') {
      album.name = sanitizeFolderName(req.body.name);
    }
    if (typeof req.body?.addFileId === 'string') {
      const f = db.files.find((item) => item.id === req.body.addFileId);
      if (f && !f.albumIds.includes(album.id)) {
        f.albumIds.push(album.id);
        if (!album.coverFileId) album.coverFileId = f.id;
      }
    }
    if (typeof req.body?.removeFileId === 'string') {
      const f = db.files.find((item) => item.id === req.body.removeFileId);
      if (f) {
        f.albumIds = f.albumIds.filter((id) => id !== album.id);
      }
    }
    writeDb(db);
    res.json({ album });
  });

  app.delete('/api/albums/:id', (req: Request, res: Response) => {
    const db = readDb();
    const idx = db.albums.findIndex((a) => a.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Album not found.' });
      return;
    }
    const [removed] = db.albums.splice(idx, 1);
    for (const f of db.files) {
      f.albumIds = f.albumIds.filter((id) => id !== removed.id);
    }
    writeDb(db);
    res.json({ ok: true });
  });

  // --- Locked Folder PIN ---
  app.post('/api/locked/pin', express.json(), (req: Request, res: Response) => {
    const db = readDb();
    const pin = typeof req.body?.pin === 'string' ? req.body.pin.trim() : '';
    if (pin.length < 4) {
      res.status(400).json({ error: 'PIN must be at least 4 digits.' });
      return;
    }
    db.lockedPinHash = hashPin(pin);
    writeDb(db);
    res.json({ hasLockedPin: true });
  });

  app.post('/api/locked/verify', express.json(), (req: Request, res: Response) => {
    const db = readDb();
    if (!db.lockedPinHash) {
      res.json({ verified: true });
      return;
    }
    const pin = typeof req.body?.pin === 'string' ? req.body.pin.trim() : '';
    if (hashPin(pin) !== db.lockedPinHash) {
      res.status(403).json({ error: 'Incorrect Locked Folder PIN.' });
      return;
    }
    res.json({ verified: true });
  });

  // --- Folders CRUD ---
  app.post('/api/folders', express.json(), (req: Request, res: Response) => {
    const name = typeof req.body?.name === 'string' ? sanitizeFolderName(req.body.name) : '';
    const parentId = typeof req.body?.parentId === 'string' ? req.body.parentId : null;
    if (!name) {
      res.status(400).json({ error: 'Folder name is required.' });
      return;
    }
    const db = readDb();
    const folder: StoredFolder = {
      id: `fld-${crypto.randomUUID().slice(0, 8)}`,
      name,
      parentId,
      createdAt: new Date().toISOString(),
    };
    db.folders.push(folder);
    writeDb(db);
    res.status(201).json({ folder });
  });

  app.patch('/api/folders/:id', express.json(), (req: Request, res: Response) => {
    const db = readDb();
    const folder = db.folders.find((f) => f.id === req.params.id);
    if (!folder) {
      res.status(404).json({ error: 'Folder not found.' });
      return;
    }
    if (typeof req.body?.name === 'string') {
      folder.name = sanitizeFolderName(req.body.name);
    }
    writeDb(db);
    res.json({ folder });
  });

  app.delete('/api/folders/:id', (req: Request, res: Response) => {
    const db = readDb();
    const folderId = req.params.id;
    const idx = db.folders.findIndex((f) => f.id === folderId);
    if (idx === -1) {
      res.status(404).json({ error: 'Folder not found.' });
      return;
    }
    db.folders.splice(idx, 1);
    for (const file of db.files) {
      if (file.folderId === folderId) {
        file.folderId = null;
        file.trashed = true;
        file.updatedAt = new Date().toISOString();
      }
    }
    writeDb(db);
    res.json({ ok: true });
  });

  // --- File Upload & Operations ---
  app.post(
    '/api/files/upload',
    express.raw({ type: () => true, limit: '50mb' }),
    (req: Request, res: Response) => {
      const rawHeaderName = req.header('X-File-Name') || 'upload.bin';
      let decodedName = rawHeaderName;
      try {
        decodedName = decodeURIComponent(rawHeaderName);
      } catch {
        decodedName = rawHeaderName;
      }
      const name = sanitizeFileName(decodedName);
      const folderHeader = req.header('X-Folder-Id');
      const folderId = folderHeader && folderHeader !== 'null' && folderHeader !== '' ? folderHeader : null;
      const deviceFolder = req.header('X-Device-Folder') || 'DCIM/Camera';
      const albumHeader = req.header('X-Album-Id');
      const syncOrigin = req.header('X-Sync-Origin') === 'pc' ? 'pc_to_mobile' : 'mobile_to_pc';
      const mimeType = (req.header('X-Mime-Type') || 'application/octet-stream').slice(0, 120);
      const buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      const sha = sha256Buffer(buffer);

      const db = readDb();
      if (folderId && !db.folders.some((f) => f.id === folderId)) {
        res.status(400).json({ error: 'Target folder does not exist.' });
        return;
      }

      if (db.syncSettings.conflictPolicy === 'skip_hash') {
        const duplicate = db.files.find((f) => !f.trashed && f.sha256 === sha);
        if (duplicate) {
          res.status(200).json({ file: toPublicFile(duplicate), deduplicated: true });
          return;
        }
      }

      const id = `fil-${crypto.randomUUID().slice(0, 8)}`;
      const ext = getSafeExtension(name, mimeType);
      const diskName = `${id}${ext}`;
      const filePath = path.join(FILES_DIR, diskName);

      fs.writeFileSync(filePath, buffer);
      const now = new Date().toISOString();
      const syncState: SyncState = db.syncSettings.enabled ? 'synced' : 'pending';
      const albumIds = albumHeader && db.albums.some((a) => a.id === albumHeader) ? [albumHeader] : [];

      const newFile: StoredFile = {
        id,
        name,
        folderId,
        albumIds,
        deviceFolder,
        mimeType,
        size: buffer.length,
        sha256: sha,
        diskName,
        takenAt: now,
        createdAt: now,
        updatedAt: now,
        starred: false,
        trashed: false,
        locked: false,
        syncState,
        cameraMeta:
          syncOrigin === 'pc_to_mobile'
            ? 'PC Host · Synced to Mobile'
            : mimeType.startsWith('image/')
              ? 'Mobile Upload · Original Quality'
              : null,
        shareToken: null,
        sharePinHash: null,
      };
      db.files.unshift(newFile);
      if (syncState === 'synced') {
        db.syncLogs.unshift({
          id: `log-${crypto.randomUUID().slice(0, 8)}`,
          fileId: id,
          fileName: name,
          direction: syncOrigin,
          status: 'synced',
          bytes: buffer.length,
          timestamp: now,
        });
        db.syncSettings.lastSyncAt = now;
      }
      writeDb(db);
      res.status(201).json({ file: toPublicFile(newFile) });
    },
  );

  app.post('/api/files/note', express.json({ limit: '5mb' }), (req: Request, res: Response) => {
    const rawName = typeof req.body?.name === 'string' ? req.body.name : 'Untitled Note.md';
    const content = typeof req.body?.content === 'string' ? req.body.content : '';
    const folderId = typeof req.body?.folderId === 'string' ? req.body.folderId : null;

    let name = sanitizeFileName(rawName);
    if (!/\.(md|txt|json|csv)$/i.test(name)) {
      name = `${name}.md`;
    }
    const mimeType = name.endsWith('.json')
      ? 'application/json'
      : name.endsWith('.txt')
        ? 'text/plain'
        : 'text/markdown';

    const db = readDb();
    const id = `fil-${crypto.randomUUID().slice(0, 8)}`;
    const ext = getSafeExtension(name, mimeType);
    const diskName = `${id}${ext}`;
    const filePath = path.join(FILES_DIR, diskName);

    const buf = Buffer.from(content, 'utf8');
    fs.writeFileSync(filePath, buf);
    const now = new Date().toISOString();

    const newFile: StoredFile = {
      id,
      name,
      folderId: folderId && db.folders.some((f) => f.id === folderId) ? folderId : null,
      albumIds: [],
      deviceFolder: 'Documents',
      mimeType,
      size: buf.length,
      sha256: sha256Buffer(buf),
      diskName,
      takenAt: now,
      createdAt: now,
      updatedAt: now,
      starred: false,
      trashed: false,
      locked: false,
      syncState: db.syncSettings.enabled ? 'synced' : 'pending',
      cameraMeta: null,
      shareToken: null,
      sharePinHash: null,
    };
    db.files.unshift(newFile);
    writeDb(db);
    res.status(201).json({ file: toPublicFile(newFile) });
  });

  app.post('/api/files/batch', express.json(), (req: Request, res: Response) => {
    const ids = Array.isArray(req.body?.ids) ? (req.body.ids as string[]) : [];
    const action = typeof req.body?.action === 'string' ? req.body.action : '';
    const albumId = typeof req.body?.albumId === 'string' ? req.body.albumId : null;
    if (ids.length === 0 || !action) {
      res.status(400).json({ error: 'ids and action are required.' });
      return;
    }

    const db = readDb();
    const now = new Date().toISOString();
    for (const file of db.files) {
      if (!ids.includes(file.id)) continue;
      if (action === 'star') file.starred = true;
      if (action === 'unstar') file.starred = false;
      if (action === 'trash') {
        file.trashed = true;
        file.shareToken = null;
      }
      if (action === 'restore') file.trashed = false;
      if (action === 'lock') file.locked = true;
      if (action === 'unlock') file.locked = false;
      if (action === 'sync') {
        file.syncState = 'synced';
        db.syncLogs.unshift({
          id: `log-${crypto.randomUUID().slice(0, 8)}`,
          fileId: file.id,
          fileName: file.name,
          direction: 'mobile_to_pc',
          status: 'synced',
          bytes: file.size,
          timestamp: now,
        });
      }
      if (action === 'add_to_album' && albumId && db.albums.some((a) => a.id === albumId)) {
        if (!file.albumIds.includes(albumId)) file.albumIds.push(albumId);
      }
      file.updatedAt = now;
    }
    db.syncLogs = db.syncLogs.slice(0, 40);
    writeDb(db);
    res.json({ ok: true });
  });

  app.get('/api/files/:id/content', (req: Request, res: Response) => {
    const db = readDb();
    const file = db.files.find((f) => f.id === req.params.id);
    if (!file) {
      res.status(404).json({ error: 'File not found.' });
      return;
    }
    const filePath = path.join(FILES_DIR, file.diskName);
    if (!fs.existsSync(filePath)) {
      res.status(404).json({ error: 'File payload missing on disk.' });
      return;
    }

    res.setHeader('Content-Type', file.mimeType || 'application/octet-stream');
    const disposition = req.query.download === '1' ? 'attachment' : 'inline';
    const encodedName = encodeURIComponent(file.name);
    res.setHeader('Content-Disposition', `${disposition}; filename*=UTF-8''${encodedName}`);
    fs.createReadStream(filePath).pipe(res);
  });

  app.patch('/api/files/:id', express.json({ limit: '5mb' }), (req: Request, res: Response) => {
    const db = readDb();
    const file = db.files.find((f) => f.id === req.params.id);
    if (!file) {
      res.status(404).json({ error: 'File not found.' });
      return;
    }

    if (typeof req.body?.name === 'string') {
      file.name = sanitizeFileName(req.body.name);
    }
    if (req.body?.folderId !== undefined) {
      if (req.body.folderId === null) {
        file.folderId = null;
      } else if (typeof req.body.folderId === 'string' && db.folders.some((f) => f.id === req.body.folderId)) {
        file.folderId = req.body.folderId;
      }
    }
    if (Array.isArray(req.body?.albumIds)) {
      file.albumIds = req.body.albumIds.filter((aid: unknown) => typeof aid === 'string');
    }
    if (typeof req.body?.starred === 'boolean') {
      file.starred = req.body.starred;
    }
    if (typeof req.body?.locked === 'boolean') {
      file.locked = req.body.locked;
    }
    if (typeof req.body?.content === 'string') {
      const filePath = path.join(FILES_DIR, file.diskName);
      const buf = Buffer.from(req.body.content, 'utf8');
      fs.writeFileSync(filePath, buf);
      file.size = buf.length;
      file.sha256 = sha256Buffer(buf);
    }
    if (typeof req.body?.imageDataUrl === 'string' && req.body.imageDataUrl.startsWith('data:image/')) {
      const parts = req.body.imageDataUrl.split(',');
      if (parts[1]) {
        const buf = Buffer.from(parts[1], 'base64');
        const filePath = path.join(FILES_DIR, file.diskName);
        fs.writeFileSync(filePath, buf);
        file.size = buf.length;
        file.sha256 = sha256Buffer(buf);
      }
    }
    if (typeof req.body?.createShare === 'boolean') {
      if (req.body.createShare) {
        if (!file.shareToken) {
          file.shareToken = crypto.randomBytes(8).toString('hex');
        }
        if (typeof req.body?.sharePin === 'string' && req.body.sharePin.trim().length > 0) {
          file.sharePinHash = hashPin(req.body.sharePin.trim());
        } else if (req.body?.sharePin === null || req.body?.sharePin === '') {
          file.sharePinHash = null;
        }
      } else {
        file.shareToken = null;
        file.sharePinHash = null;
      }
    } else if (req.body?.sharePin !== undefined && file.shareToken) {
      if (typeof req.body.sharePin === 'string' && req.body.sharePin.trim().length > 0) {
        file.sharePinHash = hashPin(req.body.sharePin.trim());
      } else {
        file.sharePinHash = null;
      }
    }

    file.updatedAt = new Date().toISOString();
    writeDb(db);
    res.json({ file: toPublicFile(file) });
  });

  app.post('/api/files/:id/restore', (req: Request, res: Response) => {
    const db = readDb();
    const file = db.files.find((f) => f.id === req.params.id);
    if (!file) {
      res.status(404).json({ error: 'File not found.' });
      return;
    }
    file.trashed = false;
    if (file.folderId && !db.folders.some((f) => f.id === file.folderId)) {
      file.folderId = null;
    }
    file.updatedAt = new Date().toISOString();
    writeDb(db);
    res.json({ file: toPublicFile(file) });
  });

  app.delete('/api/files/:id', (req: Request, res: Response) => {
    const db = readDb();
    const idx = db.files.findIndex((f) => f.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'File not found.' });
      return;
    }
    const permanent = req.query.permanent === 'true' || db.files[idx].trashed;
    if (permanent) {
      const [removed] = db.files.splice(idx, 1);
      const filePath = path.join(FILES_DIR, removed.diskName);
      if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
      }
      writeDb(db);
      res.json({ deleted: true, permanent: true });
      return;
    }

    db.files[idx].trashed = true;
    db.files[idx].shareToken = null;
    db.files[idx].sharePinHash = null;
    db.files[idx].updatedAt = new Date().toISOString();
    writeDb(db);
    res.json({ deleted: true, permanent: false, file: toPublicFile(db.files[idx]) });
  });

  app.post('/api/trash/empty', (_req: Request, res: Response) => {
    const db = readDb();
    const kept: StoredFile[] = [];
    for (const f of db.files) {
      if (f.trashed) {
        const filePath = path.join(FILES_DIR, f.diskName);
        if (fs.existsSync(filePath)) {
          fs.unlinkSync(filePath);
        }
      } else {
        kept.push(f);
      }
    }
    db.files = kept;
    writeDb(db);
    res.json({ ok: true });
  });

  // --- Share Endpoints ---
  app.get('/api/share/:token', (req: Request, res: Response) => {
    const db = readDb();
    const file = db.files.find((f) => f.shareToken === req.params.token && !f.trashed);
    if (!file) {
      res.status(404).json({ error: 'Shared link is invalid or has been revoked.' });
      return;
    }
    res.json({
      token: file.shareToken,
      name: file.name,
      mimeType: file.mimeType,
      size: file.size,
      createdAt: file.createdAt,
      requiresPin: Boolean(file.sharePinHash),
    });
  });

  app.post('/api/share/:token/verify', express.json(), (req: Request, res: Response) => {
    const db = readDb();
    const file = db.files.find((f) => f.shareToken === req.params.token && !f.trashed);
    if (!file) {
      res.status(404).json({ error: 'Shared link not found.' });
      return;
    }
    if (file.sharePinHash) {
      const pin = typeof req.body?.pin === 'string' ? req.body.pin.trim() : '';
      if (!pin || hashPin(pin) !== file.sharePinHash) {
        res.status(403).json({ error: 'Incorrect PIN.' });
        return;
      }
    }
    res.json({ verified: true });
  });

  app.get('/api/share/:token/content', (req: Request, res: Response) => {
    const db = readDb();
    const file = db.files.find((f) => f.shareToken === req.params.token && !f.trashed);
    if (!file) {
      res.status(404).json({ error: 'Shared link not found.' });
      return;
    }
    if (file.sharePinHash) {
      const pin = typeof req.query.pin === 'string' ? req.query.pin.trim() : '';
      if (!pin || hashPin(pin) !== file.sharePinHash) {
        res.status(403).json({ error: 'PIN required.' });
        return;
      }
    }
    const filePath = path.join(FILES_DIR, file.diskName);
    if (!fs.existsSync(filePath)) {
      res.status(404).json({ error: 'Shared file missing.' });
      return;
    }
    res.setHeader('Content-Type', file.mimeType || 'application/octet-stream');
    const disposition = req.query.download === '1' ? 'attachment' : 'inline';
    const encodedName = encodeURIComponent(file.name);
    res.setHeader('Content-Disposition', `${disposition}; filename*=UTF-8''${encodedName}`);
    fs.createReadStream(filePath).pipe(res);
  });

  // --- Native Android Kotlin Project Inspection & ZIP Export ---
  app.get('/api/android-project/files', (_req: Request, res: Response) => {
    const files = collectAndroidFiles(ANDROID_DIR, ANDROID_DIR);
    res.json({ files });
  });

  app.get('/api/android-project.zip', (_req: Request, res: Response) => {
    const files = collectAndroidFiles(ANDROID_DIR, ANDROID_DIR);
    const ciFiles = collectAndroidFiles(CI_DIR, process.cwd());
    const zipBuf = buildZipBuffer([
      ...files.map((f) => ({
        name: `LocalCloudMobile-Android/${f.path}`,
        data: Buffer.from(f.content, 'utf8'),
      })),
      ...ciFiles.map((f) => ({
        name: `LocalCloudMobile-Android/${f.path}`,
        data: Buffer.from(f.content, 'utf8'),
      })),
    ]);
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Length', String(zipBuf.length));
    res.setHeader('Content-Disposition', 'attachment; filename="LocalCloudMobile-Android.zip"');
    res.end(zipBuf);
  });

  // --- Windows EXE Desktop Project ZIP Export ---
  app.get('/api/desktop-project.zip', (_req: Request, res: Response) => {
    const prefix = 'LocalCloudDesktop-EXE';
    const rootFiles = [
      'package.json',
      'server.ts',
      'tsconfig.json',
      'vite.config.ts',
      'index.html',
      'metadata.json',
    ];
    const entries: Array<{ name: string; data: Buffer }> = [
      ...collectZipEntries(DESKTOP_DIR, APP_ROOT, prefix),
      ...collectZipEntries(CI_DIR, APP_ROOT, prefix),
      ...collectZipEntries(path.resolve(APP_ROOT, 'src'), APP_ROOT, prefix),
    ];
    for (const file of rootFiles) {
      const full = path.resolve(APP_ROOT, file);
      if (fs.existsSync(full)) {
        entries.push({ name: `${prefix}/${file}`, data: fs.readFileSync(full) });
      }
    }
    const buildBat = [
      '@echo off',
      'echo === LocalCloud Windows EXE Builder ===',
      'call npm install || exit /b 1',
      'call npm run build || exit /b 1',
      'cd desktop',
      'call npm install || exit /b 1',
      'call npm run bundle:server || exit /b 1',
      'call npm run dist:win || exit /b 1',
      'echo Done! Find your .exe inside desktop\\dist-exe\\',
      'pause',
      '',
    ].join('\r\n');
    entries.push({ name: `${prefix}/build-windows-exe.bat`, data: Buffer.from(buildBat, 'utf8') });

    const zipBuf = buildZipBuffer(entries);
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Length', String(zipBuf.length));
    res.setHeader('Content-Disposition', 'attachment; filename="LocalCloudDesktop-EXE.zip"');
    res.end(zipBuf);
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(APP_ROOT, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`LocalCloudMobile server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start LocalCloudMobile server:', err);
  process.exit(1);
});

