import { useCallback, useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  CloudCheck,
  CloudUpload,
  FolderOpen,
  Grid2x2,
  Grid3x3,
  Image as ImageIcon,
  Layers,
  Lock,
  Moon,
  Pin,
  Plus,
  QrCode,
  RefreshCw,
  Search,
  Star,
  Sun,
  Trash2,
  Upload,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import type { VaultAlbum, VaultFile, VaultSnapshot, WifiSyncSettings } from './types/vault';
import {
  batchUpdateFiles,
  createAlbum,
  createFolder,
  createNoteFile,
  deleteFile,
  emptyTrash,
  fetchVaultSnapshot,
  restoreFile,
  runWifiSyncNow,
  setLockedFolderPin,
  updateAlbum,
  updateFile,
  updateSyncSettings,
  updatePairedDevice,
  removePairedDevice,
  uploadFileWithProgress,
  verifyLockedFolderPin,
} from './lib/api';
import {
  formatBytes,
  formatDateGroupHeader,
  formatShortDate,
  isAudioMime,
  isImageMime,
  isTextEditable,
  isVideoMime,
} from './lib/format';
import { listOfflineRecords, pinFileOffline, unpinFileOffline } from './lib/offlineCache';
import { CollectionsView } from './components/CollectionsView';
import { MemoriesStrip, MemoryViewerModal, type MemoryCollection } from './components/MemoriesStrip';
import { PairDeviceModal } from './components/PairDeviceModal';
import { PhotoLightboxModal } from './components/PhotoLightboxModal';
import { SharedView } from './components/SharedView';
import { SyncSettingsPanel } from './components/SyncSettingsPanel';
import { UploadSheet, type UploadTask } from './components/UploadSheet';

type MainTab = 'photos' | 'collections' | 'search' | 'sync';
type CollectionSubView =
  | null
  | { kind: 'favorites' }
  | { kind: 'offline' }
  | { kind: 'trash' }
  | { kind: 'locked' }
  | { kind: 'album'; album: VaultAlbum }
  | { kind: 'deviceFolder'; path: string };

type GridDensity = 'comfortable' | 'cozy' | 'compact';

const CACHED_SNAPSHOT_KEY = 'localcloud_cached_snapshot_v2';

export default function App() {
  const [shareToken, setShareToken] = useState<string | null>(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('share');
  });

  const [snapshot, setSnapshot] = useState<VaultSnapshot | null>(() => {
    try {
      const raw = localStorage.getItem(CACHED_SNAPSHOT_KEY);
      return raw ? (JSON.parse(raw) as VaultSnapshot) : null;
    } catch {
      return null;
    }
  });
  const [loading, setLoading] = useState(!snapshot);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isOnline, setIsOnline] = useState(() => navigator.onLine);

  const [darkMode, setDarkMode] = useState(() =>
    document.documentElement.classList.contains('dark'),
  );
  const [activeTab, setActiveTab] = useState<MainTab>('photos');
  const [subView, setSubView] = useState<CollectionSubView>(null);
  const [density, setDensity] = useState<GridDensity>('cozy');
  const [searchQuery, setSearchQuery] = useState('');
  const [searchChip, setSearchChip] = useState<
    'all' | 'favorites' | 'docs' | 'synced' | 'pending'
  >('all');

  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [selectMode, setSelectMode] = useState(false);

  const [offlineIds, setOfflineIds] = useState<Set<string>>(new Set());
  const [offlineBytes, setOfflineBytes] = useState(0);

  const [lightboxFileId, setLightboxFileId] = useState<string | null>(null);
  const [activeMemory, setActiveMemory] = useState<MemoryCollection | null>(null);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [pairOpen, setPairOpen] = useState(false);
  const [uploadTasks, setUploadTasks] = useState<UploadTask[]>([]);
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const [lockedUnlocked, setLockedUnlocked] = useState(false);
  const [lockedPinInput, setLockedPinInput] = useState('');
  const [lockedPinError, setLockedPinError] = useState<string | null>(null);
  const [syncingQuick, setSyncingQuick] = useState(false);
  const [syncTestResults, setSyncTestResults] = useState<Array<{ step: string; ok: boolean; detail: string }>>([]);
  const [runningSyncTest, setRunningSyncTest] = useState(false);




  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 2600);
  }, []);

  const refreshOfflineIndex = useCallback(async () => {
    const records = await listOfflineRecords();
    setOfflineIds(new Set(records.map((r) => r.id)));
    setOfflineBytes(records.reduce((acc, r) => acc + r.size, 0));
  }, []);

  const refreshVault = useCallback(async () => {
    try {
      const data = await fetchVaultSnapshot();
      setSnapshot(data);
      setLoadError(null);
      try {
        localStorage.setItem(CACHED_SNAPSHOT_KEY, JSON.stringify(data));
      } catch {
        // Ignore storage limits
      }
    } catch (err) {
      if (!snapshot) {
        setLoadError(err instanceof Error ? err.message : 'Не удалось подключиться к компьютеру LocalCloud.');
      }
    } finally {
      setLoading(false);
    }
  }, [snapshot]);

  useEffect(() => {
    refreshVault();
    refreshOfflineIndex();
  }, [refreshOfflineIndex]);

  useEffect(() => {
    const onOnline = () => {
      setIsOnline(true);
      refreshVault();
    };
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);

    const sse = new EventSource('/api/sync/events');
    sse.addEventListener('vault_updated', () => {
      refreshVault();
    });

    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      sse.close();
    };
  }, [refreshVault]);

  const handlePcUpload = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList);
    for (const file of files) {
      await uploadFileWithProgress(file, null, () => {}, {
        deviceFolder: 'Импорт с компьютера',
        syncOrigin: 'pc',
      });
    }
    await refreshVault();
    showToast(`Synced ${files.length} file(s) from PC to Mobile`);
  };

  const handleRunLiveSyncTest = async () => {
    setRunningSyncTest(true);
    const results: Array<{ step: string; ok: boolean; detail: string }> = [];
    try {
      const t0 = performance.now();
      const hsRes = await fetch('/api/sync/handshake');
      const hs = (await hsRes.json()) as { protocol?: string; mdnsService?: string };
      results.push({
        step: '1. Wi-Fi Handshake',
        ok: hsRes.ok && hs.protocol === 'wifi-sync-v2',
        detail: `${hs.mdnsService || '_localcloud._tcp'} (${Math.round(performance.now() - t0)} ms)`,
      });

      const payload = new TextEncoder().encode(`sync-probe-${Date.now()}`);
      const upRes = await fetch('/api/files/upload', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/octet-stream',
          'X-File-Name': encodeURIComponent('live-sync-test.txt'),
          'X-Mime-Type': 'text/plain',
          'X-Device-Folder': 'DCIM/Camera',
          'X-Sync-Origin': 'mobile',
        },
        body: payload,
      });
      const upJson = (await upRes.json()) as { file?: { id: string; sha256: string; size: number } };
      const testId = upJson.file?.id;
      const validUpload =
        upRes.status === 201 &&
        Boolean(testId) &&
        upJson.file?.size === payload.byteLength;
      results.push({
        step: '2. Mobile -> PC Upload',
        ok: validUpload,
        detail: `${upJson.file?.size ?? 0}B · SHA ${upJson.file?.sha256?.slice(0, 10) || 'n/a'}`,
      });

      const dupRes = await fetch('/api/files/upload', {
        method: 'POST',
        headers: {
          'X-File-Name': encodeURIComponent('live-sync-test.txt'),
          'X-Mime-Type': 'text/plain',
          'X-Sync-Origin': 'mobile',
        },
        body: payload,
      });
      const dupJson = (await dupRes.json()) as { deduplicated?: boolean };
      results.push({
        step: '3. SHA-256 Deduplication',
        ok: Boolean(dupJson.deduplicated),
        detail: dupJson.deduplicated ? 'Повторный файл пропущен' : 'Повторный файл не обнаружен',
      });

      const manRes = await fetch('/api/sync/manifest');
      const manJson = (await manRes.json()) as { files: Array<{ id: string }> };
      const inManifest = Boolean(testId && manJson.files.some((f) => f.id === testId));
      results.push({
        step: '4. Manifest & Download Check',
        ok: inManifest,
        detail: inManifest ? 'Проверено в библиотеке компьютера' : 'Не найдено в библиотеке',
      });

      if (testId) {
        await fetch(`/api/files/${testId}?permanent=true`, { method: 'DELETE' });
      }
      results.push({
        step: '5. Cleanup Probe',
        ok: true,
        detail: 'Тестовый файл удалён',
      });
    } catch (err) {
      results.push({
        step: 'Ошибка проверки синхронизации',
        ok: false,
        detail: err instanceof Error ? err.message : 'Ошибка запроса',
      });
    } finally {
      setSyncTestResults(results);
      setRunningSyncTest(false);
      await refreshVault();
    }
  };

  const toggleTheme = () => {
    const next = !darkMode;
    setDarkMode(next);
    document.documentElement.classList.toggle('dark', next);
    try {
      localStorage.setItem('localcloud_theme', next ? 'dark' : 'light');
    } catch {
      // Ignore
    }
  };

  const handleUploadFiles = async (fileList: FileList, folderId: string | null) => {
    const files = Array.from(fileList);
    if (files.length === 0) return;

    for (const file of files) {
      const taskId = `${Date.now()}-${file.name}`;
      setUploadTasks((prev) => [
        { id: taskId, name: file.name, progress: 0, status: 'uploading' },
        ...prev.slice(0, 4),
      ]);
      try {
        await uploadFileWithProgress(
          file,
          folderId,
          (percent) => {
            setUploadTasks((prev) =>
              prev.map((t) => (t.id === taskId ? { ...t, progress: percent } : t)),
            );
          },
          {
            albumId: subView?.kind === 'album' ? subView.album.id : null,
            deviceFolder: 'DCIM/Camera',
          },
        );
        setUploadTasks((prev) =>
          prev.map((t) => (t.id === taskId ? { ...t, progress: 100, status: 'done' } : t)),
        );
      } catch {
        setUploadTasks((prev) =>
          prev.map((t) => (t.id === taskId ? { ...t, status: 'error' } : t)),
        );
      }
    }
    await refreshVault();
    showToast(`Uploaded & synced ${files.length} ${files.length === 1 ? 'item' : 'items'}`);
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setIsDraggingOver(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      await handleUploadFiles(e.dataTransfer.files, null);
    }
  };

  const handleToggleOffline = async (file: VaultFile) => {
    if (offlineIds.has(file.id)) {
      await unpinFileOffline(file.id);
      await refreshOfflineIndex();
      showToast(`Removed ${file.name} from device cache`);
      return;
    }
    try {
      const res = await fetch(`/api/files/${file.id}/content`);
      if (!res.ok) throw new Error('Не удалось скачать файл');
      const blob = await res.blob();
      await pinFileOffline(file.id, file.name, file.mimeType, blob);
      await refreshOfflineIndex();
      showToast(`Pinned ${file.name} offline`);
    } catch {
      showToast('Не удалось сохранить офлайн');
    }
  };

  const handleToggleStar = async (file: VaultFile) => {
    await updateFile(file.id, { starred: !file.starred });
    await refreshVault();
  };

  const handleToggleLock = async (file: VaultFile) => {
    await updateFile(file.id, { locked: !file.locked });
    await refreshVault();
    showToast(file.locked ? 'Перемещено из защищённой папки' : 'Перемещено в защищённую папку');
  };

  const handleAddToAlbum = async (file: VaultFile, albumId: string) => {
    const inAlbum = file.albumIds.includes(albumId);
    await updateAlbum(albumId, inAlbum ? { removeFileId: file.id } : { addFileId: file.id });
    await refreshVault();
  };

  const handleSaveText = async (file: VaultFile, content: string) => {
    await updateFile(file.id, { content });
    await refreshVault();
    showToast('Изменения сохранены');
  };

  const handleSaveImageEdit = async (file: VaultFile, dataUrl: string) => {
    await updateFile(file.id, { imageDataUrl: dataUrl });
    await refreshVault();
    showToast('Изменённое фото сохранено на компьютере');
  };

  const handleUpdateShare = async (file: VaultFile, createShare: boolean, pin?: string | null) => {
    await updateFile(file.id, { createShare, sharePin: pin });
    await refreshVault();
    showToast(createShare ? 'Ссылка для общего доступа создана' : 'Ссылка для общего доступа отключена');
  };

  const handleDeleteFile = async (file: VaultFile, permanent = false) => {
    await deleteFile(file.id, permanent);
    if (offlineIds.has(file.id)) {
      await unpinFileOffline(file.id);
      await refreshOfflineIndex();
    }
    await refreshVault();
    showToast(permanent ? 'Удалено безвозвратно' : 'Перемещено в корзину');
  };

  const handleQuickSync = async () => {
    setSyncingQuick(true);
    try {
      const res = await runWifiSyncNow();
      await refreshVault();
      showToast(
        res.syncedFiles > 0
          ? `Synced ${res.syncedFiles} files over Wi-Fi`
          : 'Все фото синхронизированы с компьютером',
      );
    } finally {
      setSyncingQuick(false);
    }
  };

  const handleBatchAction = async (
    action: 'star' | 'trash' | 'lock' | 'sync' | 'restore',
  ) => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    await batchUpdateFiles(ids, action);
    setSelectedIds(new Set());
    setSelectMode(false);
    await refreshVault();
    showToast(`Updated ${ids.length} items`);
  };

  const handleCreateNote = async (name: string, content: string, folderId: string | null) => {
    const created = await createNoteFile(name, content, folderId);
    await refreshVault();
    setLightboxFileId(created.id);
    showToast(`Saved ${created.name}`);
  };

  const handleCreateFolder = async (name: string) => {
    await createFolder(name, null);
    await refreshVault();
    showToast(`Created folder "${name}"`);
  };

  const handleUpdateSync = async (patch: Partial<WifiSyncSettings>) => {
    await updateSyncSettings(patch);
    await refreshVault();
    showToast('Настройки синхронизации сохранены');
  };
  const handleUpdatePairedDevice = async (id: string, patch: { name?: string; folderPath?: string }) => {
    await updatePairedDevice(id, patch);
    await refreshVault();
  };
  const handleRemovePairedDevice = async (id: string) => {
    await removePairedDevice(id);
    await refreshVault();
  };

  const files = snapshot?.files || [];
  const albums = snapshot?.albums || [];
  const folders = snapshot?.folders || [];

  const timelineFiles = useMemo(
    () =>
      files
        .filter((f) => !f.trashed && !f.locked)
        .sort((a, b) => new Date(b.takenAt).getTime() - new Date(a.takenAt).getTime()),
    [files],
  );

  const memories = useMemo<MemoryCollection[]>(() => {
    const images = timelineFiles.filter((f) => isImageMime(f.mimeType));
    if (images.length === 0) return [];
    const list: MemoryCollection[] = [];
    const starred = images.filter((f) => f.starred);
    if (starred.length > 0) {
      list.push({
        id: 'mem-highlights',
        title: 'Лучшие моменты',
        subtitle: `${starred.length} favorites`,
        files: starred,
      });
    }
    for (const album of albums) {
      const albumPics = images.filter((f) => f.albumIds.includes(album.id));
      if (albumPics.length > 0) {
        list.push({
          id: `mem-${album.id}`,
          title: album.name,
          subtitle: `${albumPics.length} photos`,
          files: albumPics,
        });
      }
    }
    if (images.length >= 2) {
      list.push({
        id: 'mem-recent',
        title: 'Недавние снимки',
        subtitle: 'На этой неделе',
        files: images.slice(0, 4),
      });
    }
    return list;
  }, [timelineFiles, albums]);

  const groupedTimeline = useMemo(() => {
    const groups = new Map<string, VaultFile[]>();
    for (const file of timelineFiles) {
      const label = formatDateGroupHeader(file.takenAt);
      const bucket = groups.get(label) || [];
      bucket.push(file);
      groups.set(label, bucket);
    }
    return Array.from(groups.entries());
  }, [timelineFiles]);

  const subViewFiles = useMemo(() => {
    if (!subView) return [];
    if (subView.kind === 'favorites') return timelineFiles.filter((f) => f.starred);
    if (subView.kind === 'offline') return timelineFiles.filter((f) => offlineIds.has(f.id));
    if (subView.kind === 'trash') return files.filter((f) => f.trashed);
    if (subView.kind === 'locked') return files.filter((f) => !f.trashed && f.locked);
    if (subView.kind === 'album') {
      return timelineFiles.filter((f) => f.albumIds.includes(subView.album.id));
    }
    if (subView.kind === 'deviceFolder') {
      return timelineFiles.filter((f) => f.deviceFolder === subView.path);
    }
    return [];
  }, [subView, timelineFiles, files, offlineIds]);

  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return timelineFiles.filter((f) => {
      if (searchChip === 'favorites' && !f.starred) return false;
      if (searchChip === 'docs' && !isTextEditable(f.mimeType, f.name)) return false;
      if (searchChip === 'synced' && f.syncState !== 'synced') return false;
      if (searchChip === 'pending' && f.syncState === 'synced') return false;
      if (!q) return true;
      const haystack = `${f.name} ${f.deviceFolder} ${f.cameraMeta || ''}`.toLowerCase();
      return haystack.includes(q);
    });
  }, [timelineFiles, searchQuery, searchChip]);

  const activePlaylist = useMemo(() => {
    if (activeTab === 'collections' && subView) return subViewFiles;
    if (activeTab === 'search') return searchResults;
    return timelineFiles;
  }, [activeTab, subView, subViewFiles, searchResults, timelineFiles]);

  const lightboxFile = useMemo(
    () => files.find((f) => f.id === lightboxFileId) || null,
    [files, lightboxFileId],
  );

  if (shareToken) {
    return (
      <SharedView
        token={shareToken}
        onExitShare={() => {
          const url = new URL(window.location.href);
          url.searchParams.delete('share');
          window.history.replaceState({}, '', url.pathname);
          setShareToken(null);
        }}
      />
    );
  }

  const gridColsClass = density === 'compact'
    ? 'grid-cols-4 sm:grid-cols-5 lg:grid-cols-6 gap-1'
    : density === 'cozy'
      ? 'grid-cols-3 sm:grid-cols-4 lg:grid-cols-5 gap-1.5 sm:gap-2'
      : 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3';

  const stats = snapshot?.stats;
  const syncSettings = snapshot?.syncSettings;
  const pendingCount = stats?.pendingCount ?? 0;

  const renderPhotoTile = (file: VaultFile) => {
    const isSelected = selectedIds.has(file.id);
    const isImg = isImageMime(file.mimeType);
    return (
      <motion.div
        layout
        key={file.id}
        whileTap={{ scale: 0.97 }}
        transition={{ duration: 0.14 }}
        role="button"
        tabIndex={0}
        onClick={() => {
          if (selectMode) {
            setSelectedIds((prev) => {
              const next = new Set(prev);
              if (next.has(file.id)) next.delete(file.id);
              else next.add(file.id);
              return next;
            });
          } else {
            setLightboxFileId(file.id);
          }
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setLightboxFileId(file.id);
          }
        }}
        className={`group relative aspect-square overflow-hidden bg-slate-200 dark:bg-slate-800 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
          density === 'comfortable' ? 'rounded-xl' : 'rounded-md sm:rounded-lg'
        } ${isSelected ? 'ring-3 ring-blue-600' : ''}`}
      >
        {isImg ? (
          <img
            src={`/api/files/${file.id}/content?t=${encodeURIComponent(file.updatedAt)}`}
            alt={file.name}
            loading="lazy"
            referrerPolicy="no-referrer"
            className={`w-full h-full object-cover transition-transform duration-200 ${
              isSelected ? 'scale-90 rounded-lg' : 'group-hover:scale-[1.03]'
            }`}
          />
        ) : (
          <div className="w-full h-full flex flex-col items-center justify-center p-2 bg-slate-100 dark:bg-slate-900 text-slate-600 dark:text-slate-300">
            <span className="font-mono text-xs font-semibold">
              {isVideoMime(file.mimeType)
                ? 'ВИДЕО'
                : isAudioMime(file.mimeType)
                  ? 'АУДИО'
                  : 'DOC'}
            </span>
            <span className="text-[11px] truncate max-w-full mt-1 px-1">{file.name}</span>
          </div>
        )}

        <div className="absolute bottom-1.5 right-1.5 flex items-center gap-1 pointer-events-none">
          {file.starred && (
            <Star className="w-3.5 h-3.5 text-white drop-shadow" fill="currentColor" />
          )}
          {file.syncState === 'synced' ? (
            <CloudCheck className="w-3.5 h-3.5 text-white/90 drop-shadow" />
          ) : (
            <CloudUpload className="w-3.5 h-3.5 text-amber-300 drop-shadow" />
          )}
        </div>

        {selectMode && (
          <div className="absolute top-1.5 left-1.5">
            <span
              className={`w-6 h-6 rounded-full flex items-center justify-center border-2 transition-colors ${
                isSelected
                  ? 'bg-blue-600 border-blue-600 text-white'
                  : 'bg-black/35 border-white/90 text-transparent'
              }`}
            >
              <Check className="w-3.5 h-3.5" />
            </span>
          </div>
        )}
      </motion.div>
    );
  };

  return (
    <div
      className="min-h-screen bg-slate-100 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col"
      onDragOver={(e) => {
        e.preventDefault();
        setIsDraggingOver(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setIsDraggingOver(false);
      }}
      onDrop={handleDrop}
    >
      {isDraggingOver && (
        <div className="fixed inset-0 z-50 bg-blue-600/15 backdrop-blur-xs border-4 border-dashed border-blue-600 flex items-center justify-center pointer-events-none">
          <div className="rounded-2xl bg-white dark:bg-slate-900 px-8 py-6 shadow-xl border border-slate-200 dark:border-slate-800 text-center">
            <Upload className="w-8 h-8 text-blue-600 mx-auto mb-2" />
            <p className="text-base font-semibold">Перетащите фото сюда для загрузки</p>
          </div>
        </div>
      )}

      <div className="min-h-screen flex">
        <aside className="flex h-screen w-64 shrink-0 flex-col border-r bg-white dark:border-slate-800 dark:bg-slate-900">
          <div className="flex h-16 items-center gap-3 border-b px-5"><ImageIcon className="h-5 w-5 text-blue-600"/><strong>LocalCloud Фото</strong></div>
          <nav className="flex-1 space-y-1 p-3">{[
            { id: 'photos' as MainTab, label: 'Фото', icon: ImageIcon }, { id: 'collections' as MainTab, label: 'Коллекции', icon: Layers }, { id: 'search' as MainTab, label: 'Поиск', icon: Search }, { id: 'sync' as MainTab, label: 'Синхронизация', icon: Wifi },
          ].map(item => { const Icon = item.icon; return <button key={item.id} onClick={() => { setActiveTab(item.id); setSubView(null); }} className={`flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-sm ${activeTab === item.id ? 'bg-blue-50 text-blue-700 dark:bg-blue-950 dark:text-blue-300' : 'text-slate-600 dark:text-slate-300'}`}><Icon className="h-4 w-4"/>{item.label}</button>; })}</nav>
        </aside>
        <main className="flex min-w-0 flex-1 flex-col">
          <header className="flex h-16 items-center justify-between border-b bg-white px-6 dark:border-slate-800 dark:bg-slate-900"><h1 className="font-semibold">{activeTab === 'photos' ? 'Фото' : activeTab === 'collections' ? 'Коллекции' : activeTab === 'search' ? 'Поиск' : 'Синхронизация'}</h1><div className="flex gap-2"><button onClick={toggleTheme} className="rounded-xl border p-2" aria-label="Сменить тему">{darkMode ? <Sun/> : <Moon/>}</button><button onClick={() => setUploadOpen(true)} className="rounded-xl bg-blue-600 px-4 py-2 text-white">Загрузить</button><button onClick={() => setPairOpen(true)} className="rounded-xl border px-4 py-2">Связать телефон</button></div></header>
          <div className="flex-1 space-y-6 overflow-auto p-8">
            {activeTab === 'photos' && <div className="space-y-6">{groupedTimeline.map(([label, items]) => <section key={label}><h2 className="mb-2 font-semibold">{label}</h2><div className={`grid ${gridColsClass}`}>{items.map(renderPhotoTile)}</div></section>)}</div>}
            {activeTab === 'collections' && <CollectionsView albums={albums} files={files} offlineIds={offlineIds} hasLockedPin={Boolean(snapshot?.hasLockedPin)} onOpenFavorites={() => setSubView({kind:'favorites'})} onOpenOffline={() => setSubView({kind:'offline'})} onOpenTrash={() => setSubView({kind:'trash'})} onOpenLockedFolder={() => setSubView({kind:'locked'})} onSelectAlbum={album => setSubView({kind:'album',album})} onSelectDeviceFolder={path => setSubView({kind:'deviceFolder',path})} onCreateAlbum={async name => {await createAlbum(name); await refreshVault();}}/>}
            {activeTab === 'search' && <div className="space-y-4"><input type="search" value={searchQuery} onChange={e => setSearchQuery(e.target.value)} placeholder="Поиск по фото и файлам" className="w-full max-w-md rounded-xl border bg-white px-4 py-2 dark:bg-slate-900"/><div className={`grid ${gridColsClass}`}>{searchResults.map(renderPhotoTile)}</div></div>}
            {activeTab === 'sync' && syncSettings && <SyncSettingsPanel settings={syncSettings} stats={stats || null} network={snapshot?.network || null} syncLogs={snapshot?.syncLogs || []} pairedDevices={snapshot?.pairedDevices || []} onUpdatePairedDevice={handleUpdatePairedDevice} onRemovePairedDevice={handleRemovePairedDevice} onUpdateSettings={handleUpdateSync} onSyncNow={handleQuickSync}/>}
          </div>
        </main>
      </div>
      <><PhotoLightboxModal file={lightboxFile} playlist={activePlaylist} albums={albums} isOfflinePinned={lightboxFile ? offlineIds.has(lightboxFile.id) : false} isOnline={isOnline} onClose={() => setLightboxFileId(null)} onNavigate={next => setLightboxFileId(next.id)} onToggleStar={handleToggleStar} onToggleOffline={handleToggleOffline} onToggleLock={handleToggleLock} onAddToAlbum={handleAddToAlbum} onSaveText={handleSaveText} onSaveImageEdit={handleSaveImageEdit} onUpdateShare={handleUpdateShare} onDelete={handleDeleteFile}/><MemoryViewerModal memory={activeMemory} onClose={() => setActiveMemory(null)} onInspectPhoto={file => setLightboxFileId(file.id)}/><UploadSheet open={uploadOpen} folders={folders} defaultFolderId={null} tasks={uploadTasks} onClose={() => setUploadOpen(false)} onUploadFiles={handleUploadFiles} onCreateNote={handleCreateNote} onCreateFolder={handleCreateFolder}/></>
      <PairDeviceModal open={pairOpen} network={snapshot?.network || null} pairingCode={snapshot?.syncSettings.pairingCode || ''} onClose={() => setPairOpen(false)}/>
      {/* Non-intrusive Toast */}
      <AnimatePresence>
        {toast && (
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 12 }}
            transition={{ duration: 0.16 }}
            className="fixed bottom-18 lg:bottom-6 right-4 lg:right-6 z-50 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 px-4 py-2.5 text-xs font-medium shadow-lg"
          >
            {toast}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

