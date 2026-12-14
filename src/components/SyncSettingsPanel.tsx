import { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Download,
  FolderOpen,
  FolderSync,
  Laptop,
  Radar,
  RefreshCw,
  Smartphone,
  Wifi,
} from 'lucide-react';
import type {
  DiscoveredDevice,
  SyncLogEntry,
  UserProfile,
  VaultNetworkInfo,
  VaultStorageStats,
  WifiSyncSettings,
} from '../types/vault';
import { downloadZipArchive, testPcHandshake } from '../lib/api';
import { formatBytes, formatShortDate, pluralizeItems } from '../lib/format';
import { QrCodeBlock } from './QrCodeBlock';
import { WebAccessPanel } from './WebAccessPanel';

interface SyncSettingsPanelProps {
  currentUser: UserProfile;
  settings: WifiSyncSettings;
  stats: VaultStorageStats | null;
  network: VaultNetworkInfo | null;
  discoveredDevices: DiscoveredDevice[];
  syncLogs: SyncLogEntry[];
  syncTestResults: Array<{ step: string; ok: boolean; detail: string }>;
  runningSyncTest: boolean;
  onUpdateUserFolder: (userId: string, syncFolderPath: string) => Promise<void>;
  onScanUserFolder: (userId: string) => Promise<void>;
  onImportDirectoryFiles: (files: FileList, folderLabel: string) => Promise<void>;
  onScanNetwork: () => Promise<void>;
  onUpdateSettings: (patch: Partial<WifiSyncSettings>) => Promise<void>;
  onSyncNow: () => Promise<void>;
  onRunSyncTest: () => Promise<void>;
}

