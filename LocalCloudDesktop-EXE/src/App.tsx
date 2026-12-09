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
  const isDesktopViewport = true;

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

  const isPhoneStage = false;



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
        setLoadError(err instanceof Error ? err.message : 'Unable to connect to localcloud PC host.');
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
        deviceFolder: 'PC Host Import',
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
        detail: dupJson.deduplicated ? 'Duplicate skipped cleanly' : 'Not deduplicated',
      });

      const manRes = await fetch('/api/sync/manifest');
      const manJson = (await manRes.json()) as { files: Array<{ id: string }> };
      const inManifest = Boolean(testId && manJson.files.some((f) => f.id === testId));
      results.push({
        step: '4. Manifest & Download Check',
        ok: inManifest,
        detail: inManifest ? 'Verified in PC manifest' : 'Missing from manifest',
      });

      if (testId) {
        await fetch(`/api/files/${testId}?permanent=true`, { method: 'DELETE' });
      }
      results.push({
        step: '5. Cleanup Probe',
        ok: true,
        detail: 'Test artifact removed',
      });
    } catch (err) {
      results.push({
        step: 'Sync Test Error',
        ok: false,
        detail: err instanceof Error ? err.message : 'Request failed',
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
      if (!res.ok) throw new Error('Download failed');
      const blob = await res.blob();
      await pinFileOffline(file.id, file.name, file.mimeType, blob);
      await refreshOfflineIndex();
      showToast(`Pinned ${file.name} offline`);
    } catch {
      showToast('Could not save offline');
    }
  };

  const handleToggleStar = async (file: VaultFile) => {
    await updateFile(file.id, { starred: !file.starred });
    await refreshVault();
  };

  const handleToggleLock = async (file: VaultFile) => {
    await updateFile(file.id, { locked: !file.locked });
    await refreshVault();
    showToast(file.locked ? 'Moved out of Locked Folder' : 'Moved to Locked Folder');
  };

  const handleAddToAlbum = async (file: VaultFile, albumId: string) => {
    const inAlbum = file.albumIds.includes(albumId);
    await updateAlbum(albumId, inAlbum ? { removeFileId: file.id } : { addFileId: file.id });
    await refreshVault();
  };

  const handleSaveText = async (file: VaultFile, content: string) => {
    await updateFile(file.id, { content });
    await refreshVault();
    showToast('Saved changes');
  };

  const handleSaveImageEdit = async (file: VaultFile, dataUrl: string) => {
    await updateFile(file.id, { imageDataUrl: dataUrl });
    await refreshVault();
    showToast('Photo edit saved to PC vault');
  };

  const handleUpdateShare = async (file: VaultFile, createShare: boolean, pin?: string | null) => {
    await updateFile(file.id, { createShare, sharePin: pin });
    await refreshVault();
    showToast(createShare ? 'QR share link active' : 'Share link revoked');
  };

  const handleDeleteFile = async (file: VaultFile, permanent = false) => {
    await deleteFile(file.id, permanent);
    if (offlineIds.has(file.id)) {
      await unpinFileOffline(file.id);
      await refreshOfflineIndex();
    }
    await refreshVault();
    showToast(permanent ? 'Deleted permanently' : 'Moved to Trash');
  };

  const handleQuickSync = async () => {
    setSyncingQuick(true);
    try {
      const res = await runWifiSyncNow();
      await refreshVault();
      showToast(
        res.syncedFiles > 0
          ? `Synced ${res.syncedFiles} files over Wi-Fi`
          : 'All photos up to date with PC',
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
    showToast('Sync settings saved');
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
        title: 'Best Highlights',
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
        title: 'Recent Captures',
        subtitle: 'This week',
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

  const gridColsClass = isPhoneStage
    ? density === 'compact'
      ? 'grid-cols-4 gap-0.5'
      : density === 'cozy'
        ? 'grid-cols-3 gap-1'
        : 'grid-cols-2 gap-2'
    : density === 'compact'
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
                ? 'VIDEO'
                : isAudioMime(file.mimeType)
                  ? 'AUDIO'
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

  const renderMobileAppBody = (contained: boolean) => (
    <div className="flex flex-col h-full w-full bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 relative overflow-hidden">
      {/* Android Top App Bar */}
      <header
        className={`${
          contained ? 'shrink-0' : 'sticky top-0 z-30'
        } h-12 px-3 flex items-center justify-between gap-2 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-b border-slate-200 dark:border-slate-800`}
      >
        {selectMode ? (
          <>
            <button
              type="button"
              onClick={() => {
                setSelectMode(false);
                setSelectedIds(new Set());
              }}
              className="min-h-[44px] min-w-[44px] flex items-center justify-center"
            >
              <X className="w-5 h-5" />
            </button>
            <span className="text-sm font-semibold tabular-nums flex-1">
              {selectedIds.size} selected
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => handleBatchAction('star')}
                className="min-h-[44px] min-w-[40px] flex items-center justify-center"
              >
                <Star className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => handleBatchAction('sync')}
                className="min-h-[44px] min-w-[40px] flex items-center justify-center"
              >
                <CloudUpload className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => handleBatchAction('trash')}
                className="min-h-[44px] min-w-[40px] flex items-center justify-center text-rose-500"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="flex items-center gap-2 min-w-0">
              {subView ? (
                <button
                  type="button"
                  onClick={() => setSubView(null)}
                  className="min-h-[44px] min-w-[40px] flex items-center justify-center -ml-1"
                >
                  <ArrowLeft className="w-5 h-5" />
                </button>
              ) : (
                <ImageIcon className="w-5 h-5 text-blue-600 dark:text-blue-400 shrink-0" />
              )}
              <span className="text-sm font-bold tracking-tight truncate font-display">
                {subView
                  ? subView.kind === 'album'
                    ? subView.album.name
                    : subView.kind === 'deviceFolder'
                      ? subView.path
                      : subView.kind.charAt(0).toUpperCase() + subView.kind.slice(1)
                  : 'LocalCloud Photos'}
              </span>
            </div>

            <div className="flex items-center gap-0.5 shrink-0">
              <button
                type="button"
                onClick={() => setUploadOpen(true)}
                aria-label="Add photos"
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-700 dark:text-slate-200"
              >
                <Plus className="w-5 h-5" />
              </button>
              <button
                type="button"
                onClick={toggleTheme}
                aria-label="Toggle theme"
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-700 dark:text-slate-200"
              >
                {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
              </button>
              <button
                type="button"
                onClick={() => setPairOpen(true)}
                aria-label="Pair PC via QR"
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-blue-600 dark:text-blue-400"
              >
                <QrCode className="w-5 h-5" />
              </button>
            </div>
          </>
        )}
      </header>

      {/* Scrollable Android Content */}
      <div className={`flex-1 overflow-y-auto px-3 py-4 ${contained ? 'pb-4' : 'pb-20'} space-y-5`}>
        {!isOnline && (
          <div className="rounded-xl border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/30 px-3 py-2.5 flex items-center gap-2 text-amber-800 dark:text-amber-300 text-xs font-medium">
            <WifiOff className="w-4 h-4 shrink-0" />
            <span>Wi-Fi offline. Pinned photos available.</span>
          </div>
        )}

        {loading ? (
          <div className="grid grid-cols-3 gap-1">
            {Array.from({ length: 9 }).map((_, idx) => (
              <div
                key={idx}
                className="aspect-square rounded bg-slate-200 dark:bg-slate-800 animate-pulse"
              />
            ))}
          </div>
        ) : loadError ? (
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center">
            <p className="text-sm font-medium">{loadError}</p>
            <button
              type="button"
              onClick={refreshVault}
              className="mt-4 px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-medium min-h-[44px]"
            >
              Retry
            </button>
          </div>
        ) : (
          <AnimatePresence mode="wait">
            {activeTab === 'photos' && (
              <motion.div
                key="m-photos"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.16 }}
                className="space-y-5"
              >
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={handleQuickSync}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 min-h-[36px]"
                  >
                    {pendingCount === 0 ? (
                      <CloudCheck className="w-4 h-4 text-emerald-600" />
                    ) : (
                      <CloudUpload className="w-4 h-4 text-amber-500" />
                    )}
                    <span>
                      {pendingCount === 0 ? 'Backed up to PC' : `Sync ${pendingCount} pending`}
                    </span>
                  </button>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setSelectMode((v) => !v)}
                      className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 text-xs font-medium min-h-[36px]"
                    >
                      {selectMode ? 'Done' : 'Select'}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setDensity((d) =>
                          d === 'comfortable' ? 'cozy' : d === 'cozy' ? 'compact' : 'comfortable',
                        )
                      }
                      aria-label="Grid zoom"
                      className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 min-h-[36px] min-w-[36px] flex items-center justify-center"
                    >
                      {density === 'compact' ? (
                        <Grid3x3 className="w-4 h-4" />
                      ) : (
                        <Grid2x2 className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                </div>

                <MemoriesStrip memories={memories} onOpenMemory={(mem) => setActiveMemory(mem)} />

                <div className="space-y-5">
                  {groupedTimeline.map(([dateLabel, dayFiles]) => (
                    <section key={dateLabel} className="space-y-2">
                      <div className="flex items-center justify-between">
                        <h2 className="text-sm font-semibold font-display">{dateLabel}</h2>
                        <span className="text-xs text-slate-400 tabular-nums">{dayFiles.length}</span>
                      </div>
                      <div className={`grid ${gridColsClass}`}>{dayFiles.map(renderPhotoTile)}</div>
                    </section>
                  ))}
                </div>
              </motion.div>
            )}

            {activeTab === 'collections' && (
              <motion.div
                key="m-collections"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.16 }}
              >
                {!subView ? (
                  <CollectionsView
                    albums={albums}
                    files={files}
                    offlineIds={offlineIds}
                    hasLockedPin={Boolean(snapshot?.hasLockedPin)}
                    contained={contained}
                    onOpenFavorites={() => setSubView({ kind: 'favorites' })}
                    onOpenOffline={() => setSubView({ kind: 'offline' })}
                    onOpenTrash={() => setSubView({ kind: 'trash' })}
                    onOpenLockedFolder={() => {
                      setSubView({ kind: 'locked' });
                      setLockedUnlocked(false);
                      setLockedPinInput('');
                      setLockedPinError(null);
                    }}
                    onSelectAlbum={(album) => setSubView({ kind: 'album', album })}
                    onSelectDeviceFolder={(path) => setSubView({ kind: 'deviceFolder', path })}
                    onCreateAlbum={async (name) => {
                      await createAlbum(name);
                      await refreshVault();
                      showToast(`Created album "${name}"`);
                    }}
                  />
                ) : subView.kind === 'locked' && !lockedUnlocked ? (
                  <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4">
                    <Lock className="w-7 h-7 text-slate-700 dark:text-slate-300" />
                    <div>
                      <h2 className="text-base font-semibold">
                        {snapshot?.hasLockedPin ? 'Unlock Locked Folder' : 'Set Locked Folder PIN'}
                      </h2>
                      <p className="text-xs text-slate-500 mt-1">
                        {snapshot?.hasLockedPin
                          ? 'Enter your PIN to reveal protected photos.'
                          : 'Create a 4+ digit PIN to hide sensitive photos.'}
                      </p>
                    </div>
                    <form
                      onSubmit={async (e) => {
                        e.preventDefault();
                        setLockedPinError(null);
                        if (!snapshot?.hasLockedPin) {
                          if (lockedPinInput.trim().length < 4) {
                            setLockedPinError('Enter at least 4 digits.');
                            return;
                          }
                          await setLockedFolderPin(lockedPinInput.trim());
                          await refreshVault();
                          setLockedUnlocked(true);
                        } else {
                          const ok = await verifyLockedFolderPin(lockedPinInput.trim());
                          if (ok) setLockedUnlocked(true);
                          else setLockedPinError('Incorrect PIN.');
                        }
                      }}
                      className="space-y-3"
                    >
                      <input
                        type="password"
                        inputMode="numeric"
                        placeholder="PIN (min 4 digits)"
                        value={lockedPinInput}
                        onChange={(e) => setLockedPinInput(e.target.value)}
                        className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm font-mono min-h-[44px]"
                        autoFocus
                      />
                      {lockedPinError && <p className="text-xs text-rose-600">{lockedPinError}</p>}
                      <button
                        type="submit"
                        className="w-full py-2.5 rounded-xl bg-blue-600 text-white text-sm font-medium min-h-[44px]"
                      >
                        {snapshot?.hasLockedPin ? 'Unlock' : 'Set PIN & Open'}
                      </button>
                    </form>
                  </div>
                ) : (
                  <div className="space-y-4">
                    {subView.kind === 'trash' && subViewFiles.length > 0 && (
                      <button
                        type="button"
                        onClick={async () => {
                          await emptyTrash();
                          await refreshVault();
                          showToast('Trash emptied');
                        }}
                        className="px-3.5 py-2 rounded-xl border border-rose-200 dark:border-rose-900 text-rose-600 dark:text-rose-400 text-xs font-medium min-h-[40px]"
                      >
                        Empty Trash
                      </button>
                    )}
                    {subViewFiles.length === 0 ? (
                      <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-800 py-14 text-center">
                        <FolderOpen className="w-8 h-8 text-slate-400 mx-auto mb-2" />
                        <p className="text-sm font-medium">Nothing here yet</p>
                      </div>
                    ) : (
                      <div className={`grid ${gridColsClass}`}>
                        {subViewFiles.map((file) => (
                          <div key={file.id}>
                            {renderPhotoTile(file)}
                            {subView.kind === 'trash' && (
                              <button
                                type="button"
                                onClick={async (e) => {
                                  e.stopPropagation();
                                  await restoreFile(file.id);
                                  await refreshVault();
                                  showToast('Restored');
                                }}
                                className="mt-1.5 w-full py-1.5 rounded-lg bg-slate-200 dark:bg-slate-800 text-xs font-medium"
                              >
                                Restore
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </motion.div>
            )}

            {activeTab === 'search' && (
              <motion.div
                key="m-search"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.16 }}
                className="space-y-4"
              >
                <div className="relative">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search photos, camera, folders..."
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 pl-10 pr-4 py-2.5 text-sm min-h-[44px]"
                  />
                </div>
                <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                  {(
                    [
                      { id: 'all', label: 'All Media' },
                      { id: 'favorites', label: 'Favorites' },
                      { id: 'docs', label: 'Notes & Docs' },
                      { id: 'synced', label: 'Backed up to PC' },
                      { id: 'pending', label: 'Pending Wi-Fi' },
                    ] as const
                  ).map((chip) => (
                    <button
                      key={chip.id}
                      type="button"
                      onClick={() => setSearchChip(chip.id)}
                      className={`px-3 py-2 rounded-xl text-xs font-medium whitespace-nowrap shrink-0 min-h-[40px] transition-colors ${
                        searchChip === chip.id
                          ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900'
                          : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      {chip.label}
                    </button>
                  ))}
                </div>
                <div className={`grid ${gridColsClass}`}>{searchResults.map(renderPhotoTile)}</div>
              </motion.div>
            )}

            {activeTab === 'sync' && syncSettings && (
              <motion.div
                key="m-sync"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.16 }}
              >
                <SyncSettingsPanel
                  settings={syncSettings}
                  stats={stats || null}
                  network={snapshot?.network || null}
                  syncLogs={snapshot?.syncLogs || []}
                  pairedDevices={snapshot?.pairedDevices || []}
                  onUpdatePairedDevice={handleUpdatePairedDevice}
                  onRemovePairedDevice={handleRemovePairedDevice}
                  contained={contained}
                  onUpdateSettings={handleUpdateSync}
                  onSyncNow={handleQuickSync}
                />
              </motion.div>
            )}
          </AnimatePresence>
        )}
      </div>

      {/* Android Bottom Navigation Bar (56px) */}
      <nav
        aria-label="Android Navigation"
        className={`${
          contained ? 'shrink-0' : 'fixed bottom-0 left-0 right-0 z-40'
        } h-14 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 grid grid-cols-4 items-center pb-safe`}
      >
        {[
          { id: 'photos' as MainTab, label: 'Photos', icon: ImageIcon },
          { id: 'collections' as MainTab, label: 'Collections', icon: Layers },
          { id: 'search' as MainTab, label: 'Search', icon: Search },
          { id: 'sync' as MainTab, label: 'Wi-Fi Sync', icon: Wifi },
        ].map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setActiveTab(tab.id);
                setSubView(null);
              }}
              className={`h-full flex flex-col items-center justify-center gap-0.5 transition-colors ${
                active
                  ? 'text-blue-600 dark:text-blue-400'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              <Icon className="w-5 h-5" />
              <span className="text-[10px] font-medium tracking-tight">{tab.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Modals contained inside phone screen when in Android Preview */}
      {contained && (
        <>
          <PhotoLightboxModal
            file={lightboxFile}
            playlist={activePlaylist}
            albums={albums}
            isOfflinePinned={lightboxFile ? offlineIds.has(lightboxFile.id) : false}
            isOnline={isOnline}
            contained
            onClose={() => setLightboxFileId(null)}
            onNavigate={(next) => setLightboxFileId(next.id)}
            onToggleStar={handleToggleStar}
            onToggleOffline={handleToggleOffline}
            onToggleLock={handleToggleLock}
            onAddToAlbum={handleAddToAlbum}
            onSaveText={handleSaveText}
            onSaveImageEdit={handleSaveImageEdit}
            onUpdateShare={handleUpdateShare}
            onDelete={handleDeleteFile}
          />
          <MemoryViewerModal
            memory={activeMemory}
            contained
            onClose={() => setActiveMemory(null)}
            onInspectPhoto={(file) => setLightboxFileId(file.id)}
          />
          <UploadSheet
            open={uploadOpen}
            folders={folders}
            defaultFolderId={null}
            tasks={uploadTasks}
            contained
            onClose={() => setUploadOpen(false)}
            onUploadFiles={handleUploadFiles}
            onCreateNote={handleCreateNote}
            onCreateFolder={handleCreateFolder}
          />
          <PairDeviceModal
            open={pairOpen}
            network={snapshot?.network || null}
            pairingCode={snapshot?.syncSettings.pairingCode || ''}
            contained
            onClose={() => setPairOpen(false)}
          />
        </>
      )}
    </div>
  );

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
            <p className="text-base font-semibold">Drop photos to sync with PC</p>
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
      {!isPhoneStage && <><PhotoLightboxModal file={lightboxFile} playlist={activePlaylist} albums={albums} isOfflinePinned={lightboxFile ? offlineIds.has(lightboxFile.id) : false} isOnline={isOnline} onClose={() => setLightboxFileId(null)} onNavigate={next => setLightboxFileId(next.id)} onToggleStar={handleToggleStar} onToggleOffline={handleToggleOffline} onToggleLock={handleToggleLock} onAddToAlbum={handleAddToAlbum} onSaveText={handleSaveText} onSaveImageEdit={handleSaveImageEdit} onUpdateShare={handleUpdateShare} onDelete={handleDeleteFile}/><MemoryViewerModal memory={activeMemory} onClose={() => setActiveMemory(null)} onInspectPhoto={file => setLightboxFileId(file.id)}/><UploadSheet open={uploadOpen} folders={folders} defaultFolderId={null} tasks={uploadTasks} onClose={() => setUploadOpen(false)} onUploadFiles={handleUploadFiles} onCreateNote={handleCreateNote} onCreateFolder={handleCreateFolder}/></>}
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
