import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import dotenv from 'dotenv';
import express from 'express';
import type { Request, Response } from 'express';

dotenv.config();

interface UserProfile {
  id: string;
  name: string;
  syncFolderPath: string;
  avatarColor: string;
  createdAt: string;
}

interface DiscoveredDevice {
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

interface StoredFolder {
  id: string;
  ownerId: string;
  name: string;
  parentId: string | null;
  createdAt: string;
}

interface StoredAlbum {
  id: string;
  ownerId: string;
  name: string;
  coverFileId: string | null;
  createdAt: string;
}

type SyncState = 'synced' | 'pending' | 'local_only';

interface StoredFile {
  id: string;
  ownerId: string;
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
  ownerId: string;
  fileId: string;
  fileName: string;
  direction: 'mobile_to_pc' | 'pc_to_mobile';
  status: 'synced' | 'skipped' | 'queued';
  bytes: number;
  timestamp: string;
}

interface VaultDatabase {
  schemaVersion: number;
  users: UserProfile[];
  activeUserId: string;
  folders: StoredFolder[];
  albums: StoredAlbum[];
  files: StoredFile[];
  syncSettings: WifiSyncSettings;
  syncLogs: SyncLogEntry[];
  lockedPinHash: string | null;
  webPasswordHash: string | null;
}

const PORT = Number(process.env.PORT) || 3000;
const APP_ROOT = process.env.LOCALCLOUD_APP_ROOT
  ? path.resolve(process.env.LOCALCLOUD_APP_ROOT)
  : process.cwd();
const VAULT_ROOT = process.env.LOCALCLOUD_DATA_DIR
  ? path.resolve(process.env.LOCALCLOUD_DATA_DIR)
  : path.resolve(process.cwd(), 'vault-data');
const FILES_DIR = path.join(VAULT_ROOT, 'files');
const SYNC_FOLDERS_ROOT = path.join(VAULT_ROOT, 'sync-folders');
const INDEX_PATH = path.join(VAULT_ROOT, 'index.json');
const ANDROID_DIR = path.resolve(APP_ROOT, 'android');
const DESKTOP_DIR = path.resolve(APP_ROOT, 'desktop');
const CI_DIR = path.resolve(APP_ROOT, '.github');
const sseClients = new Set<Response>();
const activePeers = new Map<string, DiscoveredDevice>();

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

function legacyHashPin(pin: string): string {
  return crypto.createHash('sha256').update(`localcloud:${pin}`).digest('hex');
}

// Salted scrypt for new PINs; legacy unsalted SHA-256 hashes still verify.
function hashPin(pin: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(pin, salt, 32).toString('hex');
  return `scrypt$${salt}$${hash}`;
}

function verifyPinHash(pin: string, stored: string | null | undefined): boolean {
  if (!pin || !stored) return false;
  if (stored.startsWith('scrypt$')) {
    const [, salt, hash] = stored.split('$');
    if (!salt || !hash) return false;
    try {
      const derived = crypto.scryptSync(pin, salt, 32).toString('hex');
      return safeEqual(derived, hash);
    } catch {
      return false;
    }
  }
  return safeEqual(legacyHashPin(pin), stored);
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
    pcHostUrl: lan.lanUrls[0] || lan.appUrl || `http://127.0.0.1:${PORT}`,
    pcDeviceName: `${os.hostname()} (localcloud)`,
    pairingCode: String(crypto.randomInt(100000, 1000000)),
    discoveryMdns: true,
    wifiOnly: true,
    allowedSsids: [],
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
    lastSyncAt: null,
  };
}

function defaultSyncFolderForUser(slug: string): string {
  return path.join(SYNC_FOLDERS_ROOT, slug);
}

function createDefaultUser(): UserProfile {
  const name = os.userInfo().username || 'Пользователь';
  const slug = name.toLowerCase().replace(/[^a-zа-яё0-9]+/gi, '-') || 'user';
  return {
    id: 'usr-1',
    name,
    syncFolderPath: defaultSyncFolderForUser(slug),
    avatarColor: '#2563eb',
    createdAt: new Date().toISOString(),
  };
}

function seedInitialVault(): VaultDatabase {
  const user = createDefaultUser();
  return {
    schemaVersion: 4,
    users: [user],
    activeUserId: user.id,
    folders: [],
    albums: [],
    files: [],
    syncSettings: defaultSyncSettings(),
    syncLogs: [],
    lockedPinHash: null,
    webPasswordHash: null,
  };
}

function readDb(): VaultDatabase {
  ensureDir(VAULT_ROOT);
  ensureDir(FILES_DIR);
  ensureDir(SYNC_FOLDERS_ROOT);
  if (!fs.existsSync(INDEX_PATH)) {
    const seeded = seedInitialVault();
    writeDb(seeded);
    return seeded;
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(INDEX_PATH, 'utf8')) as Partial<VaultDatabase>;
    if (!Array.isArray(parsed.users) || parsed.users.length === 0) {
      const user = createDefaultUser();
      const migrated: VaultDatabase = {
        schemaVersion: 4,
        users: [user],
        activeUserId: user.id,
        folders: (parsed.folders || []).map((f) => ({ ...f, ownerId: user.id })),
        albums: (parsed.albums || []).map((a) => ({ ...a, ownerId: user.id })),
        files: (parsed.files || []).map((f) => ({ ...f, ownerId: user.id })),
        syncSettings: parsed.syncSettings || defaultSyncSettings(),
        syncLogs: (parsed.syncLogs || []).map((l) => ({ ...l, ownerId: user.id })),
        lockedPinHash: parsed.lockedPinHash ?? null,
        webPasswordHash: parsed.webPasswordHash ?? null,
      };
      writeDb(migrated);
      return migrated;
    }

    const db = parsed as VaultDatabase;
    const oldVersion = db.schemaVersion;
    db.schemaVersion = 4;
    db.activeUserId = db.users.some((u) => u.id === db.activeUserId)
      ? db.activeUserId
      : db.users[0].id;
    db.folders ||= [];
    db.albums ||= [];
    db.files ||= [];
    db.syncSettings ||= defaultSyncSettings();
    db.syncLogs ||= [];
    db.lockedPinHash ??= null;
    db.webPasswordHash ??= null;
    for (const user of db.users) {
      if (!user.syncFolderPath) user.syncFolderPath = defaultSyncFolderForUser(user.id);
    }

    // Older releases created two fictional demo profiles and pre-filled demo media.
    // Collapse those profiles into the real PC account without losing user uploads.
    const legacyDemoPair =
      oldVersion < 4 &&
      db.users.length === 2 &&
      db.users.some((u) => u.id === 'usr-1' && u.name === 'Алексей') &&
      db.users.some((u) => u.id === 'usr-2' && u.name === 'Мария');
    if (legacyDemoPair) {
      const owner = db.users.find((u) => u.id === 'usr-1')!;
      const demoIds = new Set([
        'fld-camera',
        'fld-docs',
        'fld-notes',
        'fld-usr-2-cam',
        'alb-travel',
        'alb-studio',
        'alb-usr-2-city',
      ]);
      const demoFileNames = new Set([
        'Мария_кофе_утром.jpg',
        'Мария_вечерний_город.jpg',
        'IMG_20261208_061500.jpg',
        'IMG_20261207_141205.jpg',
        'IMG_20261204_173922.jpg',
        'IMG_20261204_092014.jpg',
      ]);
      const removedIds = new Set<string>();
      db.files = db.files.filter((file) => {
        if (!demoFileNames.has(file.name)) {
          if (file.ownerId === 'usr-2') file.ownerId = owner.id;
          if (file.folderId && demoIds.has(file.folderId)) file.folderId = null;
          file.albumIds = file.albumIds.filter((id) => !demoIds.has(id));
          return true;
        }
        removedIds.add(file.id);
        try {
          fs.rmSync(fileDiskPath(file), { force: true });
        } catch {
          // A missing demo payload is already absent.
        }
        return false;
      });
      db.folders = db.folders
        .filter((folder) => !demoIds.has(folder.id))
        .map((folder) => ({ ...folder, ownerId: owner.id }));
      db.albums = db.albums
        .filter((album) => !demoIds.has(album.id))
        .map((album) => ({
          ...album,
          ownerId: owner.id,
          coverFileId: removedIds.has(album.coverFileId || '') ? null : album.coverFileId,
        }));
      db.syncLogs = db.syncLogs
        .filter((entry) => !removedIds.has(entry.fileId))
        .map((entry) => ({ ...entry, ownerId: owner.id }));
      const accountName = os.userInfo().username || 'Пользователь';
      const slug = accountName.toLowerCase().replace(/[^a-zа-яё0-9]+/gi, '-') || 'user';
      owner.name = accountName;
      owner.syncFolderPath = defaultSyncFolderForUser(slug);
      db.users = [owner];
      db.activeUserId = owner.id;
    }
    if (oldVersion !== 4) writeDb(db);
    return db;
  } catch (error) {
    console.error('Vault database could not be read; creating an empty vault.', error);
    const seeded = seedInitialVault();
    writeDb(seeded);
    return seeded;
  }
}

function writeDb(db: VaultDatabase): void {
  ensureDir(VAULT_ROOT);
  const tempPath = `${INDEX_PATH}.tmp`;
  fs.writeFileSync(tempPath, JSON.stringify(db, null, 2), 'utf8');
  fs.renameSync(tempPath, INDEX_PATH);
  broadcastSyncEvent('vault_updated');
}