export function SyncSettingsPanel({
  currentUser,
  settings,
  stats,
  network,
  discoveredDevices,
  syncLogs,
  syncTestResults,
  runningSyncTest,
  onUpdateUserFolder,
  onScanUserFolder,
  onImportDirectoryFiles,
  onScanNetwork,
  onUpdateSettings,
  onSyncNow,
  onRunSyncTest,
}: SyncSettingsPanelProps) {
  const [folderDraft, setFolderDraft] = useState(currentUser.syncFolderPath);
  const [savingFolder, setSavingFolder] = useState(false);
  const [scanningFolder, setScanningFolder] = useState(false);
  const [scanningNetwork, setScanningNetwork] = useState(false);
  const [syncingNow, setSyncingNow] = useState(false);
  const [handshakeStatus, setHandshakeStatus] = useState<string | null>(null);
  const [downloadingArchive, setDownloadingArchive] = useState<'win' | 'android' | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const folderPickerRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setFolderDraft(currentUser.syncFolderPath);
  }, [currentUser.id, currentUser.syncFolderPath]);

  const handleSaveFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!folderDraft.trim()) return;
    setSavingFolder(true);
    try {
      await onUpdateUserFolder(currentUser.id, folderDraft.trim());
    } finally {
      setSavingFolder(false);
    }
  };

  const handlePickPcFolder = async () => {
    const pickerApi = (
      window as Window & {
        showDirectoryPicker?: () => Promise<{ name: string }>;
      }
    ).showDirectoryPicker;

    if (typeof pickerApi === 'function') {
      try {
        const handle = await pickerApi();
        const chosenPath = `Выбрано с ПК: ${handle.name}`;
        setFolderDraft(chosenPath);
        await onUpdateUserFolder(currentUser.id, chosenPath);
        folderPickerRef.current?.click();
        return;
      } catch {
        // Пользователь закрыл диалог или браузер переключён на fallback
      }
    }
    folderPickerRef.current?.click();
  };

  const handleRunScanFolder = async () => {
    setScanningFolder(true);
    try {
      await onScanUserFolder(currentUser.id);
    } finally {
      setScanningFolder(false);
    }
  };

  const handleRunNetworkScan = async () => {
    setScanningNetwork(true);
    try {
      await onScanNetwork();
      const hs = await testPcHandshake().catch(() => null);
      if (hs) {
        setHandshakeStatus(`Подключено: ${hs.pcDeviceName}`);
      }
    } finally {
      setScanningNetwork(false);
    }
  };

  const handleSync = async () => {
    setSyncingNow(true);
    try {
      await onSyncNow();
    } finally {
      setSyncingNow(false);
    }
  };

  const activePairUrl = `${network?.lanUrls[0] || window.location.origin}/?pair=1&userId=${encodeURIComponent(currentUser.id)}`;

  return (
    <div className="space-y-6 max-w-5xl">
      {/* Статус синхронизации текущего пользователя */}
      <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5">
            <Wifi className="w-5 h-5 text-blue-600 dark:text-blue-400" />
            <h2 className="text-lg font-semibold font-display">
              Синхронизация: {currentUser.name}
            </h2>
          </div>
          <p className="text-sm text-slate-500 dark:text-slate-400 tabular-nums">
            На ПК: {stats?.syncedCount ?? 0} · Ожидают Wi-Fi: {stats?.pendingCount ?? 0} ·{' '}
            {settings.lastSyncAt ? `Обновлено ${formatShortDate(settings.lastSyncAt)}` : 'Ещё не запускалась'}
          </p>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap shrink-0">
          <button
            type="button"
            onClick={() => onUpdateSettings({ enabled: !settings.enabled })}
            className={`px-3.5 py-2 rounded-xl text-xs font-medium min-h-[44px] border transition-colors ${
              settings.enabled
                ? 'border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
            }`}
          >
            {settings.enabled ? 'Автосинхронизация вкл.' : 'На паузе'}
          </button>

          <button
            type="button"
            disabled={syncingNow}
            onClick={handleSync}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium min-h-[44px] whitespace-nowrap disabled:opacity-60"
          >
            <RefreshCw className={`w-4 h-4 ${syncingNow ? 'animate-spin' : ''}`} />
            <span>{syncingNow ? 'Синхронизация...' : 'Синхронизировать'}</span>
          </button>
        </div>
      </section>

      <WebAccessPanel />

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Персональная папка синхронизации пользователя */}
        <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-4">
          <div className="flex items-center gap-2">
            <FolderSync className="w-5 h-5 text-blue-600 dark:text-blue-400" />
            <h3 className="text-base font-semibold font-display">
              Папка синхронизации ({currentUser.name})
            </h3>
          </div>

          <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
            У каждого пользователя своя папка на компьютере. При смене профиля меняются и папка назначения, и фото в галерее.
          </p>

          <form onSubmit={handleSaveFolder} className="space-y-3">
            <input
              type="text"
              value={folderDraft}
              onChange={(e) => setFolderDraft(e.target.value)}
              placeholder="Например: D:\LocalCloud\Алексей"
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-xs font-mono min-h-[44px]"
            />

            <input
              ref={folderPickerRef}
              type="file"
              multiple
              webkitdirectory=""
              className="hidden"
              onChange={async (e) => {
                const list = e.target.files;
                if (list && list.length > 0) {
                  const firstRel = (list[0] as File & { webkitRelativePath?: string }).webkitRelativePath || '';
                  const rootName = firstRel.split('/')[0] || currentUser.name;
                  setFolderDraft(rootName);
                  await onUpdateUserFolder(currentUser.id, rootName);
                  await onImportDirectoryFiles(list, rootName);
                }
                e.target.value = '';
              }}
            />

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="submit"
                disabled={savingFolder}
                className="px-4 py-2 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-medium min-h-[40px]"
              >
                {savingFolder ? 'Сохранение...' : 'Сохранить путь'}
              </button>
              <button
                type="button"
                onClick={handlePickPcFolder}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium min-h-[40px]"
              >
                <FolderOpen className="w-4 h-4" />
                <span>Выбрать папку на ПК</span>
              </button>
              <button
                type="button"
                disabled={scanningFolder}
                onClick={handleRunScanFolder}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium min-h-[40px]"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${scanningFolder ? 'animate-spin' : ''}`} />
                <span>Проверить папку</span>
              </button>
            </div>
          </form>

          <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2.5">
            <label className="flex items-center justify-between cursor-pointer min-h-[40px]">
              <span className="text-sm font-medium">Только по Wi-Fi (без мобильной сети)</span>
              <input
                type="checkbox"
                checked={settings.wifiOnly}
                onChange={(e) => onUpdateSettings({ wifiOnly: e.target.checked })}
                className="w-5 h-5 accent-blue-600"
              />
            </label>

            <div className="flex items-center justify-between gap-4 min-h-[40px]">
              <span className="text-sm font-medium">Качество копий</span>
              <select
                value={settings.uploadQuality}
                onChange={(e) =>
                  onUpdateSettings({
                    uploadQuality: e.target.value as 'original' | 'storage_saver',
                  })
                }
                className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-1.5 text-xs font-medium min-h-[38px]"
              >
                <option value="original">Оригинальное качество</option>
                <option value="storage_saver">Экономия места</option>
              </select>
            </div>

            <div className="flex items-center justify-between gap-4 min-h-[40px]">
              <span className="text-sm font-medium">Повторные файлы</span>
              <select
                value={settings.conflictPolicy}
                onChange={(e) =>
                  onUpdateSettings({
                    conflictPolicy: e.target.value as 'skip_hash' | 'keep_both' | 'overwrite',
                  })
                }
                className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-1.5 text-xs font-medium min-h-[38px]"
              >
                <option value="skip_hash">Пропускать дубликаты (SHA-256)</option>
                <option value="keep_both">Сохранять обе копии</option>
                <option value="overwrite">Обновлять на ПК</option>
              </select>
            </div>
          </div>
        </section>

        {/* Активный поиск устройств в сети и QR-подключение */}
        <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Radar className={`w-5 h-5 text-blue-600 dark:text-blue-400 ${scanningNetwork ? 'animate-spin' : ''}`} />
              <h3 className="text-base font-semibold font-display">Поиск устройств и QR</h3>
            </div>
            <button
              type="button"
              disabled={scanningNetwork}
              onClick={handleRunNetworkScan}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-medium min-h-[40px]"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${scanningNetwork ? 'animate-spin' : ''}`} />
              <span>{scanningNetwork ? 'Поиск в сети...' : 'Найти устройства'}</span>
            </button>
          </div>

          {handshakeStatus && (
            <p className="text-xs text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>{handshakeStatus}</span>
            </p>
          )}

          <div className="flex items-center justify-between gap-4 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800 p-3.5">
            <div className="space-y-1 min-w-0">
              <p className="text-sm font-semibold">QR-код для телефона</p>
              <p className="text-xs text-slate-500">
                Профиль: <span className="font-medium text-slate-800 dark:text-slate-200">{currentUser.name}</span>
              </p>
              <p className="text-xs text-slate-500">
                PIN подключения: <span className="font-mono font-semibold">{settings.pairingCode}</span>
              </p>
            </div>
            <QrCodeBlock value={activePairUrl} size={96} />
          </div>

          <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-48 overflow-y-auto">
            {discoveredDevices.map((dev) => (
              <div key={dev.id} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                <div className="flex items-center gap-2.5 min-w-0">
                  {dev.platform === 'android' ? (
                    <Smartphone className="w-4 h-4 text-blue-600 shrink-0" />
                  ) : (
                    <Laptop className="w-4 h-4 text-emerald-600 shrink-0" />
                  )}
                  <div className="min-w-0">
                    <p className="font-medium text-slate-900 dark:text-slate-100 truncate">{dev.name}</p>
                    <p className="text-slate-500 font-mono truncate">
                      {dev.ip}
                      {dev.userName ? ` · ${dev.userName}` : ''}
                    </p>
                  </div>
                </div>
                <span className="text-slate-500 whitespace-nowrap">
                  {dev.online ? 'В сети' : formatShortDate(dev.lastSeenAt)}
                </span>
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* Проверка синхронизации + Журнал + Сборки */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold font-display">Проверка синхронизации</h3>
              <p className="text-xs text-slate-500">
                Тест загрузки, SHA-256 и передачи для профиля «{currentUser.name}».
              </p>
            </div>
            <button
              type="button"
              disabled={runningSyncTest}
              onClick={onRunSyncTest}
              className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium min-h-[40px] whitespace-nowrap"
            >
              {runningSyncTest ? 'Проверка...' : 'Проверить связь'}
            </button>
          </div>

          {syncTestResults.length > 0 && (
            <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-1.5">
              {syncTestResults.map((row) => (
                <div key={row.step} className="flex items-center justify-between gap-3 text-xs py-1">
                  <span className="font-medium flex items-center gap-2">
                    <CheckCircle2 className={`w-3.5 h-3.5 ${row.ok ? 'text-emerald-600' : 'text-rose-500'}`} />
                    <span>{row.step}</span>
                  </span>
                  <span className="font-mono text-slate-500 dark:text-slate-400">{row.detail}</span>
                </div>
              ))}
            </div>
          )}

          <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2">
            <h4 className="text-xs font-semibold text-slate-500 uppercase tracking-wider">
              Последние передачи ({pluralizeItems(syncLogs.length)})
            </h4>
            {syncLogs.length === 0 ? (
              <p className="text-xs text-slate-500 py-3">У этого пользователя пока нет передач.</p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-40 overflow-y-auto">
                {syncLogs.slice(0, 8).map((entry) => (
                  <div key={entry.id} className="py-2 flex items-center justify-between gap-3 text-xs">
                    <div className="min-w-0">
                      <p className="font-medium truncate">{entry.fileName}</p>
                      <p className="text-slate-500">{formatShortDate(entry.timestamp)}</p>
                    </div>
                    <span className="font-mono tabular-nums text-slate-500 shrink-0">
                      {formatBytes(entry.bytes)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>

        <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6 flex flex-col justify-between gap-4">
          <div className="space-y-2">
            <h3 className="text-base font-semibold font-display">
              Приложения для Windows и Android
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              Скачайте готовые проекты для сборки локального клиента на ПК (Windows .exe через `build-windows-exe.bat`) и Android-приложения (`.apk` через `./gradlew assembleDebug`).
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              disabled={downloadingArchive !== null}
              onClick={async () => {
                setDownloadingArchive('win');
                setDownloadError(null);
                try {
                  await downloadZipArchive('/api/desktop-project.zip', 'LocalCloudDesktop-EXE.zip');
                } catch (err) {
                  setDownloadError(err instanceof Error ? err.message : 'Ошибка скачивания.');
                } finally {
                  setDownloadingArchive(null);
                }
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium min-h-[44px] whitespace-nowrap disabled:opacity-60"
            >
              <Download className="w-4 h-4" />
              <span>{downloadingArchive === 'win' ? 'Подготовка ZIP...' : 'Скачать для Windows (ZIP)'}</span>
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
                  setDownloadError(err instanceof Error ? err.message : 'Ошибка скачивания.');
                } finally {
                  setDownloadingArchive(null);
                }
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium min-h-[44px] whitespace-nowrap disabled:opacity-60"
            >
              <Download className="w-4 h-4" />
              <span>{downloadingArchive === 'android' ? 'Подготовка ZIP...' : 'Скачать для Android (ZIP)'}</span>
            </button>
          </div>

          {downloadError && <p className="text-xs text-rose-600 dark:text-rose-400">{downloadError}</p>}
        </section>
      </div>
    </div>
  );
}
