import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Code2,
  Download,
  FolderSync,
  RefreshCw,
  Smartphone,
  Wifi,
} from 'lucide-react';
import type {
  AndroidProjectFile,
  SyncLogEntry,
  VaultNetworkInfo,
  VaultStorageStats,
  WifiSyncSettings,
} from '../types/vault';
import { downloadZipArchive, fetchAndroidProjectFiles, testPcHandshake } from '../lib/api';
import { formatBytes, formatShortDate } from '../lib/format';
import { QrCodeBlock } from './QrCodeBlock';

interface SyncSettingsPanelProps {
  settings: WifiSyncSettings;
  stats: VaultStorageStats | null;
  network: VaultNetworkInfo | null;
  syncLogs: SyncLogEntry[];
  contained?: boolean;
  onUpdateSettings: (patch: Partial<WifiSyncSettings>) => Promise<void>;
  onSyncNow: () => Promise<void>;
}

export function SyncSettingsPanel({
  settings,
  stats,
  network,
  syncLogs,
  contained = false,
  onUpdateSettings,
  onSyncNow,
}: SyncSettingsPanelProps) {
  const [hostDraft, setHostDraft] = useState(settings.pcHostUrl);
  const [ssidInput, setSsidInput] = useState('');
  const [handshakeStatus, setHandshakeStatus] = useState<string | null>(null);
  const [syncingNow, setSyncingNow] = useState(false);

  const [androidFiles, setAndroidFiles] = useState<AndroidProjectFile[]>([]);
  const [selectedAndroidPath, setSelectedAndroidPath] = useState<string | null>(null);
  const [showAndroidCode, setShowAndroidCode] = useState(false);
  const [downloadingArchive, setDownloadingArchive] = useState<'win' | 'android' | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);

  useEffect(() => {
    setHostDraft(settings.pcHostUrl);
  }, [settings.pcHostUrl]);

  const handleLoadAndroidFiles = async () => {
    if (androidFiles.length === 0) {
      const files = await fetchAndroidProjectFiles();
      setAndroidFiles(files);
      if (files[0]) setSelectedAndroidPath(files[0].path);
    }
    setShowAndroidCode((v) => !v);
  };

  const handleHandshake = async () => {
    await onUpdateSettings({ pcHostUrl: hostDraft.trim() });
    try {
      const res = await testPcHandshake(hostDraft.trim());
      setHandshakeStatus(`Connected to ${res.pcDeviceName} (${res.protocol})`);
    } catch {
      setHandshakeStatus('Host unreachable from browser');
    }
  };

  const handleRunSync = async () => {
    setSyncingNow(true);
    try {
      await onSyncNow();
    } finally {
      setSyncingNow(false);
    }
  };

  const activePairUrl = window.location.origin;
  const selectedFile = androidFiles.find((f) => f.path === selectedAndroidPath) || androidFiles[0];

  return (
    <div className="space-y-5 max-w-5xl">
      {/* Top Status & Sync Trigger */}
      <section className={`rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 ${contained ? '' : 'sm:p-6'} flex flex-col ${contained ? '' : 'sm:flex-row sm:items-center'} justify-between gap-4`}>
        <div className="space-y-1">
          <div className="flex items-center gap-2.5">
            <Wifi className="w-5 h-5 text-blue-600 dark:text-blue-400" />
            <h2 className="text-base sm:text-lg font-semibold font-display">Wi-Fi Backup to PC</h2>
          </div>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 tabular-nums">
            {stats?.syncedCount ?? 0} backed up <span aria-hidden="true">·</span>{' '}
            {stats?.pendingCount ?? 0} pending <span aria-hidden="true">·</span>{' '}
            {settings.lastSyncAt ? `Last sync ${formatShortDate(settings.lastSyncAt)}` : 'Never synced'}
          </p>
        </div>

        <div className="flex items-center gap-2.5 shrink-0 flex-wrap">
          <button
            type="button"
            onClick={() => onUpdateSettings({ enabled: !settings.enabled })}
            className={`px-3.5 py-2 rounded-xl text-xs font-medium min-h-[44px] border transition-colors ${
              settings.enabled
                ? 'border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
            }`}
          >
            {settings.enabled ? 'Auto-Sync On' : 'Auto-Sync Paused'}
          </button>

          <button
            type="button"
            disabled={syncingNow}
            onClick={handleRunSync}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium min-h-[44px] whitespace-nowrap disabled:opacity-60"
          >
            <RefreshCw className={`w-4 h-4 ${syncingNow ? 'animate-spin' : ''}`} />
            <span>{syncingNow ? 'Syncing...' : 'Sync Now'}</span>
          </button>
        </div>
      </section>

      {/* Two-Column Settings Grid */}
      <div className={`grid grid-cols-1 ${contained ? '' : 'lg:grid-cols-2'} gap-5`}>
        {/* PC Host & mDNS Discovery */}
        <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4">
          <h3 className="text-sm font-semibold font-display">PC Host & Wi-Fi Discovery</h3>

          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
              localcloud PC Endpoint URL
            </label>
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={hostDraft}
                onChange={(e) => setHostDraft(e.target.value)}
                className="flex-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2.5 text-xs font-mono min-h-[44px]"
              />
              <button
                type="button"
                onClick={handleHandshake}
                className="px-4 py-2.5 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-medium min-h-[44px] whitespace-nowrap"
              >
                Test Link
              </button>
            </div>
            {handshakeStatus && (
              <p className="text-xs text-blue-600 dark:text-blue-400 flex items-center gap-1.5 pt-1">
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>{handshakeStatus}</span>
              </p>
            )}
          </div>

          <div className="flex items-center justify-between py-2 border-t border-slate-100 dark:border-slate-800">
            <div>
              <p className="text-sm font-medium">mDNS Auto-Discovery</p>
              <p className="text-xs text-slate-500 font-mono">
                {network?.mdnsService || '_localcloud._tcp.local.'}
              </p>
            </div>
            <input
              type="checkbox"
              checked={settings.discoveryMdns}
              onChange={(e) => onUpdateSettings({ discoveryMdns: e.target.checked })}
              className="w-5 h-5 accent-blue-600"
            />
          </div>

          <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-4">
            <div className="space-y-1">
              <p className="text-sm font-medium">Mobile QR Pairing</p>
              <p className="text-xs text-slate-500">
                Pairing PIN: <span className="font-mono font-semibold">{settings.pairingCode}</span>
              </p>
            </div>
            <QrCodeBlock value={activePairUrl} size={96} />
          </div>
        </section>

        {/* Wi-Fi, Battery & Quality Rules */}
        <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4">
          <h3 className="text-sm font-semibold font-display">Transfer & Quality Policy</h3>

          <label className="flex items-center justify-between py-1.5 cursor-pointer min-h-[44px]">
            <div>
              <span className="block text-sm font-medium">Sync over Wi-Fi only</span>
              <span className="block text-xs text-slate-500">Block cellular background transfers</span>
            </div>
            <input
              type="checkbox"
              checked={settings.wifiOnly}
              onChange={(e) => onUpdateSettings({ wifiOnly: e.target.checked })}
              className="w-5 h-5 accent-blue-600"
            />
          </label>

          <label className="flex items-center justify-between py-1.5 cursor-pointer min-h-[44px]">
            <div>
              <span className="block text-sm font-medium">Only while charging</span>
              <span className="block text-xs text-slate-500">Wait for charger before large batches</span>
            </div>
            <input
              type="checkbox"
              checked={settings.chargingOnly}
              onChange={(e) => onUpdateSettings({ chargingOnly: e.target.checked })}
              className="w-5 h-5 accent-blue-600"
            />
          </label>

          <div className="flex items-center justify-between gap-4 py-1.5 min-h-[44px]">
            <div>
              <span className="block text-sm font-medium">Upload Quality</span>
              <span className="block text-xs text-slate-500">Original vs compressed transfer</span>
            </div>
            <select
              value={settings.uploadQuality}
              onChange={(e) =>
                onUpdateSettings({
                  uploadQuality: e.target.value as 'original' | 'storage_saver',
                })
              }
              className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs font-medium min-h-[40px]"
            >
              <option value="original">Original Quality</option>
              <option value="storage_saver">Storage Saver</option>
            </select>
          </div>

          <div className="flex items-center justify-between gap-4 py-1.5 min-h-[44px]">
            <div>
              <span className="block text-sm font-medium">Conflict Resolution</span>
              <span className="block text-xs text-slate-500">SHA-256 hash comparison</span>
            </div>
            <select
              value={settings.conflictPolicy}
              onChange={(e) =>
                onUpdateSettings({
                  conflictPolicy: e.target.value as 'skip_hash' | 'keep_both' | 'overwrite',
                })
              }
              className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs font-medium min-h-[40px]"
            >
              <option value="skip_hash">Skip Duplicates (SHA-256)</option>
              <option value="keep_both">Keep Both</option>
              <option value="overwrite">Overwrite PC Copy</option>
            </select>
          </div>

          <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2">
            <span className="block text-xs font-medium text-slate-600 dark:text-slate-400">
              Trusted Wi-Fi SSIDs
            </span>
            <div className="flex flex-wrap gap-2 items-center">
              {settings.allowedSsids.map((ssid) => (
                <button
                  key={ssid}
                  type="button"
                  onClick={() =>
                    onUpdateSettings({
                      allowedSsids: settings.allowedSsids.filter((s) => s !== ssid),
                    })
                  }
                  className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-mono hover:border-rose-400"
                >
                  {ssid} ×
                </button>
              ))}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const clean = ssidInput.trim();
                  if (!clean || settings.allowedSsids.includes(clean)) return;
                  onUpdateSettings({ allowedSsids: [...settings.allowedSsids, clean] });
                  setSsidInput('');
                }}
                className="flex items-center gap-1.5"
              >
                <input
                  type="text"
                  placeholder="Add SSID..."
                  value={ssidInput}
                  onChange={(e) => setSsidInput(e.target.value)}
                  className="w-28 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1 text-xs"
                />
                <button
                  type="submit"
                  className="px-2.5 py-1 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-medium"
                >
                  Add
                </button>
              </form>
            </div>
          </div>
        </section>

        {/* Device Folders to Sync */}
        <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-3">
          <div className="flex items-center gap-2">
            <FolderSync className="w-4 h-4 text-blue-600" />
            <h3 className="text-sm font-semibold font-display">Android Device Folders</h3>
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {settings.syncFolders.map((folder) => (
              <label
                key={folder.path}
                className="flex items-center justify-between py-3 cursor-pointer min-h-[52px]"
              >
                <div>
                  <span className="block text-sm font-medium">{folder.label}</span>
                  <span className="block text-xs font-mono text-slate-500">{folder.path}</span>
                </div>
                <input
                  type="checkbox"
                  checked={folder.enabled}
                  onChange={(e) =>
                    onUpdateSettings({
                      syncFolders: settings.syncFolders.map((item) =>
                        item.path === folder.path ? { ...item, enabled: e.target.checked } : item,
                      ),
                    })
                  }
                  className="w-5 h-5 accent-blue-600"
                />
              </label>
            ))}
          </div>
        </section>

        {/* Recent Wi-Fi Transfer Activity */}
        <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-3">
          <h3 className="text-sm font-semibold font-display">Recent Sync Activity</h3>
          {syncLogs.length === 0 ? (
            <p className="text-xs text-slate-500 py-6 text-center">No transfers recorded yet.</p>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-64 overflow-y-auto">
              {syncLogs.slice(0, 12).map((entry) => (
                <div key={entry.id} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                  <div className="min-w-0">
                    <p className="font-medium text-slate-900 dark:text-slate-100 truncate">
                      {entry.fileName}
                    </p>
                    <p className="text-slate-500 tabular-nums">
                      {entry.status === 'synced' ? 'Synced to PC' : entry.status} ·{' '}
                      {formatShortDate(entry.timestamp)}
                    </p>
                  </div>
                  <span className="font-mono tabular-nums text-slate-600 dark:text-slate-400 shrink-0">
                    {formatBytes(entry.bytes)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Native Android APK & Windows EXE Build Packages */}
      <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <Smartphone className="w-5 h-5 text-blue-600 dark:text-blue-400 mt-0.5 shrink-0" />
            <div>
              <h3 className="text-base font-semibold font-display">
                Ready-to-Build Android (.apk) & Windows (.exe) Packages
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Includes Kotlin Jetpack Compose APK project (`./gradlew assembleDebug`), Electron Windows EXE host (`npm run dist:win`), and GitHub Actions workflow to compile both binaries.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleLoadAndroidFiles}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium min-h-[44px] whitespace-nowrap"
            >
              <Code2 className="w-4 h-4" />
              <span>{showAndroidCode ? 'Hide Source' : 'Inspect Kotlin'}</span>
            </button>
            <button
              type="button"
              disabled={downloadingArchive !== null}
              onClick={async () => {
                setDownloadingArchive('win');
                setDownloadError(null);
                try {
                  await downloadZipArchive('/api/desktop-project.zip', 'LocalCloudDesktop-EXE.zip');
                } catch (err) {
                  setDownloadError(err instanceof Error ? err.message : 'Download failed.');
                } finally {
                  setDownloadingArchive(null);
                }
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium min-h-[44px] whitespace-nowrap disabled:opacity-60"
            >
              <Download className="w-4 h-4" />
              <span>{downloadingArchive === 'win' ? 'Preparing...' : 'Windows EXE ZIP'}</span>
            </button>
            <button
              type="button"
              disabled={downloadingArchive !== null}
              onClick={async () => {
                setDownloadingArchive('android');
                setDownloadError(null);
                try {
                  await downloadZipArchive('/api/android-project.zip', 'LocalCloudMobile-Android.zip');
                } catch (err) {
                  setDownloadError(err instanceof Error ? err.message : 'Download failed.');
                } finally {
                  setDownloadingArchive(null);
                }
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium min-h-[44px] whitespace-nowrap disabled:opacity-60"
            >
              <Download className="w-4 h-4" />
              <span>{downloadingArchive === 'android' ? 'Preparing...' : 'Android APK ZIP'}</span>
            </button>
          </div>
        </div>
        {downloadError && (
          <p className="text-xs text-rose-600 dark:text-rose-400">{downloadError}</p>
        )}

        {showAndroidCode && androidFiles.length > 0 && (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-3 border-t border-slate-200 dark:border-slate-800">
            <div className="space-y-1 max-h-80 overflow-y-auto pr-1">
              {androidFiles.map((f) => (
                <button
                  key={f.path}
                  type="button"
                  onClick={() => setSelectedAndroidPath(f.path)}
                  className={`w-full text-left px-3 py-2 rounded-lg text-xs font-mono truncate transition-colors ${
                    selectedFile?.path === f.path
                      ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 font-semibold'
                      : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  {f.path}
                </button>
              ))}
            </div>
            <div className="md:col-span-2 rounded-xl bg-slate-950 text-slate-100 p-4 max-h-80 overflow-auto">
              <pre className="text-xs font-mono leading-relaxed whitespace-pre">
                {selectedFile?.content}
              </pre>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}