function getNetworkInfo() {
  const interfaces = os.networkInterfaces();
  const lanUrls: string[] = [];
  for (const netList of Object.values(interfaces)) {
    if (!netList) continue;
    for (const iface of netList) {
      if (
        iface.family === 'IPv4' &&
        !iface.internal &&
        isPrivateLanAddress(iface.address) &&
        // 172.16/12 — это почти всегда виртуальные адаптеры Hyper-V/WSL/Docker,
        // по ним телефон физически не достучится. Показываем только реальную
        // домашнюю сеть, чтобы QR-код и адреса не путали пользователя.
        !iface.address.startsWith('172.')
      ) {
        lanUrls.push(`http://${iface.address}:${PORT}`);
      }
    }
  }
  // 192.168.x.x — обычная домашняя сеть: всегда первым адресом (QR берёт его).
  lanUrls.sort((a, b) => {
    const score = (url: string) => (url.includes('//192.168.') ? 0 : url.includes('//10.') ? 1 : 2);
    return score(a) - score(b);
  });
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

function mirrorFileToUserSyncFolder(
  user: UserProfile | undefined,
  fileName: string,
  data: Buffer,
  deviceFolder = '',
): boolean {
  if (!user || !user.syncFolderPath) return false;
  try {
    const root = validateSyncFolderPath(user.syncFolderPath);
    if (!root) return false;
    const segments = deviceFolder
      .replace(/\\/g, '/')
      .split('/')
      .filter((segment) => segment && segment !== '.' && segment !== '..')
      .map((segment) => sanitizeFileName(segment));
    ensureDir(root);
    let targetDirectory = root;
    for (const segment of segments) {
      targetDirectory = path.join(targetDirectory, segment);
      if (fs.existsSync(targetDirectory)) {
        const stat = fs.lstatSync(targetDirectory);
        if (stat.isSymbolicLink() || !stat.isDirectory()) return false;
      } else {
        fs.mkdirSync(targetDirectory);
      }
    }
    const realRoot = fs.realpathSync(root);
    if (!isPathInside(realRoot, fs.realpathSync(targetDirectory))) return false;
    const targetFile = path.resolve(targetDirectory, sanitizeFileName(fileName));
    if (!isPathInside(root, targetFile)) return false;
    if (fs.existsSync(targetFile) && (fs.lstatSync(targetFile).isSymbolicLink() || !fs.lstatSync(targetFile).isFile())) {
      return false;
    }
    fs.writeFileSync(targetFile, data);
    return true;
  } catch {
    return false;
  }
}

const legacySyncHashCache = new Map<string, { size: number; modifiedAt: number; sha256: string }>();

function isUserSyncFilePresent(user: UserProfile | undefined, file: StoredFile): boolean {
  if (!user?.syncFolderPath) return false;
  const root = validateSyncFolderPath(user.syncFolderPath);
  if (!root) return false;
  const segments = (file.deviceFolder || '')
    .replace(/\\/g, '/')
    .split('/')
    .filter((segment) => segment && segment !== '.' && segment !== '..')
    .map((segment) => sanitizeFileName(segment));
  const nestedPath = path.resolve(root, ...segments, sanitizeFileName(file.name));
  if (isPathInside(root, nestedPath)) {
    try {
      const stat = fs.statSync(nestedPath);
      // New writes preserve source folders, so matching size and presence is sufficient
      // to avoid hashing the entire library for each manifest request.
      if (stat.isFile() && stat.size === file.size) return true;
    } catch {
      // Try the previous flat layout below.
    }
  }

  const legacyPath = path.resolve(root, sanitizeFileName(file.name));
  if (!isPathInside(root, legacyPath)) return false;
  try {
    const stat = fs.statSync(legacyPath);
    if (!stat.isFile() || stat.size !== file.size) return false;
    const cached = legacySyncHashCache.get(legacyPath);
    let actualSha = cached?.size === stat.size && cached.modifiedAt === stat.mtimeMs
      ? cached.sha256
      : '';
    if (!actualSha) {
      actualSha = sha256Buffer(fs.readFileSync(legacyPath));
      legacySyncHashCache.set(legacyPath, { size: stat.size, modifiedAt: stat.mtimeMs, sha256: actualSha });
    }
    return actualSha === file.sha256;
  } catch {
    return false;
  }
}

function countUserSyncFiles(user: UserProfile | undefined): number {
  if (!user?.syncFolderPath) return 0;
  const root = validateSyncFolderPath(user.syncFolderPath);
  if (!root) return 0;
  const count = (directory: string): number => {
    try {
      return fs.readdirSync(directory, { withFileTypes: true }).reduce((total, entry) => {
        const fullPath = path.join(directory, entry.name);
        if (entry.isFile()) return total + 1;
        if (entry.isDirectory()) return total + count(fullPath);
        return total;
      }, 0);
    } catch {
      return 0;
    }
  };
  return count(root);
}

function resolveUserId(db: VaultDatabase, req: Request): string {
  const explicit =
    (typeof req.query.userId === 'string' && req.query.userId) ||
    req.header('X-User-Id') ||
    (typeof req.body?.userId === 'string' && req.body.userId) ||
    '';
  if (explicit) {
    // Never silently act as somebody else: an unknown explicit id resolves to nobody.
    return db.users.some((u) => u.id === explicit) ? explicit : '';
  }
  if (db.activeUserId && db.users.some((u) => u.id === db.activeUserId)) {
    return db.activeUserId;
  }
  return db.users[0]?.id || '';
}

// --- Host trust & access helpers -------------------------------------------
// The PC that runs the server is the control plane. Read-only sync endpoints and
// uploads stay available on the LAN, while destructive/admin actions are only
// accepted from the loopback interface (the desktop app / local browser).
function clientAddress(req: Request): string {
  // Test hook: lets the API test suite simulate a request from another LAN device.
  if (process.env.LOCALCLOUD_TEST_REMOTE_HEADER === '1') {
    const fake = req.header('X-Test-Remote-Addr');
    if (fake) return fake;
  }
  return (req.socket.remoteAddress || '').replace(/^::ffff:/, '');
}

function isLoopbackRequest(req: Request): boolean {
  const addr = clientAddress(req);
  if (!addr) return false;
  if (addr === '127.0.0.1' || addr === '::1') return true;
  // A browser on the PC may reach the server through its own LAN address.
  for (const netList of Object.values(os.networkInterfaces())) {
    if (!netList) continue;
    for (const iface of netList) {
      if (iface.address === addr) return true;
    }
  }
  return false;
}

function requireHostRequest(req: Request, res: Response): boolean {
  if (isLoopbackRequest(req)) return true;
  res.status(403).json({ error: 'This action is only allowed from the PC host.' });
  return false;
}

// True for loopback and RFC1918 private LAN addresses (127/8, 10/8, 172.16/12, 192.168/16).
function isPrivateLanAddress(ip: string): boolean {
  if (!ip) return false;
  if (ip === '::1' || ip.startsWith('127.')) return true;
  if (ip.startsWith('10.')) return true;
  if (ip.startsWith('192.168.')) return true;
  const m = /^172\.(\d+)\./.exec(ip);
  if (m) {
    const second = Number(m[1]);
    return second >= 16 && second <= 31;
  }
  return false;
}

function normalizeForCompare(p: string): string {
  const resolved = path.resolve(p);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function isPathInside(parent: string, child: string): boolean {
  const rel = path.relative(normalizeForCompare(parent), normalizeForCompare(child));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function isAllowedSyncFolderPath(raw: string): boolean {
  if (process.env.LOCALCLOUD_ALLOW_CUSTOM_SYNC_PATHS === '1') return true;
  const resolved = path.resolve(raw);
  if (isPathInside(SYNC_FOLDERS_ROOT, resolved)) return true;
  // Custom absolute folders are configured only through host-only account settings.
  return path.isAbsolute(raw) && normalizeForCompare(path.parse(resolved).root) !== normalizeForCompare(resolved);
}

function validateSyncFolderPath(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const trimmed = raw.trim();
  const resolved = path.resolve(trimmed);
  if (!path.isAbsolute(trimmed) && !isPathInside(SYNC_FOLDERS_ROOT, resolved)) return null;
  if (!isAllowedSyncFolderPath(resolved)) return null;
  return resolved;
}

function fileDiskPath(file: StoredFile): string {
  return path.join(FILES_DIR, path.basename(file.diskName));
}

let authSecretCache: string | null = null;
function authSecret(): string {
  if (authSecretCache) return authSecretCache;
  ensureDir(VAULT_ROOT);
  const secretPath = path.join(VAULT_ROOT, '.auth-secret');
  try {
    const existing = fs.readFileSync(secretPath, 'utf8').trim();
    if (existing) {
      authSecretCache = existing;
      return existing;
    }
  } catch {
    // First run: generate below.
  }
  authSecretCache = crypto.randomBytes(32).toString('hex');
  fs.writeFileSync(secretPath, authSecretCache, { mode: 0o600 });
  return authSecretCache;
}

function signValue(value: string): string {
  return crypto.createHmac('sha256', authSecret()).update(value).digest('hex');
}

function parseCookies(req: Request): Record<string, string> {
  const result: Record<string, string> = {};
  const raw = req.headers.cookie;
  if (!raw) return result;
  for (const part of raw.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    const key = part.slice(0, eq).trim();
    if (!key) continue;
    result[key] = decodeURIComponent(part.slice(eq + 1).trim());
  }
  return result;
}

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

const LOCK_TTL_MS = 30 * 60 * 1000;
const AUTH_WINDOW_MS = 10 * 60 * 1000;
const AUTH_MAX_FAILURES = 10;
const authFailures = new Map<string, { count: number; resetAt: number }>();

function authRateKey(req: Request, scope: string): string {
  return `${scope}:${clientAddress(req) || 'unknown'}`;
}

function isAuthRateLimited(req: Request, scope: string): boolean {
  const key = authRateKey(req, scope);
  const entry = authFailures.get(key);
  if (!entry) return false;
  if (entry.resetAt <= Date.now()) {
    authFailures.delete(key);
    return false;
  }
  return entry.count >= AUTH_MAX_FAILURES;
}

function noteAuthFailure(req: Request, scope: string): void {
  const key = authRateKey(req, scope);
  const now = Date.now();
  const entry = authFailures.get(key);
  if (!entry || entry.resetAt <= now) {
    authFailures.set(key, { count: 1, resetAt: now + AUTH_WINDOW_MS });
    return;
  }
  entry.count += 1;
}

function clearAuthFailures(req: Request, scope: string): void {
  authFailures.delete(authRateKey(req, scope));
}

// Smooth per-IP upload limiter: stops runaway sync loops without throttling a
// normal photo burst (override with LOCALCLOUD_UPLOAD_RATE_LIMIT).
const UPLOAD_WINDOW_MS = 60 * 1000;
const UPLOAD_MAX_PER_WINDOW = Math.max(10, Number(process.env.LOCALCLOUD_UPLOAD_RATE_LIMIT) || 600);
const uploadWindows = new Map<string, { count: number; resetAt: number }>();

function isUploadRateLimited(req: Request): { limited: boolean; retryAfterSec: number } {
  const ip = clientAddress(req) || 'unknown';
  const now = Date.now();
  if (uploadWindows.size > 512) {
    for (const [key, value] of uploadWindows) {
      if (value.resetAt <= now) uploadWindows.delete(key);
    }
  }
  const entry = uploadWindows.get(ip);
  if (!entry || entry.resetAt <= now) {
    uploadWindows.set(ip, { count: 1, resetAt: now + UPLOAD_WINDOW_MS });
    return { limited: false, retryAfterSec: 0 };
  }
  entry.count += 1;
  if (entry.count > UPLOAD_MAX_PER_WINDOW) {
    return { limited: true, retryAfterSec: Math.ceil((entry.resetAt - now) / 1000) };
  }
  return { limited: false, retryAfterSec: 0 };
}

function setLockedUnlockCookie(res: Response, db: VaultDatabase): void {
  const expiresAt = Date.now() + LOCK_TTL_MS;
  const payload = `locked:${expiresAt}:${db.lockedPinHash || ''}`;
  const value = `${expiresAt}.${signValue(payload)}`;
  res.setHeader(
    'Set-Cookie',
    `lc_locked=${value}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${Math.floor(LOCK_TTL_MS / 1000)}`,
  );
}

function hasLockedUnlock(req: Request, db: VaultDatabase): boolean {
  if (!db.lockedPinHash) return true;
  const raw = parseCookies(req).lc_locked;
  if (!raw) return false;
  const dot = raw.indexOf('.');
  if (dot === -1) return false;
  const expiresAt = Number(raw.slice(0, dot));
  const signature = raw.slice(dot + 1);
  if (!Number.isFinite(expiresAt) || expiresAt < Date.now()) return false;
  const expected = signValue(`locked:${expiresAt}:${db.lockedPinHash}`);
  return safeEqual(signature, expected);
}

function setShareUnlockCookie(res: Response, token: string, pinHash: string): void {
  const expiresAt = Date.now() + LOCK_TTL_MS;
  const payload = `share:${token}:${expiresAt}:${pinHash}`;
  const value = `${expiresAt}.${signValue(payload)}`;
  res.setHeader(
    'Set-Cookie',
    `lc_share_${token}=${value}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${Math.floor(LOCK_TTL_MS / 1000)}`,
  );
}

function hasShareUnlock(req: Request, token: string, pinHash: string): boolean {
  const raw = parseCookies(req)[`lc_share_${token}`];
  if (!raw) return false;
  const dot = raw.indexOf('.');
  if (dot === -1) return false;
  const expiresAt = Number(raw.slice(0, dot));
  const signature = raw.slice(dot + 1);
  if (!Number.isFinite(expiresAt) || expiresAt < Date.now()) return false;
  const expected = signValue(`share:${token}:${expiresAt}:${pinHash}`);
  return safeEqual(signature, expected);
}

// --- Web session (protects the gallery from other devices on the LAN) ------
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function setSessionCookie(res: Response, db: VaultDatabase): void {
  const expiresAt = Date.now() + SESSION_TTL_MS;
  const payload = `session:${expiresAt}:${db.webPasswordHash || ''}`;
  const value = `${expiresAt}.${signValue(payload)}`;
  res.setHeader(
    'Set-Cookie',
    `lc_session=${value}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`,
  );
}

function hasWebSession(req: Request, db: VaultDatabase): boolean {
  if (!db.webPasswordHash) return false;
  const raw = parseCookies(req).lc_session;
  if (!raw) return false;
  const dot = raw.indexOf('.');
  if (dot === -1) return false;
  const expiresAt = Number(raw.slice(0, dot));
  const signature = raw.slice(dot + 1);
  if (!Number.isFinite(expiresAt) || expiresAt < Date.now()) return false;
  const expected = signValue(`session:${expiresAt}:${db.webPasswordHash}`);
  return safeEqual(signature, expected);
}

// --- Device pairing tokens ---------------------------------------------------
// Phones pair once with the 6-digit code shown on the PC (QR or manually) and
// receive a signed device token. Sync endpoints accept that token instead of a
// spoofable X-User-Id header.
const DEVICE_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

function issueDeviceToken(userId: string, db: VaultDatabase): { token: string; expiresAt: number } {
  const expiresAt = Date.now() + DEVICE_TOKEN_TTL_MS;
  const uidB64 = Buffer.from(userId, 'utf8').toString('base64url');
  const sig = signValue(`pair-token:${expiresAt}:${userId}:${db.syncSettings.pairingCode}`);
  return { token: `dt.${expiresAt}.${uidB64}.${sig}`, expiresAt };
}

function verifyDeviceToken(req: Request, db: VaultDatabase): string | null {
  const raw = req.header('X-Device-Token') || '';
  const match = /^dt\.(\d+)\.([^.\s]+)\.([0-9a-f]{64})$/.exec(raw);
  if (!match) return null;
  const expiresAt = Number(match[1]);
  if (!Number.isFinite(expiresAt) || expiresAt < Date.now()) return null;
  let userId = '';
  try {
    userId = Buffer.from(match[2], 'base64url').toString('utf8');
  } catch {
    return null;
  }
  const sig = signValue(`pair-token:${expiresAt}:${userId}:${db.syncSettings.pairingCode}`);
  if (!safeEqual(match[3], sig)) return null;
  return db.users.some((u) => u.id === userId) ? userId : null;
}

// Sync endpoints accept: a valid device token, the PC host itself, or a logged-in
// browser session. Everything else is rejected — X-User-Id alone is never enough.
function resolveDeviceOrHostUser(req: Request, db: VaultDatabase): string | null {
  const tokenUser = verifyDeviceToken(req, db);
  if (tokenUser) return tokenUser;
  if (isLoopbackRequest(req) || hasWebSession(req, db)) {
    return resolveUserId(db, req) || null;
  }
  return null;
}

function requireSyncAuth(req: Request, res: Response, db: VaultDatabase): string | null {
  const userId = resolveDeviceOrHostUser(req, db);
  if (userId) return userId;
  res.status(401).json({ error: 'Authentication required.', code: 'auth_required' });
  return null;
}

// --- Stories: one grouping algorithm shared by the web UI and the Android app ---
// Clients POST their own photo metadata (id, name, folder, takenAt, starred, albumIds)
// and receive story collections back, so PC and phone group photos identically.
interface StoryInputItem {
  id: string;
  name: string;
  folder: string;
  takenAt: string;
  starred?: boolean;
  albumIds?: string[];
}

interface StoryAlbumInput {
  id: string;
  name: string;
}

const STORY_THEMES: Array<{ title: string; keywords: string[] }> = [
  { title: 'Море и пляж', keywords: ['море', 'морск', 'пляж', 'побереж', 'beach', 'ocean', 'серфинг', 'водолаз', 'купан'] },
  { title: 'Дети', keywords: ['ребён', 'ребен', 'детск', 'дети', 'дитя', 'малыш', 'baby', 'child', 'kid'] },
  { title: 'Семья', keywords: ['семь', 'family', 'родств'] },
  {
    title: 'Праздники',
    keywords: ['празд', 'holiday', 'party', 'рождеств', 'christmas', 'birthday', 'свадьб', 'новый', 'halloween'],
  },
  {
    title: 'Путешествия',
    keywords: ['путешеств', 'поездк', 'отпуск', 'flight', 'самолёт', 'самолет', 'аэропорт', 'гор', 'mountain', 'camp', 'палатк', 'tour', 'trip', 'travel'],
  },
  {
    title: 'Еда и кафе',
    keywords: ['еда', 'food', 'кулина', 'торт', 'cake', 'ресторан', 'кафе', 'cafe', 'кофе', 'coffee', 'завтрак', 'обед', 'ужин', 'lunch', 'dinner', 'пицц', 'суши'],
  },
  {
    title: 'Животные',
    keywords: ['кот', 'пёс', 'пес', 'собак', 'собач', 'щенок', 'dog', 'puppy', 'kitten', 'животн', 'animal', 'хомяк', 'попугай', 'зайч'],
  },
  { title: 'Селфи', keywords: ['селфи', 'selfie'] },
];

function tokenizeForStories(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-zа-яё0-9]+/i)
    .filter((token) => token.length >= 3);
}

function folderFamilyTitle(folder: string): string {
  const normalized = (folder || '').trim().toLowerCase();
  if (!normalized) return 'Без папки';
  const segments = normalized.split('/').filter(Boolean);
  const has = (prefix: string) => segments.some((s) => s.startsWith(prefix));
  if (has('whatsapp')) return 'WhatsApp';
  if (has('instagram')) return 'Instagram';
  if (has('telegram')) return 'Telegram';
  if (has('viber')) return 'Viber';
  if (has('screenshot') || has('screen')) return 'Скриншоты';
  if (has('download')) return 'Загрузки';
  if (segments.includes('dcim') || has('camera') || has('камера')) return 'Камера';
  if (segments.includes('pictures') || segments.includes('images') || has('изображ')) return 'Изображения';
  if (segments.includes('movies') || segments.includes('videos') || has('видео')) return 'Видео';
  const last = segments[segments.length - 1] || normalized;
  return last.charAt(0).toUpperCase() + last.slice(1);
}

function buildStories(items: StoryInputItem[], albums: StoryAlbumInput[]) {
  const timeOf = (item: StoryInputItem): number => {
    const parsed = Date.parse(item.takenAt);
    return Number.isFinite(parsed) ? parsed : 0;
  };
  const sorted = [...items].sort((a, b) => timeOf(b) - timeOf(a));
  const assigned = new Set<string>();
  const stories: Array<{ id: string; title: string; itemIds: string[] }> = [];
  const MAX_STORIES = 8;

  const takeUnassigned = (predicate: (item: StoryInputItem) => boolean): StoryInputItem[] =>
    sorted.filter((item) => !assigned.has(item.id) && predicate(item));
  const commit = (id: string, title: string, members: StoryInputItem[]) => {
    members.forEach((item) => assigned.add(item.id));
    stories.push({ id, title, itemIds: members.map((item) => item.id) });
  };

  const starred = takeUnassigned((item) => Boolean(item.starred));
  if (starred.length > 0) commit('story-starred', 'Избранное', starred);

  for (const album of albums) {
    if (stories.length >= MAX_STORIES) break;
    const members = takeUnassigned((item) => (item.albumIds || []).includes(album.id));
    if (members.length === 0) continue;
    commit(`story-album-${album.id}`, album.name, members);
  }

  for (const theme of STORY_THEMES) {
    if (stories.length >= MAX_STORIES) break;
    const members = takeUnassigned((item) => {
      const tokens = tokenizeForStories(`${item.name} ${item.folder}`);
      return tokens.some((token) => theme.keywords.some((keyword) => token.startsWith(keyword)));
    });
    if (members.length < 3) continue;
    commit(`story-theme-${theme.title}`, theme.title, members);
  }

  const familyGroups = new Map<string, StoryInputItem[]>();
  for (const item of sorted) {
    if (assigned.has(item.id)) continue;
    const title = folderFamilyTitle(item.folder);
    const group = familyGroups.get(title) || [];
    group.push(item);
    familyGroups.set(title, group);
  }
  const families = [...familyGroups.entries()].sort((a, b) => b[1].length - a[1].length);
  for (const [title, members] of families) {
    if (stories.length >= MAX_STORIES) break;
    if (members.length < 6) continue;
    // The default camera folder is only interesting when nothing else stands out.
    if (title === 'Камера' && stories.length > 0) continue;
    commit(`story-folder-${title}`, title, members);
  }

  const weekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
  const recentWeek = takeUnassigned((item) => timeOf(item) >= weekAgo);
  if (stories.length < MAX_STORIES && recentWeek.length >= 3) {
    commit('story-week', 'За эту неделю', recentWeek);
  }

  const monthStart = new Date();
  monthStart.setDate(1);
  monthStart.setHours(0, 0, 0, 0);
  const leftovers = sorted.filter((item) => !assigned.has(item.id));
  const thisMonth = leftovers.filter((item) => timeOf(item) >= monthStart.getTime());
  if (stories.length < MAX_STORIES && thisMonth.length >= 3) {
    commit('story-month', 'Этот месяц', thisMonth);
  }

  const remaining = sorted.filter((item) => !assigned.has(item.id));
  if (stories.length < 2 && remaining.length > 0) {
    commit('story-recent', 'Недавние снимки', remaining);
  }

  return stories.slice(0, MAX_STORIES).map((story) => ({
    ...story,
    subtitle: `${story.itemIds.length} фото`,
  }));
}

// Requests that need no authentication at all. Everything else requires the PC
// host (loopback), a browser session, or a signed device token from pairing.
function isPublicApiPath(req: Request): boolean {
  const p = req.path;
  if (p === '/api/health') return true;
  if (p.startsWith('/api/session')) return true;
  if (p === '/api/sync/handshake') return true;
  if (p === '/api/pair/ping') return true;
  if (p.startsWith('/api/share/')) return true;
  // /api/vault is handled separately: unauthenticated clients only get the user list.
  if (p === '/api/vault' && req.method === 'GET') return true;
  return false;
}

function recordPeerFromRequest(
  req: Request,
  db: VaultDatabase,
  opts?: { userId?: string; deviceName?: string; platform?: DiscoveredDevice['platform'] },
): void {
  // Socket address only: X-Forwarded-For is client-controlled and would let any
  // LAN device spoof its identity in the peer list.
  const ip = (req.socket.remoteAddress || '').replace(/^::ffff:/, '') || '127.0.0.1';
  const ua = (req.header('user-agent') || '').toLowerCase();
  const explicitName = req.header('X-Device-Name') || opts?.deviceName;
  const platform: DiscoveredDevice['platform'] =
    opts?.platform ||
    (ua.includes('android') || ua.includes('okhttp')
      ? 'android'
      : ua.includes('windows')
        ? 'windows'
        : 'web');
  const uid = opts?.userId || resolveUserId(db, req);
  const user = db.users.find((u) => u.id === uid);
  // Один и тот же телефон заходит разными запросами (сопряжение присылает
  // «Android (модель)», а sync-запросы — без имени). Ключ по адресу и платформе
  // не даёт устройству задвоиться в списке подключённых.
  const key = `${platform}:${ip}`;
  const existing = activePeers.get(key);
  const fallbackName =
    platform === 'android'
      ? `Android (${ip})`
      : platform === 'windows'
        ? `ПК Windows (${ip})`
        : `Устройство (${ip})`;
  const name =
    explicitName ||
    (existing && !existing.name.includes(`(${ip})`) ? existing.name : fallbackName);
  activePeers.set(key, {
    id: key,
    name,
    ip,
    url: `http://${ip}:${PORT}`,
    platform,
    userId: uid,
    userName: user?.name || null,
    lastSeenAt: new Date().toISOString(),
    online: true,
  });
}

function getDiscoveredDevicesList(db: VaultDatabase): DiscoveredDevice[] {
  const net = getNetworkInfo();
  const now = Date.now();
  const list: DiscoveredDevice[] = [];
  const activeUser = db.users.find((u) => u.id === db.activeUserId) || db.users[0];

  const hostIp =
    net.lanUrls[0]?.replace(/^https?:\/\//, '').replace(/:\d+$/, '') || '127.0.0.1';
  list.push({
    id: `host:${os.hostname()}`,
    name: `${os.hostname()} (Этот ПК)`,
    ip: hostIp,
    url: net.lanUrls[0] || `http://127.0.0.1:${PORT}`,
    platform: 'localcloud',
    userId: activeUser?.id || null,
    userName: activeUser?.name || null,
    lastSeenAt: new Date().toISOString(),
    online: true,
  });

  // Один телефон может быть замечен и приложением, и браузером: показываем
  // его один раз (приоритет у Android-приложения). Виртуальные 172.x скрываем.
  // Сам ПК не дублируем: запросы самого приложения с 127.0.0.1/адреса ПК
  // без собственного имени устройства в список не попадают.
  const seenIps = new Set<string>();
  const peers = Array.from(activePeers.values())
    .filter((peer) => isPrivateLanAddress(peer.ip) && !peer.ip.startsWith('172.'))
    .sort((a, b) => (a.platform === 'android' ? 0 : 1) - (b.platform === 'android' ? 0 : 1));
  for (const peer of peers) {
    const ageMs = now - new Date(peer.lastSeenAt).getTime();
    if (ageMs >= 1000 * 60 * 30) continue;
    const defaultName =
      peer.platform === 'android'
        ? `Android (${peer.ip})`
        : peer.platform === 'windows'
          ? `ПК Windows (${peer.ip})`
          : `Устройство (${peer.ip})`;
    const isSelf =
      (peer.ip === hostIp || peer.ip === '127.0.0.1') && peer.name === defaultName;
    if (isSelf) continue;
    if (seenIps.has(peer.ip)) continue;
    seenIps.add(peer.ip);
    list.push({ ...peer, online: ageMs < 1000 * 60 * 5 });
  }
  return list;
}

async function scanLocalNetworkDevices(db: VaultDatabase): Promise<DiscoveredDevice[]> {
  const interfaces = os.networkInterfaces();
  const ownIps = new Set<string>();
  const prefixes = new Set<string>();

  for (const netList of Object.values(interfaces)) {
    if (!netList) continue;
    for (const iface of netList) {
      if (
        iface.family === 'IPv4' &&
        !iface.internal &&
        isPrivateLanAddress(iface.address) &&
        !iface.address.startsWith('172.')
      ) {
        ownIps.add(iface.address);
        const parts = iface.address.split('.');
        if (parts.length === 4) {
          prefixes.add(`${parts[0]}.${parts[1]}.${parts[2]}`);
        }
      }
    }
  }

  // Probe common LAN hosts on active subnet prefixes (non-blocking fast sweep)
  const targets: string[] = [];
  for (const prefix of Array.from(prefixes).slice(0, 2)) {
    for (let host = 1; host <= 254; host++) {
      const ip = `${prefix}.${host}`;
      if (!ownIps.has(ip)) targets.push(ip);
    }
  }

  const batchSize = 36;
  for (let i = 0; i < targets.length; i += batchSize) {
    const batch = targets.slice(i, i + batchSize);
    await Promise.all(
      batch.map(async (ip) => {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 140);
        try {
          const r = await fetch(`http://${ip}:${PORT}/api/sync/handshake`, {
            signal: ctrl.signal,
          });
          if (r.ok) {
            const info = (await r.json()) as { service?: string; pcDeviceName?: string };
            if (info.service === 'localcloud') {
              const key = `localcloud:${ip}`;
              activePeers.set(key, {
                id: key,
                name: info.pcDeviceName || `LocalCloud (${ip})`,
                ip,
                url: `http://${ip}:${PORT}`,
                platform: 'localcloud',
                userId: db.activeUserId,
                userName: db.users.find((u) => u.id === db.activeUserId)?.name || null,
                lastSeenAt: new Date().toISOString(),
                online: true,
              });
            }
          }
        } catch {
          // Host not listening on LocalCloud port
        } finally {
          clearTimeout(timer);
        }
      }),
    );
  }

  return getDiscoveredDevicesList(db);
}

function getStorageStats(db: VaultDatabase, ownerId: string) {
  let vaultUsedBytes = 0;
  let trashUsedBytes = 0;
  let totalFiles = 0;
  let syncedCount = 0;
  let pendingCount = 0;

  for (const f of db.files) {
    if (f.ownerId !== ownerId) continue;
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
    ownerId: file.ownerId,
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
  const liveSyncProgress = new Map<string, { progress: number; total: number; updatedAt: number }>();

  // Never let browsers sniff responses into executable content types.
  app.use((_req: Request, res: Response, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    next();
  });

  // Protect gallery data from other devices on the LAN. Paired phones present a
  // signed device token (issued by /api/pair/ping), browsers must log in with
  // the web password, and the PC host itself is always trusted.
  app.use((req: Request, res: Response, next) => {
    if (!req.path.startsWith('/api/')) return next();
    if (isPublicApiPath(req)) return next();
    const db = readDb();
    if (verifyDeviceToken(req, db)) return next();
    if (isLoopbackRequest(req) || hasWebSession(req, db)) return next();
    res.status(401).json({ error: 'Authentication required.', code: 'auth_required' });
  });

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ status: 'ok', service: 'localcloud' });
  });

  app.get('/api/session', (req: Request, res: Response) => {
    const db = readDb();
    res.json({
      authenticated: isLoopbackRequest(req) || hasWebSession(req, db),
      hasPassword: Boolean(db.webPasswordHash),
      host: isLoopbackRequest(req),
    });
  });

  app.post('/api/session/login', express.json(), (req: Request, res: Response) => {
    if (isAuthRateLimited(req, 'session')) {
      res.status(429).json({ error: 'Слишком много попыток. Повторите позже.' });
      return;
    }
    const db = readDb();
    if (!db.webPasswordHash) {
      res.status(400).json({ error: 'Пароль веб-доступа не установлен.' });
      return;
    }
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!verifyPinHash(password, db.webPasswordHash)) {
      noteAuthFailure(req, 'session');
      res.status(401).json({ error: 'Неверный пароль.' });
      return;
    }
    clearAuthFailures(req, 'session');
    setSessionCookie(res, db);
    res.json({ ok: true });
  });

  app.post('/api/session/logout', (_req: Request, res: Response) => {
    res.setHeader('Set-Cookie', 'lc_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0');
    res.json({ ok: true });
  });

  app.post('/api/session/password', express.json(), (req: Request, res: Response) => {
    if (!requireHostRequest(req, res)) return;
    const db = readDb();
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (password.length < 6) {
      res.status(400).json({ error: 'Пароль должен содержать минимум 6 символов.' });
      return;
    }
    if (db.webPasswordHash) {
      const currentPassword =
        typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
      if (!verifyPinHash(currentPassword, db.webPasswordHash)) {
        res.status(403).json({ error: 'Для смены пароля укажите текущий пароль.' });
        return;
      }
    }
    db.webPasswordHash = hashPin(password);
    writeDb(db);
    setSessionCookie(res, db);
    res.json({ hasPassword: true });
  });

  app.delete('/api/session/password', express.json(), (req: Request, res: Response) => {
    if (!requireHostRequest(req, res)) return;
    const db = readDb();
    if (!db.webPasswordHash) {
      res.json({ hasPassword: false });
      return;
    }
    const currentPassword =
      typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
    if (!verifyPinHash(currentPassword, db.webPasswordHash)) {
      res.status(403).json({ error: 'Неверный пароль.' });
      return;
    }
    db.webPasswordHash = null;
    writeDb(db);
    res.setHeader('Set-Cookie', 'lc_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0');
    res.json({ hasPassword: false });
  });

  app.get('/api/vault', (req: Request, res: Response) => {
    const db = readDb();
    const activeUserId = resolveUserId(db, req);
    if (!activeUserId) {
      res.status(404).json({ error: 'Пользователь не найден.' });
      return;
    }
    const currentUser = db.users.find((u) => u.id === activeUserId) || db.users[0];
    if (!isLoopbackRequest(req) && !hasWebSession(req, db)) {
      const publicUser = (u: UserProfile): UserProfile => ({ ...u, syncFolderPath: '' });
      res.json({
        users: db.users.map(publicUser),
        activeUserId: currentUser.id,
        currentUser: publicUser(currentUser),
        folders: [],
        albums: [],
        files: [],
        stats: {
          vaultUsedBytes: 0,
          trashUsedBytes: 0,
          totalFiles: 0,
          syncedCount: 0,
          pendingCount: 0,
          diskFreeBytes: null,
          diskTotalBytes: null,
        },
        network: null,
        discoveredDevices: [],
        syncLogs: [],
        hasLockedPin: false,
        authRequired: true,
        authHasPassword: Boolean(db.webPasswordHash),
        authIsHost: false,
      });
      return;
    }
    res.json({
      users: db.users,
      activeUserId: currentUser.id,
      currentUser,
      folders: db.folders.filter((f) => f.ownerId === currentUser.id),
      albums: db.albums.filter((a) => a.ownerId === currentUser.id),
      files: db.files.filter((f) => f.ownerId === currentUser.id).map(toPublicFile),
      stats: getStorageStats(db, currentUser.id),
      network: getNetworkInfo(),
      discoveredDevices: getDiscoveredDevicesList(db),
      syncSettings: db.syncSettings,
      syncLogs: db.syncLogs.filter((l) => l.ownerId === currentUser.id),
      hasLockedPin: Boolean(db.lockedPinHash),
    });
  });

  // --- Multi-User Profiles & Per-User Sync Folders ---
  app.post('/api/users', express.json(), (req: Request, res: Response) => {
    if (!requireHostRequest(req, res)) return;
    const db = readDb();
    const rawName = typeof req.body?.name === 'string' ? sanitizeFolderName(req.body.name) : '';
    if (!rawName) {
      res.status(400).json({ error: 'Имя пользователя обязательно.' });
      return;
    }
    const id = `usr-${crypto.randomUUID()}`;
    const slug = rawName.toLowerCase().replace(/[^a-zа-яё0-9]+/gi, '-') || 'user';
    let syncFolderPath = defaultSyncFolderForUser(`${slug}-${id.slice(-8)}`);
    if (typeof req.body?.syncFolderPath === 'string' && req.body.syncFolderPath.trim()) {
      const requested = validateSyncFolderPath(req.body.syncFolderPath);
      if (!requested) {
        res.status(400).json({ error: 'Укажите абсолютный путь к папке синхронизации.' });
        return;
      }
      syncFolderPath = requested;
    }
    const palette = ['#2563eb', '#059669', '#d97706', '#7c3aed', '#db2777'];
    const user: UserProfile = {
      id,
      name: rawName,
      syncFolderPath,
      avatarColor: palette[db.users.length % palette.length],
      createdAt: new Date().toISOString(),
    };
    db.users.push(user);
    db.activeUserId = user.id;
    writeDb(db);
    res.status(201).json({ user, activeUserId: user.id });
  });

  app.patch('/api/users/:id', express.json(), (req: Request, res: Response) => {
    // Renaming is allowed from paired phones; changing where files are mirrored is host-only.
    const db = readDb();
    const user = db.users.find((u) => u.id === req.params.id);
    if (!user) {
      res.status(404).json({ error: 'Пользователь не найден.' });
      return;
    }
    if (typeof req.body?.name === 'string' && req.body.name.trim()) {
      user.name = sanitizeFolderName(req.body.name);
    }
    if (typeof req.body?.syncFolderPath === 'string' && req.body.syncFolderPath.trim()) {
      if (!requireHostRequest(req, res)) return;
      const requested = validateSyncFolderPath(req.body.syncFolderPath);
      if (!requested) {
        res.status(400).json({ error: 'Укажите абсолютный путь к папке синхронизации.' });
        return;
      }
      user.syncFolderPath = requested;
    }
    writeDb(db);
    res.json({ user });
  });

  app.post('/api/users/switch', express.json(), (req: Request, res: Response) => {
    if (!requireHostRequest(req, res)) return;
    const db = readDb();
    const targetId = typeof req.body?.userId === 'string' ? req.body.userId : '';
    const user = db.users.find((u) => u.id === targetId);
    if (!user) {
      res.status(404).json({ error: 'Пользователь не найден.' });
      return;
    }
    db.activeUserId = user.id;
    writeDb(db);
    res.json({ activeUserId: user.id, user });
  });

  app.post('/api/users/:id/scan-folder', (req: Request, res: Response) => {
    if (!requireHostRequest(req, res)) return;
    const db = readDb();
    const user = db.users.find((u) => u.id === req.params.id);
    if (!user) {
      res.status(404).json({ error: 'Пользователь не найден.' });
      return;
    }
    const targetDir = validateSyncFolderPath(user.syncFolderPath);
    if (!targetDir) {
      res.status(403).json({ error: 'Папка синхронизации находится вне разрешённого каталога.' });
      return;
    }
    if (!fs.existsSync(targetDir) || !fs.statSync(targetDir).isDirectory()) {
      res.json({ imported: 0, folderPath: user.syncFolderPath, note: 'Папка сохранена для синхронизации на ПК' });
      return;
    }
    const allowedExts = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.mp4', '.mov', '.pdf', '.md', '.txt']);
    let imported = 0;
    const now = new Date().toISOString();
    const scanDirectory = (directory: string, relativeDirectory = ''): void => {
      for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
        const fullPath = path.join(directory, entry.name);
        const relativePath = relativeDirectory ? path.join(relativeDirectory, entry.name) : entry.name;
        if (entry.isDirectory()) {
          scanDirectory(fullPath, relativePath);
          continue;
        }
        if (!entry.isFile()) continue;
      const ext = path.extname(entry.name).toLowerCase();
        if (!allowedExts.has(ext)) continue;
        const buf = fs.readFileSync(fullPath);
        const sha = sha256Buffer(buf);
        if (db.files.some((f) => f.ownerId === user.id && !f.trashed && f.sha256 === sha)) continue;
      const mimeType =
        ext === '.png'
          ? 'image/png'
          : ext === '.webp'
            ? 'image/webp'
            : ext === '.mp4'
              ? 'video/mp4'
              : ext === '.pdf'
                ? 'application/pdf'
                : ext === '.md'
                  ? 'text/markdown'
                  : ext === '.txt'
                    ? 'text/plain'
                    : 'image/jpeg';
        const id = `fil-${crypto.randomUUID()}`;
        const diskName = `${id}${ext}`;
        fs.writeFileSync(path.join(FILES_DIR, diskName), buf);
        db.files.unshift({
          id,
          ownerId: user.id,
          name: sanitizeFileName(entry.name),
          folderId: null,
          albumIds: [],
          deviceFolder: path.dirname(relativePath) === '.' ? path.basename(targetDir) || 'Папка ПК' : path.dirname(relativePath),
          mimeType,
          size: buf.length,
          sha256: sha,
          diskName,
          takenAt: now,
          createdAt: now,
          updatedAt: now,
          starred: false,
          trashed: false,
          locked: false,
          syncState: 'synced',
          cameraMeta: `Папка ПК · ${user.name}`,
          shareToken: null,
          sharePinHash: null,
        });
        imported += 1;
      }
    };
    scanDirectory(targetDir);
    if (imported > 0) writeDb(db);
    res.json({ imported, folderPath: user.syncFolderPath });
  });

  // --- Active Network Device Discovery & QR Pairing ---
  app.get('/api/network/discover', (req: Request, res: Response) => {
    const db = readDb();
    recordPeerFromRequest(req, db);
    res.json({
      devices: getDiscoveredDevicesList(db),
      network: getNetworkInfo(),
    });
  });

  app.post('/api/network/scan', async (req: Request, res: Response) => {
    if (!requireHostRequest(req, res)) return;
    const db = readDb();
    recordPeerFromRequest(req, db);
    const devices = await scanLocalNetworkDevices(db);
    broadcastSyncEvent('network_scan');
    res.json({
      devices,
      network: getNetworkInfo(),
    });
  });

  app.post('/api/pair/ping', express.json(), (req: Request, res: Response) => {
    const db = readDb();
    const hostCaller = isLoopbackRequest(req) || hasWebSession(req, db);
    const code =
      (typeof req.body?.code === 'string' && req.body.code.trim()) ||
      (req.header('X-Pairing-Code') || '').trim();
    if (!hostCaller) {
      // Remote devices must prove they saw the PC screen: the 6-digit pairing code.
      if (isAuthRateLimited(req, 'pair')) {
        res.status(429).json({ error: 'Слишком много попыток. Повторите позже.' });
        return;
      }
      if (!code || !safeEqual(code, db.syncSettings.pairingCode)) {
        noteAuthFailure(req, 'pair');
        res.status(403).json({ error: 'Неверный код подтверждения.', code: 'bad_pair_code' });
        return;
      }
      clearAuthFailures(req, 'pair');
    }
    const userId = resolveUserId(db, req);
    if (!userId) {
      res.status(404).json({ error: 'Пользователь не найден.' });
      return;
    }
    const deviceName = typeof req.body?.deviceName === 'string' ? req.body.deviceName.trim() : undefined;
    recordPeerFromRequest(req, db, { userId, deviceName });
    const issued = hostCaller ? null : issueDeviceToken(userId, db);
    broadcastSyncEvent('peer_connected');
    res.json({
      ok: true,
      userId,
      deviceToken: issued?.token ?? null,
      expiresAt: issued?.expiresAt ?? null,
      devices: getDiscoveredDevicesList(db),
    });
  });

  // --- Wi-Fi Sync Protocol Endpoints (localcloud PC host compatible) ---
  app.get('/api/sync/events', (req: Request, res: Response) => {
    const db = readDb();
    if (!requireSyncAuth(req, res, db)) return;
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

  app.get('/api/sync/handshake', (req: Request, res: Response) => {
    const db = readDb();
    const resolvedId = resolveUserId(db, req);
    if (!resolvedId) {
      res.status(404).json({ error: 'Пользователь не найден.', code: 'unknown_user' });
      return;
    }
    recordPeerFromRequest(req, db, { platform: 'android' });
    const network = getNetworkInfo();
    const activeUser = db.users.find((u) => u.id === resolvedId) || db.users[0];
    res.json({
      service: 'localcloud',
      protocol: 'wifi-sync-v2',
      pcDeviceName: db.syncSettings.pcDeviceName,
      activeUserId: activeUser.id,
      activeUserName: activeUser.name,
      syncFolderPath: activeUser.syncFolderPath,
      mdnsService: network.mdnsService,
      lanUrls: network.lanUrls,
      port: network.port,
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/api/sync/manifest', (req: Request, res: Response) => {
    const db = readDb();
    const ownerId = requireSyncAuth(req, res, db);
    if (!ownerId) return;
    recordPeerFromRequest(req, db, { userId: ownerId });
    const owner = db.users.find((u) => u.id === ownerId);
    const files = db.files
      .filter((f) => f.ownerId === ownerId && !f.trashed)
      .map((f) => ({
        id: f.id,
        name: f.name,
        sha256: f.sha256,
        size: f.size,
        takenAt: f.takenAt,
        deviceFolder: f.deviceFolder,
        physicallyPresent: isUserSyncFilePresent(owner, f),
      }));
    const missingFileCount = files.filter((f) => !f.physicallyPresent).length;
    res.json({
      userId: ownerId,
      files,
      physicalFileCount: countUserSyncFiles(owner),
      trackedFileCount: files.length,
      missingFileCount,
    });
  });

  app.post('/api/sync/photo-times', express.json({ limit: '2mb' }), (req: Request, res: Response) => {
    // Телефон присылает реальные даты съёмки (SHA-256 → takenAt) для уже
    // лежащих на ПК фото: старые загрузки писались временем загрузки, из-за
    // чего порядок на ПК не совпадал с галереей телефона.
    const db = readDb();
    const ownerId = requireSyncAuth(req, res, db);
    if (!ownerId) return;
    recordPeerFromRequest(req, db, { userId: ownerId });
    const items = Array.isArray(req.body?.items) ? req.body.items : [];
    const bySha = new Map(
      db.files
        .filter((f) => f.ownerId === ownerId && !f.trashed)
        .map((f) => [f.sha256, f] as const),
    );
    let updated = 0;
    for (const item of items.slice(0, 5000)) {
      const sha = typeof item?.sha256 === 'string' ? item.sha256 : '';
      const date = typeof item?.takenAt === 'string' ? new Date(item.takenAt) : null;
      if (!sha || !date || Number.isNaN(date.getTime())) continue;
      const file = bySha.get(sha);
      if (!file) continue;
      const iso = date.toISOString();
      if (file.takenAt !== iso) {
        file.takenAt = iso;
        updated += 1;
      }
    }
    if (updated > 0) {
      db.syncSettings.lastSyncAt = new Date().toISOString();
      writeDb(db);
    }
    res.json({ updated });
  });

  app.post('/api/sync/progress', express.json(), (req: Request, res: Response) => {
    const db = readDb();
    const ownerId = requireSyncAuth(req, res, db);
    if (!ownerId) return;
    const progress = Math.max(0, Number(req.body?.progress) || 0);
    const total = Math.max(0, Number(req.body?.total) || 0);
    liveSyncProgress.set(ownerId, { progress, total, updatedAt: Date.now() });
    res.json({ ok: true });
  });

  app.get('/api/sync/progress', (req: Request, res: Response) => {
    const db = readDb();
    const ownerId = requireSyncAuth(req, res, db);
    if (!ownerId) return;
    const value = liveSyncProgress.get(ownerId);
    const active = Boolean(value && Date.now() - value.updatedAt < 15_000 && value.progress < value.total);
    res.json({ active, progress: value?.progress || 0, total: value?.total || 0 });
  });

  app.get('/api/sync/settings', (req: Request, res: Response) => {
    if (!requireHostRequest(req, res)) return;
    const db = readDb();
    res.json({ syncSettings: db.syncSettings });
  });

  app.put('/api/sync/settings', express.json(), (req: Request, res: Response) => {
    if (!requireHostRequest(req, res)) return;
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

  app.post('/api/sync/run', (req: Request, res: Response) => {
    if (!requireHostRequest(req, res)) return;
    const db = readDb();
    const ownerId = resolveUserId(db, req);
    const now = new Date().toISOString();
    let syncedFiles = 0;
    let transferredBytes = 0;
    const missingFiles: string[] = [];

    for (const file of db.files) {
      if (file.ownerId === ownerId && !file.trashed) {
        if (!isUserSyncFilePresent(db.users.find((u) => u.id === ownerId), file)) {
          file.syncState = 'pending';
          missingFiles.push(file.name);
          continue;
        }
        if (file.syncState !== 'synced') {
          file.syncState = 'synced';
          file.updatedAt = now;
          syncedFiles += 1;
          transferredBytes += file.size;
        db.syncLogs.unshift({
          id: `log-${crypto.randomUUID()}`,
          ownerId,
          fileId: file.id,
          fileName: file.name,
          direction: 'mobile_to_pc',
          status: 'synced',
          bytes: file.size,
          timestamp: now,
        });
        }
      }
    }

    db.syncSettings.lastSyncAt = now;
    db.syncLogs = db.syncLogs.slice(0, 60);
    writeDb(db);
    res.json({
      syncedFiles,
      transferredBytes,
      missingFileCount: missingFiles.length,
      missingFiles: missingFiles.slice(0, 20),
      lastSyncAt: now,
      syncLogs: db.syncLogs.filter((l) => l.ownerId === ownerId),
    });
  });

  // Story collections ("stories") for the gallery: the web UI and the Android app
  // send their photo metadata and get the same grouping algorithm back.
  app.post('/api/stories', express.json({ limit: '4mb' }), (req: Request, res: Response) => {
    const db = readDb();
    if (!requireSyncAuth(req, res, db)) return;
    const rawItems = Array.isArray(req.body?.items) ? (req.body.items as unknown[]) : [];
    const items: StoryInputItem[] = [];
    for (const raw of rawItems.slice(0, 8000)) {
      const record = (raw || {}) as Record<string, unknown>;
      const id = typeof record.id === 'string' ? record.id.slice(0, 64) : '';
      if (!id) continue;
      items.push({
        id,
        name: typeof record.name === 'string' ? record.name.slice(0, 255) : '',
        folder: typeof record.folder === 'string' ? record.folder.slice(0, 255) : '',
        takenAt: typeof record.takenAt === 'string' ? record.takenAt.slice(0, 40) : '',
        starred: record.starred === true,
        albumIds: Array.isArray(record.albumIds)
          ? (record.albumIds as unknown[]).filter((a): a is string => typeof a === 'string').slice(0, 32)
          : [],
      });
    }
    const rawAlbums = Array.isArray(req.body?.albums) ? (req.body.albums as unknown[]) : [];
    const albums: StoryAlbumInput[] = [];
    for (const raw of rawAlbums.slice(0, 100)) {
      const record = (raw || {}) as Record<string, unknown>;
      const id = typeof record.id === 'string' ? record.id.slice(0, 64) : '';
      const name = typeof record.name === 'string' ? record.name.slice(0, 120) : '';
      if (!id || !name) continue;
      albums.push({ id, name });
    }
    res.json({ stories: buildStories(items, albums) });
  });

  // A paired phone that deleted local photos asks the server to move the synced
  // copies (matched by SHA-256) into the PC trash, where they stay recoverable.
  app.post('/api/sync/delete', express.json({ limit: '64kb' }), (req: Request, res: Response) => {
    const db = readDb();
    const ownerId = requireSyncAuth(req, res, db);
    if (!ownerId) return;
    const rawHashes = Array.isArray(req.body?.hashes) ? (req.body.hashes as unknown[]) : [];
    const hashes = new Set(
      rawHashes
        .filter((h): h is string => typeof h === 'string' && /^[0-9a-f]{64}$/.test(h))
        .slice(0, 500),
    );
    if (hashes.size === 0) {
      res.json({ trashed: 0 });
      return;
    }
    const now = new Date().toISOString();
    let trashed = 0;
    for (const file of db.files) {
      if (file.ownerId === ownerId && !file.trashed && hashes.has(file.sha256)) {
        file.trashed = true;
        file.shareToken = null;
        file.sharePinHash = null;
        file.updatedAt = now;
        trashed += 1;
      }
    }
    if (trashed > 0) writeDb(db);
    res.json({ trashed });
  });

  // --- Albums CRUD ---
  app.post('/api/albums', express.json(), (req: Request, res: Response) => {
    if (!requireHostRequest(req, res)) return;
    const name = typeof req.body?.name === 'string' ? sanitizeFolderName(req.body.name) : '';
    const fileIds = Array.isArray(req.body?.fileIds) ? (req.body.fileIds as string[]) : [];
    if (!name) {
      res.status(400).json({ error: 'Укажите название альбома.' });
      return;
    }
    const db = readDb();
    const ownerId = resolveUserId(db, req);
    const album: StoredAlbum = {
      id: `alb-${crypto.randomUUID()}`,
      ownerId,
      name,
      coverFileId: fileIds[0] || null,
      createdAt: new Date().toISOString(),
    };
    db.albums.push(album);
    for (const file of db.files) {
      if (file.ownerId === ownerId && fileIds.includes(file.id) && !file.albumIds.includes(album.id)) {
        file.albumIds.push(album.id);
      }
    }
    writeDb(db);
    res.status(201).json({ album });
  });

  app.patch('/api/albums/:id', express.json(), (req: Request, res: Response) => {
    if (!requireHostRequest(req, res)) return;
    const db = readDb();
    const ownerId = resolveUserId(db, req);
    const album = db.albums.find((a) => a.id === req.params.id && a.ownerId === ownerId);
    if (!album) {
      res.status(404).json({ error: 'Альбом не найден.' });
      return;
    }
    if (typeof req.body?.name === 'string') {
      album.name = sanitizeFolderName(req.body.name);
    }
    if (typeof req.body?.addFileId === 'string') {
      const f = db.files.find((item) => item.id === req.body.addFileId && item.ownerId === ownerId);
      if (f && !f.albumIds.includes(album.id)) {
        f.albumIds.push(album.id);
        if (!album.coverFileId) album.coverFileId = f.id;
      }
    }
    if (typeof req.body?.removeFileId === 'string') {
      const f = db.files.find((item) => item.id === req.body.removeFileId && item.ownerId === ownerId);
      if (f) {
        f.albumIds = f.albumIds.filter((id) => id !== album.id);
      }
    }
    writeDb(db);
    res.json({ album });
  });

  app.delete('/api/albums/:id', (req: Request, res: Response) => {
    if (!requireHostRequest(req, res)) return;
    const db = readDb();
    const ownerId = resolveUserId(db, req);
    const idx = db.albums.findIndex((a) => a.id === req.params.id && a.ownerId === ownerId);
    if (idx === -1) {
      res.status(404).json({ error: 'Альбом не найден.' });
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
    if (!requireHostRequest(req, res)) return;
    const db = readDb();
    const pin = typeof req.body?.pin === 'string' ? req.body.pin.trim() : '';
    if (pin.length < 4) {
      res.status(400).json({ error: 'PIN-код должен содержать минимум 4 цифры.' });
      return;
    }
    if (db.lockedPinHash) {
      const currentPin = typeof req.body?.currentPin === 'string' ? req.body.currentPin.trim() : '';
      if (!currentPin || !verifyPinHash(currentPin, db.lockedPinHash)) {
        res.status(403).json({ error: 'Для смены PIN-кода укажите текущий PIN.' });
        return;
      }
    }
    db.lockedPinHash = hashPin(pin);
    writeDb(db);
    setLockedUnlockCookie(res, db);
    res.json({ hasLockedPin: true });
  });

  app.post('/api/locked/verify', express.json(), (req: Request, res: Response) => {
    if (isAuthRateLimited(req, 'locked')) {
      res.status(429).json({ error: 'Слишком много попыток. Повторите через несколько минут.' });
      return;
    }
    const db = readDb();
    if (!db.lockedPinHash) {
      res.json({ verified: true });
      return;
    }
    const pin = typeof req.body?.pin === 'string' ? req.body.pin.trim() : '';
    if (!verifyPinHash(pin, db.lockedPinHash)) {
      noteAuthFailure(req, 'locked');
      res.status(403).json({ error: 'Неверный PIN-код.' });
      return;
    }
    clearAuthFailures(req, 'locked');
    setLockedUnlockCookie(res, db);
    res.json({ verified: true });
  });

  app.delete('/api/locked/pin', express.json(), (req: Request, res: Response) => {
    if (!requireHostRequest(req, res)) return;
    const db = readDb();
    if (!db.lockedPinHash) {
      res.json({ hasLockedPin: false });
      return;
    }
    const currentPin = typeof req.body?.currentPin === 'string' ? req.body.currentPin.trim() : '';
    if (!verifyPinHash(currentPin, db.lockedPinHash)) {
      res.status(403).json({ error: 'Неверный PIN-код.' });
      return;
    }
    db.lockedPinHash = null;
    writeDb(db);
    res.setHeader('Set-Cookie', 'lc_locked=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0');
    res.json({ hasLockedPin: false });
  });

  // --- Folders CRUD ---
  app.post('/api/folders', express.json(), (req: Request, res: Response) => {
    if (!requireHostRequest(req, res)) return;
    const name = typeof req.body?.name === 'string' ? sanitizeFolderName(req.body.name) : '';
    const parentId = typeof req.body?.parentId === 'string' ? req.body.parentId : null;
    if (!name) {
      res.status(400).json({ error: 'Укажите название папки.' });
      return;
    }
    const db = readDb();
    const ownerId = resolveUserId(db, req);
    const folder: StoredFolder = {
      id: `fld-${crypto.randomUUID()}`,
      ownerId,
      name,
      parentId,
      createdAt: new Date().toISOString(),
    };
    db.folders.push(folder);
    writeDb(db);
    res.status(201).json({ folder });
  });

  app.patch('/api/folders/:id', express.json(), (req: Request, res: Response) => {
    if (!requireHostRequest(req, res)) return;
    const db = readDb();
    const ownerId = resolveUserId(db, req);
    const folder = db.folders.find((f) => f.id === req.params.id && f.ownerId === ownerId);
    if (!folder) {
      res.status(404).json({ error: 'Папка не найдена.' });
      return;
    }
    if (typeof req.body?.name === 'string') {
      folder.name = sanitizeFolderName(req.body.name);
    }
    writeDb(db);
    res.json({ folder });
  });

  app.delete('/api/folders/:id', (req: Request, res: Response) => {
    if (!requireHostRequest(req, res)) return;
    const db = readDb();
    const ownerId = resolveUserId(db, req);
    const folderId = req.params.id;
    const idx = db.folders.findIndex((f) => f.id === folderId && f.ownerId === ownerId);
    if (idx === -1) {
      res.status(404).json({ error: 'Папка не найдена.' });
      return;
    }
    db.folders.splice(idx, 1);
    for (const file of db.files) {
      if (file.ownerId === ownerId && file.folderId === folderId) {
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
      const uploadLimit = isUploadRateLimited(req);
      if (uploadLimit.limited) {
        res.setHeader('Retry-After', String(uploadLimit.retryAfterSec));
        res.status(429).json({ error: 'Слишком много загрузок. Повторите позже.' });
        return;
      }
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
      // Phones send the real capture time (MediaStore DATE_TAKEN) so the PC
      // timeline shows photos in exactly the same order as the phone gallery.
      const takenAtHeader = req.header('X-File-Taken-At') || '';
      const takenAtDate = takenAtHeader ? new Date(takenAtHeader) : null;
      const albumHeader = req.header('X-Album-Id');
      const syncOrigin = req.header('X-Sync-Origin') === 'pc' ? 'pc_to_mobile' : 'mobile_to_pc';
      const mimeType = (req.header('X-Mime-Type') || 'application/octet-stream').slice(0, 120);
      const buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      const sha = sha256Buffer(buffer);

      const db = readDb();
      const ownerId = requireSyncAuth(req, res, db);
      if (!ownerId) return;
      const ownerProfile = db.users.find((u) => u.id === ownerId);
      recordPeerFromRequest(req, db, { userId: ownerId });

      if (folderId && !db.folders.some((f) => f.id === folderId && f.ownerId === ownerId)) {
        res.status(400).json({ error: 'Целевая папка не найдена.' });
        return;
      }

      if (db.syncSettings.conflictPolicy === 'skip_hash') {
        const duplicate = db.files.find(
          (f) => f.ownerId === ownerId && !f.trashed && f.sha256 === sha,
        );
        if (duplicate) {
          const mirrored = mirrorFileToUserSyncFolder(
            ownerProfile,
            duplicate.name,
            buffer,
            duplicate.deviceFolder || deviceFolder,
          );
          if (!mirrored) {
            res.status(500).json({ error: 'Не удалось сохранить файл в папку синхронизации на ПК.' });
            return;
          }
          // Дубликат уже есть в библиотеке — обновляем дату съёмки, если телефон
          // прислал её (порядок фото на ПК должен совпадать с телефоном).
          if (takenAtDate && !Number.isNaN(takenAtDate.getTime())) {
            const iso = takenAtDate.toISOString();
            if (duplicate.takenAt !== iso) {
              duplicate.takenAt = iso;
              writeDb(db);
            }
          }
          res.status(200).json({ file: toPublicFile(duplicate), deduplicated: true });
          return;
        }
      }

      if (!mirrorFileToUserSyncFolder(ownerProfile, name, buffer, deviceFolder)) {
        res.status(500).json({ error: 'Не удалось сохранить файл в папку синхронизации на ПК.' });
        return;
      }
      const id = `fil-${crypto.randomUUID()}`;
      const ext = getSafeExtension(name, mimeType);
      const diskName = `${id}${ext}`;
      const filePath = path.join(FILES_DIR, diskName);

      fs.writeFileSync(filePath, buffer);

      const now = new Date().toISOString();
      const takenAt =
        takenAtDate && !Number.isNaN(takenAtDate.getTime())
          ? takenAtDate.toISOString()
          : now;
      const syncState: SyncState = db.syncSettings.enabled ? 'synced' : 'pending';
      const albumIds =
        albumHeader && db.albums.some((a) => a.id === albumHeader && a.ownerId === ownerId)
          ? [albumHeader]
          : [];

      const newFile: StoredFile = {
        id,
        ownerId,
        name,
        folderId,
        albumIds,
        deviceFolder,
        mimeType,
        size: buffer.length,
        sha256: sha,
        diskName,
        takenAt,
        createdAt: now,
        updatedAt: now,
        starred: false,
        trashed: false,
        locked: false,
        syncState,
        cameraMeta:
          syncOrigin === 'pc_to_mobile'
            ? `ПК · ${ownerProfile?.name || 'LocalCloud'}`
            : mimeType.startsWith('image/')
              ? `Телефон · Оригинал`
              : null,
        shareToken: null,
        sharePinHash: null,
      };
      db.files.unshift(newFile);
      if (syncState === 'synced') {
        db.syncLogs.unshift({
          id: `log-${crypto.randomUUID()}`,
          ownerId,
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
    if (!requireHostRequest(req, res)) return;
    const rawName = typeof req.body?.name === 'string' ? req.body.name : 'Новая заметка.md';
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
    const ownerId = resolveUserId(db, req);
    if (!ownerId) {
      res.status(404).json({ error: 'Пользователь не найден.' });
      return;
    }
    const id = `fil-${crypto.randomUUID()}`;
    const ext = getSafeExtension(name, mimeType);
    const diskName = `${id}${ext}`;
    const filePath = path.join(FILES_DIR, diskName);

    const buf = Buffer.from(content, 'utf8');
    fs.writeFileSync(filePath, buf);
    const ownerProfile = db.users.find((u) => u.id === ownerId);
    mirrorFileToUserSyncFolder(ownerProfile, name, buf);
    const now = new Date().toISOString();

    const newFile: StoredFile = {
      id,
      ownerId,
      name,
      folderId: folderId && db.folders.some((f) => f.id === folderId && f.ownerId === ownerId) ? folderId : null,
      albumIds: [],
      deviceFolder: 'Документы',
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
    if (!requireHostRequest(req, res)) return;
    const ids = Array.isArray(req.body?.ids) ? (req.body.ids as string[]) : [];
    const action = typeof req.body?.action === 'string' ? req.body.action : '';
    const albumId = typeof req.body?.albumId === 'string' ? req.body.albumId : null;
    if (ids.length === 0 || !action) {
      res.status(400).json({ error: 'Не указаны файлы или действие.' });
      return;
    }

    const db = readDb();
    const ownerId = resolveUserId(db, req);
    const now = new Date().toISOString();
    for (const file of db.files) {
      if (file.ownerId !== ownerId || !ids.includes(file.id)) continue;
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
          id: `log-${crypto.randomUUID()}`,
          ownerId,
          fileId: file.id,
          fileName: file.name,
          direction: 'mobile_to_pc',
          status: 'synced',
          bytes: file.size,
          timestamp: now,
        });
      }
      if (action === 'add_to_album' && albumId && db.albums.some((a) => a.id === albumId && a.ownerId === ownerId)) {
        if (!file.albumIds.includes(albumId)) file.albumIds.push(albumId);
      }
      file.updatedAt = now;
    }
    db.syncLogs = db.syncLogs.slice(0, 60);
    writeDb(db);
    res.json({ ok: true });
  });

  app.get('/api/files/:id/content', (req: Request, res: Response) => {
    const db = readDb();
    const ownerId = resolveUserId(db, req);
    const file = db.files.find((f) => f.id === req.params.id && f.ownerId === ownerId);
    if (!file) {
      res.status(404).json({ error: 'File not found.' });
      return;
    }
    if (file.locked && !hasLockedUnlock(req, db)) {
      res.status(403).json({ error: 'PIN required for the locked folder.', code: 'locked' });
      return;
    }
    const filePath = fileDiskPath(file);
    if (!fs.existsSync(filePath)) {
      res.status(404).json({ error: 'File payload missing on disk.' });
      return;
    }

    const mime = file.mimeType || 'application/octet-stream';
    res.setHeader('Content-Type', mime);
    // HTML/SVG can execute scripts when rendered inline — always force download.
    const scriptable = /^(text\/html|image\/svg\+xml)/i.test(mime);
    const disposition = req.query.download === '1' || scriptable ? 'attachment' : 'inline';
    const encodedName = encodeURIComponent(file.name);
    res.setHeader('Content-Disposition', `${disposition}; filename*=UTF-8''${encodedName}`);
    fs.createReadStream(filePath).pipe(res);
  });

  app.patch('/api/files/:id', express.json({ limit: '5mb' }), (req: Request, res: Response) => {
    if (!requireHostRequest(req, res)) return;
    const db = readDb();
    const ownerId = resolveUserId(db, req);
    const file = db.files.find((f) => f.id === req.params.id && f.ownerId === ownerId);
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
      } else if (
        typeof req.body.folderId === 'string' &&
        db.folders.some((f) => f.id === req.body.folderId && f.ownerId === ownerId)
      ) {
        file.folderId = req.body.folderId;
      }
    }
    if (Array.isArray(req.body?.albumIds)) {
      const ownedAlbumIds = new Set(db.albums.filter((a) => a.ownerId === ownerId).map((a) => a.id));
      file.albumIds = req.body.albumIds.filter(
        (aid: unknown) => typeof aid === 'string' && ownedAlbumIds.has(aid),
      );
    }
    if (typeof req.body?.starred === 'boolean') {
      file.starred = req.body.starred;
    }
    if (typeof req.body?.locked === 'boolean') {
      file.locked = req.body.locked;
    }
    if (typeof req.body?.content === 'string') {
      const filePath = fileDiskPath(file);
      const buf = Buffer.from(req.body.content, 'utf8');
      fs.writeFileSync(filePath, buf);
      file.size = buf.length;
      file.sha256 = sha256Buffer(buf);
    }
    if (typeof req.body?.imageDataUrl === 'string' && req.body.imageDataUrl.startsWith('data:image/')) {
      const parts = req.body.imageDataUrl.split(',');
      if (parts[1]) {
        const buf = Buffer.from(parts[1], 'base64');
        const filePath = fileDiskPath(file);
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
    if (!requireHostRequest(req, res)) return;
    const db = readDb();
    const ownerId = resolveUserId(db, req);
    const file = db.files.find((f) => f.id === req.params.id && f.ownerId === ownerId);
    if (!file) {
      res.status(404).json({ error: 'File not found.' });
      return;
    }
    file.trashed = false;
    if (file.folderId && !db.folders.some((f) => f.id === file.folderId && f.ownerId === ownerId)) {
      file.folderId = null;
    }
    file.updatedAt = new Date().toISOString();
    writeDb(db);
    res.json({ file: toPublicFile(file) });
  });

  app.delete('/api/files/:id', (req: Request, res: Response) => {
    if (!requireHostRequest(req, res)) return;
    const db = readDb();
    const ownerId = resolveUserId(db, req);
    const idx = db.files.findIndex((f) => f.id === req.params.id && f.ownerId === ownerId);
    if (idx === -1) {
      res.status(404).json({ error: 'File not found.' });
      return;
    }
    const permanent = req.query.permanent === 'true' || db.files[idx].trashed;
    if (permanent) {
      const [removed] = db.files.splice(idx, 1);
      const filePath = fileDiskPath(removed);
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

  app.post('/api/trash/empty', (req: Request, res: Response) => {
    if (!requireHostRequest(req, res)) return;
    const db = readDb();
    const ownerId = resolveUserId(db, req);
    const kept: StoredFile[] = [];
    for (const f of db.files) {
      if (f.ownerId === ownerId && f.trashed) {
        const filePath = fileDiskPath(f);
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
    if (isAuthRateLimited(req, 'share')) {
      res.status(429).json({ error: 'Too many attempts. Try again later.' });
      return;
    }
    const db = readDb();
    const file = db.files.find((f) => f.shareToken === req.params.token && !f.trashed);
    if (!file) {
      res.status(404).json({ error: 'Shared link not found.' });
      return;
    }
    if (file.sharePinHash) {
      const pin = typeof req.body?.pin === 'string' ? req.body.pin.trim() : '';
      if (!verifyPinHash(pin, file.sharePinHash)) {
        noteAuthFailure(req, 'share');
        res.status(403).json({ error: 'Incorrect PIN.' });
        return;
      }
      clearAuthFailures(req, 'share');
      setShareUnlockCookie(res, file.shareToken!, file.sharePinHash);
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
    if (file.sharePinHash && !hasShareUnlock(req, file.shareToken!, file.sharePinHash)) {
      res.status(403).json({ error: 'PIN required.' });
      return;
    }
    const filePath = fileDiskPath(file);
    if (!fs.existsSync(filePath)) {
      res.status(404).json({ error: 'Shared file missing.' });
      return;
    }
    const mime = file.mimeType || 'application/octet-stream';
    res.setHeader('Content-Type', mime);
    // HTML/SVG can execute scripts when rendered inline — always force download.
    const scriptable = /^(text\/html|image\/svg\+xml)/i.test(mime);
    const disposition = req.query.download === '1' || scriptable ? 'attachment' : 'inline';
    const encodedName = encodeURIComponent(file.name);
    res.setHeader('Content-Disposition', `${disposition}; filename*=UTF-8''${encodedName}`);
    fs.createReadStream(filePath).pipe(res);
  });

  // --- Native Android Kotlin Project Inspection & ZIP Export ---
  app.get('/api/android-project/files', (req: Request, res: Response) => {
    if (!requireHostRequest(req, res)) return;
    const files = collectAndroidFiles(ANDROID_DIR, ANDROID_DIR);
    res.json({ files });
  });

  app.get('/api/android-project.zip', (req: Request, res: Response) => {
    if (!requireHostRequest(req, res)) return;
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
  app.get('/api/desktop-project.zip', (req: Request, res: Response) => {
    if (!requireHostRequest(req, res)) return;
    const prefix = 'LocalCloudDesktop-EXE';
    const rootFiles = [
      'package.json',
      'server.ts',
      'tsconfig.json',
      'vite.config.ts',
      'index.html',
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
