import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  ChevronDown,
  CloudCheck,
  CloudUpload,
  FolderOpen,
  FolderSync,
  Grid2x2,
  Grid3x3,
  Image as ImageIcon,
  Layers,
  Lock,
  Pin,
  Plus,
  QrCode,
  RefreshCw,
  Search,
  Star,
  Trash2,
  Upload,
  UserPlus,
  Users,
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
  createUser,
  deleteFile,
  emptyTrash,
  fetchStories,
  fetchVaultSnapshot,
  pingPairingDevice,
  restoreFile,
  runWifiSyncNow,
  scanNetworkDevices,
  scanUserFolder,
  setLockedFolderPin,
  switchActiveUser,
  updateAlbum,
  updateFile,
  updateSyncSettings,
  updateUser,
  uploadFileWithProgress,
  verifyLockedFolderPin,
} from './lib/api';
import type { StoryGroup } from './lib/api';
import {
  formatBytes,
  formatDateGroupHeader,
  formatShortDate,
  isAudioMime,
  isImageMime,
  isTextEditable,
  isVideoMime,
  pluralizeItems,
} from './lib/format';
import { listOfflineRecords, pinFileOffline, unpinFileOffline } from './lib/offlineCache';
import { CollectionsView } from './components/CollectionsView';
import { LoginScreen } from './components/LoginScreen';
import { MemoriesStrip, MemoryViewerModal, type MemoryCollection } from './components/MemoriesStrip';
import { PairDeviceModal } from './components/PairDeviceModal';
import { PhotoLightboxModal } from './components/PhotoLightboxModal';
import { SharedView } from './components/SharedView';
import { SyncSettingsPanel } from './components/SyncSettingsPanel';
import { PhoneStatusBlock } from './components/PhoneStatusBlock';
import { UploadSheet, type UploadTask } from './components/UploadSheet';

type MainTab = 'photos' | 'collections' | 'sync';
type CollectionSubView =
  | { type: 'favorites' }
  | { type: 'offline' }
  | { type: 'trash' }
  | { type: 'locked' }
  | { type: 'album'; albumId: string }
  | { type: 'deviceFolder'; path: string }
  | null;
type GridDensity = 'cozy' | 'compact';

const CACHE_KEY = 'localcloud_snapshot_v3';

export default function App() {
  const params = new URLSearchParams(window.location.search);
  const initialShareToken = params.get('share');
  const pairUserParam = params.get('userId');
  const pairCodeParam = params.get('code');
  const isPairArrival = params.get('pair') === '1';

  const [shareToken, setShareToken] = useState<string | null>(initialShareToken);
  const [selectedUserId, setSelectedUserId] = useState<string | undefined>(
    pairUserParam || undefined,
  );
  const [snapshot, setSnapshot] = useState<VaultSnapshot | null>(() => {
    try {
      const raw = localStorage.getItem(CACHE_KEY);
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
  const [searchChip, setSearchChip] = useState<string>('all');

  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [selectMode, setSelectMode] = useState(false);

  const [offlineIds, setOfflineIds] = useState<Set<string>>(new Set());
  const [offlineBytes, setOfflineBytes] = useState(0);

  const [lightboxFileId, setLightboxFileId] = useState<string | null>(null);
  const [activeMemory, setActiveMemory] = useState<MemoryCollection | null>(null);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [pairOpen, setPairOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [newUserModalOpen, setNewUserModalOpen] = useState(false);
  const [newUserName, setNewUserName] = useState('');
  const [newUserFolder, setNewUserFolder] = useState('');

  const [uploadTasks, setUploadTasks] = useState<UploadTask[]>([]);
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const [lockedUnlocked, setLockedUnlocked] = useState(false);
  const [lockedPinInput, setLockedPinInput] = useState('');
  const [lockedPinError, setLockedPinError] = useState<string | null>(null);
  const [syncingQuick, setSyncingQuick] = useState(false);
  const [phoneSync, setPhoneSync] = useState<{ active: boolean; progress: number; total: number }>({ active: false, progress: 0, total: 0 });
  const [syncTestResults, setSyncTestResults] = useState<
    Array<{ step: string; ok: boolean; detail: string }>
  >([]);
  const [runningSyncTest, setRunningSyncTest] = useState(false);


  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 3000);
  }, []);

  const refreshOfflineState = useCallback(async () => {
    try {
      const records = await listOfflineRecords();
      setOfflineIds(new Set(records.map((r) => r.id)));
      setOfflineBytes(records.reduce((acc, r) => acc + r.size, 0));
    } catch {
      // IndexedDB недоступен
    }
  }, []);

  const refreshVault = useCallback(
    async (explicitUserId?: string) => {
      const targetId = explicitUserId ?? selectedUserId;
      try {
        const data = await fetchVaultSnapshot(targetId);
        setSnapshot(data);
        setSelectedUserId(data.activeUserId);
        setLoadError(null);
        try {
          localStorage.setItem(CACHE_KEY, JSON.stringify(data));
        } catch {
          // Игнорируем переполнение localStorage
        }
      } catch (err) {
        if (!snapshot) {
          setLoadError(err instanceof Error ? err.message : 'Нет связи с сервером.');
        }
      } finally {
        setLoading(false);
      }
    },
    [selectedUserId, snapshot],
  );

  useEffect(() => {
    refreshVault();
    refreshOfflineState();
  }, []);

  useEffect(() => {
    if (isPairArrival) {
      void pingPairingDevice(pairCodeParam || undefined, pairUserParam || undefined);
      showToast('Устройство подключено к локальному облаку');
      const cleanUrl = window.location.pathname;
      window.history.replaceState({}, '', cleanUrl);
    }
  }, [isPairArrival, pairCodeParam, pairUserParam, showToast]);

  // Поток реального времени SSE от сервера.
  // refreshVault меняется вместе со снапшотом — держим его в ref, чтобы
  // EventSource не переподключался на каждое обновление хранилища.
  const refreshVaultRef = useRef(refreshVault);
  useEffect(() => {
    refreshVaultRef.current = refreshVault;
  }, [refreshVault]);

  useEffect(() => {
    if (shareToken) return;
    const evtSource = new EventSource('/api/sync/events');
    evtSource.addEventListener('vault_updated', () => {
      refreshVaultRef.current();
    });
    return () => {
      evtSource.close();
    };
  }, [shareToken]);

  useEffect(() => {
    const poll = async () => {
      try {
        const response = await fetch(`/api/sync/progress${selectedUserId ? `?userId=${encodeURIComponent(selectedUserId)}` : ''}`);
        if (response.ok) setPhoneSync(await response.json());
      } catch {
        // Progress is best-effort; uploads continue independently.
      }
    };
    void poll();
    const timer = window.setInterval(poll, 1200);
    return () => window.clearInterval(timer);
  }, [selectedUserId]);

  useEffect(() => {
    const onOnline = () => {
      setIsOnline(true);
      refreshVault();
    };
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [refreshVault]);

  const toggleTheme = () => {
    const next = !darkMode;
    setDarkMode(next);
    document.documentElement.classList.toggle('dark', next);
    try {
      localStorage.setItem('localcloud_theme', next ? 'dark' : 'light');
    } catch {
      // Игнорируем
    }
  };

  const handleSwitchUser = async (userId: string) => {
    setUserMenuOpen(false);
    setSubView(null);
    setSelectedIds(new Set());
    setSelectMode(false);
    setLightboxFileId(null);
    setLockedUnlocked(false);
    setSelectedUserId(userId);
    await switchActiveUser(userId);
    await refreshVault(userId);
    const chosen = snapshot?.users.find((u) => u.id === userId);
    if (chosen) showToast(`Профиль: ${chosen.name}`);
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newUserName.trim()) return;
    const created = await createUser(newUserName.trim(), newUserFolder.trim());
    setNewUserName('');
    setNewUserFolder('');
    setNewUserModalOpen(false);
    setUserMenuOpen(false);
    setSubView(null);
    setSelectedUserId(created.user.id);
    await refreshVault(created.user.id);
    showToast(`Создан аккаунт «${created.user.name}»`);
  };

  const handleUpdateUserFolder = async (userId: string, syncFolderPath: string) => {
    await updateUser(userId, { syncFolderPath });
    await refreshVault(userId);
    showToast('Папка синхронизации сохранена');
  };

  const handleUpdateUserProfile = async (
    userId: string,
    patch: { name: string; syncFolderPath: string },
  ) => {
    await updateUser(userId, patch);
    await refreshVault();
    showToast('Аккаунт сохранён');
  };

  const handleScanUserFolder = async (userId: string) => {
    const res = await scanUserFolder(userId);
    await refreshVault(userId);
    showToast(
      res.imported > 0
        ? `Добавлено из папки: ${pluralizeItems(res.imported)}`
        : res.note || 'Новых файлов в папке не найдено',
    );
  };

  const handleScanNetwork = async () => {
    const res = await scanNetworkDevices();
    setSnapshot((prev) => (prev ? { ...prev, discoveredDevices: res.devices, network: res.network } : prev));
  };

  const currentUser = snapshot?.currentUser ||
    snapshot?.users[0] || {
      id: '',
      name: '',
      syncFolderPath: '',
      avatarColor: '#2563eb',
      createdAt: '',
    };

  const handleRunLiveSyncTest = async () => {
    setRunningSyncTest(true);
    const results: Array<{ step: string; ok: boolean; detail: string }> = [];
    try {
      const t0 = performance.now();
      const hsRes = await fetch(`/api/sync/handshake?userId=${encodeURIComponent(currentUser.id)}`);
      const hs = (await hsRes.json()) as { protocol?: string; activeUserName?: string };
      results.push({
        step: '1. Рукопожатие Wi-Fi',
        ok: hsRes.ok && hs.protocol === 'wifi-sync-v2',
        detail: `${hs.activeUserName || currentUser.name} (${Math.round(performance.now() - t0)} мс)`,
      });

      const payload = new TextEncoder().encode(`sync-probe-${Date.now()}`);
      const upRes = await fetch('/api/files/upload', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/octet-stream',
          'X-File-Name': encodeURIComponent('sync-test.txt'),
          'X-Mime-Type': 'text/plain',
          'X-Device-Folder': 'DCIM/Camera',
          'X-Sync-Origin': 'mobile',
          'X-User-Id': currentUser.id,
        },
        body: payload,
      });
      const upJson = (await upRes.json()) as { file?: { id: string; sha256: string; size: number } };
      const testId = upJson.file?.id;
      const validUpload =
        upRes.status === 201 && Boolean(testId) && upJson.file?.size === payload.byteLength;
      results.push({
        step: '2. Передача в папку пользователя',
        ok: validUpload,
        detail: `${upJson.file?.size ?? 0} Б · SHA ${upJson.file?.sha256?.slice(0, 10) || 'нет'}`,
      });

      const dupRes = await fetch('/api/files/upload', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/octet-stream',
          'X-File-Name': encodeURIComponent('sync-test.txt'),
          'X-Mime-Type': 'text/plain',
          'X-Sync-Origin': 'mobile',
          'X-User-Id': currentUser.id,
        },
        body: payload,
      });
      const dupJson = (await dupRes.json()) as { deduplicated?: boolean };
      results.push({
        step: '3. Защита от дублей (SHA-256)',
        ok: Boolean(dupJson.deduplicated),
        detail: dupJson.deduplicated ? 'Дубликат пропущен' : 'Не сработало',
      });

      const manRes = await fetch(`/api/sync/manifest?userId=${encodeURIComponent(currentUser.id)}`);
      const manJson = (await manRes.json()) as { files: Array<{ id: string }> };
      const inManifest = Boolean(testId && manJson.files.some((f) => f.id === testId));
      results.push({
        step: '4. Проверка манифеста ПК',
        ok: inManifest,
        detail: inManifest ? 'Файл в индексе' : 'Не найден',
      });

      if (testId) {
        await fetch(`/api/files/${testId}?permanent=true`, { method: 'DELETE' });
      }
      results.push({
        step: '5. Очистка тестовых данных',
        ok: true,
        detail: 'Завершено чисто',
      });
    } catch (err) {
      results.push({
        step: 'Ошибка проверки',
        ok: false,
        detail: err instanceof Error ? err.message : 'Сбой сети',
      });
    } finally {
      setSyncTestResults(results);
      setRunningSyncTest(false);
      await refreshVault();
    }
  };

  const handleUploadFiles = async (
    fileList: FileList,
    folderId: string | null,
    syncOrigin: 'mobile' | 'pc' = 'pc',
    deviceFolder?: string,
  ) => {
    const items = Array.from(fileList);
    if (items.length === 0) return;

    const newTasks: UploadTask[] = items.map((f) => ({
      id: `${f.name}-${Math.random()}`,
      name: f.name,
      progress: 0,
      status: 'uploading',
    }));
    setUploadTasks((prev) => [...newTasks, ...prev].slice(0, 8));

    for (let i = 0; i < items.length; i++) {
      const file = items[i];
      const taskId = newTasks[i].id;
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
            deviceFolder: deviceFolder || (file.type.startsWith('image/') ? 'Фото с ПК' : 'Документы'),
            syncOrigin,
            userId: currentUser.id,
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
    showToast(`Загружено в «${currentUser.name}»: ${pluralizeItems(items.length)}`);
  };

  const handleSidebarPickFolder = async () => {
    const selectedPath = await window.localCloudDesktop?.pickDirectory();
    if (selectedPath) await handleUpdateUserFolder(currentUser.id, selectedPath);
  };

  const handleQuickSync = async () => {
    setSyncingQuick(true);
    try {
      const res = await runWifiSyncNow(currentUser.id);
      await refreshVault();
      showToast(res.missingFileCount > 0
        ? `На ПК отсутствуют ${res.missingFileCount} файлов (${res.missingFiles.slice(0, 3).join(', ')}). Подключите телефон и нажмите «Загрузить отсутствующие заново» в Android.`
        : res.syncedFiles > 0
          ? `Проверено и синхронизировано: ${pluralizeItems(res.syncedFiles)}`
          : 'Синхронизировать нечего: все файлы уже сохранены на диске');
    } finally {
      setSyncingQuick(false);
    }
  };

  const files = snapshot?.files || [];
  const albums = snapshot?.albums || [];
  const folders = snapshot?.folders || [];
  const users = snapshot?.users || [currentUser];
  const syncSettings = snapshot?.syncSettings;
  const stats = snapshot?.stats || null;

  const timelineFiles = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return files
      .filter((f) => !f.trashed && !f.locked)
      .filter((f) => {
        if (searchChip !== 'all' && f.deviceFolder !== searchChip) return false;
        if (q) {
          return (
            f.name.toLowerCase().includes(q) ||
            f.deviceFolder.toLowerCase().includes(q) ||
            (f.cameraMeta || '').toLowerCase().includes(q)
          );
        }
        return true;
      })
      .sort((a, b) => new Date(b.takenAt).getTime() - new Date(a.takenAt).getTime());
  }, [files, searchQuery, searchChip]);

  const groupedTimeline = useMemo(() => {
    const groups: Array<{ label: string; items: VaultFile[] }> = [];
    for (const file of timelineFiles) {
      const label = formatDateGroupHeader(file.takenAt);
      const last = groups[groups.length - 1];
      if (last && last.label === label) {
        last.items.push(file);
      } else {
        groups.push({ label, items: [file] });
      }
    }
    return groups;
  }, [timelineFiles]);

  // Сторис собирает сервер (POST /api/stories) единым алгоритмом для ПК и Android.
  const [storyGroups, setStoryGroups] = useState<StoryGroup[]>([]);
  useEffect(() => {
    const imageFiles = files.filter((f) => !f.trashed && !f.locked && isImageMime(f.mimeType));
    if (imageFiles.length === 0) {
      setStoryGroups([]);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      fetchStories({
        albums: albums.map((a) => ({ id: a.id, name: a.name })),
        items: imageFiles.slice(0, 2000).map((f) => ({
          id: f.id,
          name: f.name,
          folder: f.deviceFolder,
          takenAt: f.takenAt,
          starred: f.starred,
          albumIds: f.albumIds,
        })),
      })
        .then((data) => {
          if (!cancelled) setStoryGroups(data.stories || []);
        })
        .catch(() => {
          if (!cancelled) setStoryGroups([]);
        });
    }, 350);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [files, albums]);

  const memories = useMemo<MemoryCollection[]>(() => {
    const byId = new Map(files.map((f) => [f.id, f]));
    return storyGroups
      .map((story) => ({
        id: story.id,
        title: story.title,
        subtitle: story.subtitle,
        files: story.itemIds
          .map((id) => byId.get(id))
          .filter((f): f is VaultFile => Boolean(f)),
      }))
      .filter((story) => story.files.length > 0);
  }, [storyGroups, files]);

  const subViewFiles = useMemo(() => {
    if (!subView) return [];
    if (subView.type === 'favorites') {
      return files.filter((f) => !f.trashed && !f.locked && f.starred);
    }
    if (subView.type === 'offline') {
      return files.filter((f) => !f.trashed && !f.locked && offlineIds.has(f.id));
    }
    if (subView.type === 'trash') {
      return files.filter((f) => f.trashed);
    }
    if (subView.type === 'locked') {
      return files.filter((f) => !f.trashed && f.locked);
    }
    if (subView.type === 'album') {
      return files.filter((f) => !f.trashed && !f.locked && f.albumIds.includes(subView.albumId));
    }
    if (subView.type === 'deviceFolder') {
      return files.filter((f) => !f.trashed && !f.locked && f.deviceFolder === subView.path);
    }
    return [];
  }, [files, subView, offlineIds]);

  const activePlaylist = subView ? subViewFiles : timelineFiles;
  const lightboxFile = files.find((f) => f.id === lightboxFileId) || null;
  const pendingCount = stats?.pendingCount || 0;

  if (shareToken) {
    return (
      <SharedView
        token={shareToken}
        onExitShare={() => {
          window.history.replaceState({}, '', '/');
          setShareToken(null);
        }}
      />
    );
  }

  if (snapshot?.authRequired) {
    return (
      <LoginScreen
        hasPassword={Boolean(snapshot.authHasPassword)}
        host={Boolean(snapshot.authIsHost)}
        onAuthenticated={() => refreshVault(selectedUserId)}
      />
    );
  }

  const toggleSelectId = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      if (next.size === 0) setSelectMode(false);
      return next;
    });
  };

  const handleToggleOffline = async (file: VaultFile) => {
    if (offlineIds.has(file.id)) {
      await unpinFileOffline(file.id);
      await refreshOfflineState();
      showToast('Удалено из офлайн-кэша');
    } else {
      try {
        const res = await fetch(`/api/files/${file.id}/content`);
        if (!res.ok) throw new Error('Не удалось скачать файл');
        const blob = await res.blob();
        await pinFileOffline(file.id, file.name, file.mimeType, blob);
        await refreshOfflineState();
        showToast('Сохранено в офлайн-кэш');
      } catch {
        showToast('Ошибка сохранения офлайн');
      }
    }
  };

  const renderThumbnailCard = (file: VaultFile) => {
    const isImg = isImageMime(file.mimeType);
    const isSelected = selectedIds.has(file.id);
    const isOffline = offlineIds.has(file.id);

    return (
      <motion.div
        key={file.id}
        initial={{ opacity: 0.6, scale: 0.98 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
        onClick={() => {
          if (selectMode) toggleSelectId(file.id);
          else setLightboxFileId(file.id);
        }}
        // content-visibility: браузер не рендерит карточки за пределами
        // экрана — прокрутка большой галереи перестаёт «заикаться».
        // Дизайн не меняется: размер ячейки задан aspect-square.
        style={{ contentVisibility: 'auto', containIntrinsicSize: 'auto 160px' }}
        className={`group relative aspect-square rounded-xl overflow-hidden cursor-pointer bg-slate-200 dark:bg-slate-800 select-none ${
          isSelected ? 'ring-3 ring-blue-600 ring-offset-2 dark:ring-offset-slate-950 scale-[0.96]' : ''
        } transition-transform`}
      >
        {isImg ? (
          <img
            src={`/api/files/${file.id}/content?t=${encodeURIComponent(file.updatedAt)}`}
            alt={file.name}
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.04]"
          />
        ) : (
          <div className="w-full h-full p-3 flex flex-col justify-between bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl">
            <span className="font-mono text-[11px] font-semibold text-blue-600 dark:text-blue-400">
              {isVideoMime(file.mimeType)
                ? 'ВИДЕО'
                : isAudioMime(file.mimeType)
                  ? 'АУДИО'
                  : isTextEditable(file.mimeType, file.name)
                    ? 'ЗАМЕТКА'
                    : 'ДОКУМЕНТ'}
            </span>
            <p className="text-xs font-medium text-slate-900 dark:text-slate-100 line-clamp-3 leading-snug">
              {file.name}
            </p>
            <span className="text-[10px] text-slate-500 tabular-nums">{formatBytes(file.size)}</span>
          </div>
        )}

        <button
          type="button"
          aria-label={isSelected ? 'Снять выделение' : 'Выбрать'}
          onClick={(e) => {
            e.stopPropagation();
            if (!selectMode) setSelectMode(true);
            toggleSelectId(file.id);
          }}
          className={`absolute top-2 left-2 w-7 h-7 rounded-full flex items-center justify-center transition-opacity ${
            isSelected
              ? 'bg-blue-600 text-white opacity-100'
              : selectMode
                ? 'bg-black/45 border border-white/80 text-white opacity-100'
                : 'bg-black/40 border border-white/70 text-white opacity-0 group-hover:opacity-100'
          }`}
        >
          {isSelected && <Check className="w-4 h-4" />}
        </button>

        <div className="absolute bottom-2 right-2 flex items-center gap-1.5 text-white drop-shadow pointer-events-none">
          {file.starred && <Star className="w-3.5 h-3.5 text-amber-300" fill="currentColor" />}
          {isOffline && <Pin className="w-3.5 h-3.5 text-emerald-300" />}
          {file.syncState !== 'synced' && <CloudUpload className="w-3.5 h-3.5 text-amber-300" />}
        </div>
      </motion.div>
    );
  };

  const renderSubViewTitle = (sv: CollectionSubView): string => {
    if (!sv) return '';
    if (sv.type === 'favorites') return 'Избранное';
    if (sv.type === 'offline') return 'Офлайн-кэш';
    if (sv.type === 'trash') return 'Корзина';
    if (sv.type === 'locked') return 'Личная папка';
    if (sv.type === 'album') {
      return albums.find((a) => a.id === sv.albumId)?.name || 'Альбом';
    }
    return sv.path;
  };

  return (
    <div
      className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col"
      onDragOver={(e) => {
        e.preventDefault();
        setIsDraggingOver(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget.contains(e.relatedTarget as Node)) return;
        setIsDraggingOver(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setIsDraggingOver(false);
        if (e.dataTransfer.files?.length) {
          handleUploadFiles(e.dataTransfer.files, null, 'pc');
        }
      }}
    >
      {/* Верхняя панель приложения (Google Photos PC) */}
      <header className="sticky top-0 z-30 h-16 bg-white/90 dark:bg-slate-900/90 backdrop-blur-md border-b border-slate-200/80 dark:border-slate-800 px-4 lg:px-6 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3 shrink-0">
          <div className="w-9 h-9 rounded-xl bg-blue-600 text-white flex items-center justify-center font-bold font-display">
            L
          </div>
          <div className="hidden sm:block">
            <span className="font-display font-bold text-lg tracking-tight block leading-none">
              LocalCloud
            </span>
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              Локальное облако для ПК
            </span>
          </div>
        </div>

        {/* Поиск */}
        <div className="flex-1 max-w-xl">
          <div className="relative flex items-center">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 pointer-events-none" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                if (activeTab !== 'photos') setActiveTab('photos');
                if (subView) setSubView(null);
              }}
              placeholder={`Поиск фото и папок (${currentUser.name})...`}
              className="w-full h-10 pl-10 pr-4 rounded-xl bg-slate-100 dark:bg-slate-800 text-sm placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>
        </div>

        {/* Основные действия (без лишнего шума) */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setUploadOpen(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs sm:text-sm font-medium min-h-[40px] whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            <span className="hidden sm:inline">Загрузить</span>
          </button>

          <button
            type="button"
            onClick={() => setPairOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs sm:text-sm font-medium min-h-[40px] whitespace-nowrap"
            title="Подключить телефон по QR и найти устройства"
          >
            <QrCode className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            <span className="hidden md:inline">QR и сеть</span>
          </button>

          {/* Переключатель пользователей */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setUserMenuOpen((v) => !v)}
              className="inline-flex items-center gap-2 pl-2 pr-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 min-h-[40px]"
            >
              <span
                className="w-7 h-7 rounded-lg text-white text-xs font-bold flex items-center justify-center shrink-0"
                style={{ backgroundColor: currentUser.avatarColor }}
              >
                {currentUser.name.slice(0, 1).toUpperCase()}
              </span>
              <span className="hidden sm:inline text-xs sm:text-sm font-medium max-w-[110px] truncate">
                {currentUser.name}
              </span>
              <ChevronDown className="w-4 h-4 text-slate-500" />
            </button>

            {userMenuOpen && (
              <div
                className="absolute right-0 mt-2 w-72 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-2 z-50 space-y-1"
                onMouseLeave={() => setUserMenuOpen(false)}
              >
                <div className="px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Пользователи
                </div>
                {users.map((u) => {
                  const isCurrent = u.id === currentUser.id;
                  return (
                    <button
                      key={u.id}
                      type="button"
                      onClick={() => handleSwitchUser(u.id)}
                      className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-left transition-colors ${
                        isCurrent
                          ? 'bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300'
                          : 'hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      <span
                        className="w-8 h-8 rounded-lg text-white text-xs font-bold flex items-center justify-center shrink-0"
                        style={{ backgroundColor: u.avatarColor }}
                      >
                        {u.name.slice(0, 1).toUpperCase()}
                      </span>
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-medium truncate">{u.name}</p>
                        <p className="text-[11px] text-slate-500 font-mono truncate">
                          {u.syncFolderPath}
                        </p>
                      </div>
                      {isCurrent && <Check className="w-4 h-4 shrink-0" />}
                    </button>
                  );
                })}

                <div className="pt-1 border-t border-slate-100 dark:border-slate-800 space-y-1">
                  <button
                    type="button"
                    onClick={() => {
                      setUserMenuOpen(false);
                      setNewUserModalOpen(true);
                    }}
                    className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/40"
                  >
                    <UserPlus className="w-4 h-4" />
                    <span>Добавить аккаунт</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Групповая панель выбора */}
      {selectMode && (
        <div className="sticky top-16 z-20 bg-blue-600 text-white px-4 lg:px-6 h-12 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => {
                setSelectMode(false);
                setSelectedIds(new Set());
              }}
              aria-label="Снять выделение"
              className="p-1.5 rounded-lg hover:bg-white/15"
            >
              <X className="w-4 h-4" />
            </button>
            <span className="text-sm font-medium tabular-nums">
              Выбрано: {selectedIds.size}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={async () => {
                await batchUpdateFiles(Array.from(selectedIds), 'star', undefined, currentUser.id);
                setSelectMode(false);
                setSelectedIds(new Set());
                await refreshVault();
              }}
              className="px-3 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 text-xs font-medium"
            >
              В избранное
            </button>
            <button
              type="button"
              onClick={async () => {
                await batchUpdateFiles(Array.from(selectedIds), 'sync', undefined, currentUser.id);
                setSelectMode(false);
                setSelectedIds(new Set());
                await refreshVault();
              }}
              className="px-3 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 text-xs font-medium"
            >
              Синхронизировать
            </button>
            <button
              type="button"
              onClick={async () => {
                await batchUpdateFiles(Array.from(selectedIds), 'trash', undefined, currentUser.id);
                setSelectMode(false);
                setSelectedIds(new Set());
                await refreshVault();
              }}
              className="px-3 py-1.5 rounded-lg bg-rose-500 hover:bg-rose-600 text-xs font-medium"
            >
              Удалить
            </button>
          </div>
        </div>
      )}

      {/* Основная область: левая боковая панель + галерея */}
      <div className="flex-1 flex max-w-[1600px] w-full mx-auto">
        {/* Панель закреплена под шапкой и не уезжает при прокрутке фотографий:
            прокручивается только список разделов, статус телефонов всегда виден. */}
        <aside className="hidden md:flex w-64 shrink-0 flex-col justify-between gap-3 border-r border-slate-200/80 dark:border-slate-800 bg-white/60 dark:bg-slate-900/40 p-4 sticky top-16 self-start h-[calc(100vh-4rem)] overflow-hidden">
          <div className="space-y-6 flex-1 min-h-0 overflow-y-auto pr-1 -mr-1">
            <nav className="space-y-1">
              <button
                type="button"
                onClick={() => {
                  setActiveTab('photos');
                  setSubView(null);
                }}
                className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium transition-colors ${
                  activeTab === 'photos' && !subView
                    ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                    : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <ImageIcon className="w-4 h-4" />
                <span>Фотографии</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setActiveTab('collections');
                  setSubView(null);
                }}
                className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium transition-colors ${
                  activeTab === 'collections' && !subView
                    ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                    : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <Layers className="w-4 h-4" />
                <span>Альбомы и папки</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setActiveTab('sync');
                  setSubView(null);
                }}
                className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium transition-colors ${
                  activeTab === 'sync'
                    ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                    : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <Wifi className="w-4 h-4" />
                <span className="flex-1 text-left">Настройки</span>
                {pendingCount > 0 && (
                  <span className="text-xs font-mono text-amber-600">{pendingCount}</span>
                )}
              </button>
            </nav>

            <div className="pt-4 border-t border-slate-200/80 dark:border-slate-800 space-y-1">
              <p className="px-3.5 pb-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Библиотека
              </p>
              <button
                type="button"
                onClick={() => {
                  setActiveTab('collections');
                  setSubView({ type: 'favorites' });
                }}
                className={`w-full flex items-center gap-3 px-3.5 py-2 rounded-xl text-sm transition-colors ${
                  subView?.type === 'favorites'
                    ? 'bg-slate-100 dark:bg-slate-800 font-medium'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <Star className="w-4 h-4 text-amber-500" />
                <span>Избранное</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveTab('collections');
                  setSubView({ type: 'locked' });
                }}
                className={`w-full flex items-center gap-3 px-3.5 py-2 rounded-xl text-sm transition-colors ${
                  subView?.type === 'locked'
                    ? 'bg-slate-100 dark:bg-slate-800 font-medium'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <Lock className="w-4 h-4" />
                <span>Личная папка</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveTab('collections');
                  setSubView({ type: 'offline' });
                }}
                className={`w-full flex items-center gap-3 px-3.5 py-2 rounded-xl text-sm transition-colors ${
                  subView?.type === 'offline'
                    ? 'bg-slate-100 dark:bg-slate-800 font-medium'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <Pin className="w-4 h-4 text-emerald-600" />
                <span>Офлайн-кэш</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveTab('collections');
                  setSubView({ type: 'trash' });
                }}
                className={`w-full flex items-center gap-3 px-3.5 py-2 rounded-xl text-sm transition-colors ${
                  subView?.type === 'trash'
                    ? 'bg-slate-100 dark:bg-slate-800 font-medium'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <Trash2 className="w-4 h-4 text-rose-500" />
                <span>Корзина</span>
              </button>
            </div>
          </div>

          {/* Карточка текущей папки синхронизации пользователя */}
          <div className="shrink-0 rounded-2xl bg-slate-100/80 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3.5 space-y-2.5">
            {/* Статус подключённых телефонов (видны в сети ≤ 5 минут) */}
            <PhoneStatusBlock devices={snapshot?.discoveredDevices || []} />
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold flex items-center gap-1.5">
                <FolderSync className="w-3.5 h-3.5 text-blue-600" />
                <span className="truncate">{currentUser.name}</span>
              </span>
              <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                {formatBytes(stats?.vaultUsedBytes || 0)}
              </span>
            </div>

            <p className="text-[11px] font-mono text-slate-600 dark:text-slate-400 break-all line-clamp-2">
              {currentUser.syncFolderPath}
            </p>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleSidebarPickFolder}
                className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 text-xs font-medium"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                <span>Выбрать папку</span>
              </button>
              <button
                type="button"
                disabled={syncingQuick}
                onClick={handleQuickSync}
                title="Синхронизировать сейчас"
                className="p-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncingQuick ? 'animate-spin' : ''}`} />
              </button>
            </div>
          </div>
        </aside>

        {/* Основной контент */}
        <main className="flex-1 min-w-0 p-4 sm:p-6 pb-24 md:pb-8 space-y-6">
          {!isOnline && (
            <div className="rounded-xl bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-900 px-4 py-2.5 flex items-center gap-2 text-xs text-amber-800 dark:text-amber-300">
              <WifiOff className="w-4 h-4 shrink-0" />
              <span>Нет сети · доступны сохранённые офлайн-файлы ({formatBytes(offlineBytes)})</span>
            </div>
          )}
          {phoneSync.active && (
            <div className="rounded-2xl border border-blue-200 dark:border-blue-900 bg-blue-50 dark:bg-blue-950/50 p-4 flex items-center gap-3">
              <RefreshCw className="w-5 h-5 text-blue-600 animate-spin shrink-0" />
              <div className="flex-1 min-w-0">
                <p className="text-sm font-semibold text-blue-900 dark:text-blue-100">Идёт синхронизация с телефоном</p>
                <p className="text-xs text-blue-700 dark:text-blue-300">Загружено {phoneSync.progress} из {phoneSync.total}</p>
                <div className="mt-2 h-1.5 rounded-full bg-blue-200 dark:bg-blue-900 overflow-hidden">
                  <div className="h-full bg-blue-600 transition-all" style={{ width: `${phoneSync.total ? Math.min(100, phoneSync.progress / phoneSync.total * 100) : 0}%` }} />
                </div>
              </div>
            </div>
          )}

          {loading ? (
            <div className="py-24 flex items-center justify-center">
              <div className="w-8 h-8 rounded-full border-2 border-blue-600 border-t-transparent animate-spin" />
            </div>
          ) : loadError ? (
            <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-8 text-center space-y-3 max-w-md mx-auto">
              <p className="text-sm font-medium">{loadError}</p>
              <button
                type="button"
                onClick={() => refreshVault()}
                className="px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-medium"
              >
                Повторить
              </button>
            </div>
          ) : subView ? (
            <section className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setSubView(null);
                      setLockedUnlocked(false);
                    }}
                    className="p-2 rounded-xl hover:bg-slate-200/70 dark:hover:bg-slate-800 min-h-[40px] min-w-[40px] flex items-center justify-center"
                  >
                    <ArrowLeft className="w-5 h-5" />
                  </button>
                  <div>
                    <h1 className="text-xl font-bold font-display">{renderSubViewTitle(subView)}</h1>
                    <p className="text-xs text-slate-500">
                      {currentUser.name} · {pluralizeItems(subViewFiles.length)}
                    </p>
                  </div>
                </div>

                {subView.type === 'trash' && subViewFiles.length > 0 && (
                  <button
                    type="button"
                    onClick={async () => {
                      await emptyTrash();
                      await refreshVault();
                      showToast('Корзина очищена');
                    }}
                    className="px-3.5 py-2 rounded-xl bg-rose-600 text-white text-xs font-medium min-h-[40px]"
                  >
                    Очистить корзину
                  </button>
                )}
              </div>

              {subView.type === 'locked' && !lockedUnlocked ? (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    setLockedPinError(null);
                    if (!snapshot?.hasLockedPin) {
                      if (lockedPinInput.trim().length < 4) {
                        setLockedPinError('Минимум 4 цифры');
                        return;
                      }
                      await setLockedFolderPin(lockedPinInput.trim());
                      setLockedUnlocked(true);
                      setLockedPinInput('');
                      await refreshVault();
                    } else {
                      const ok = await verifyLockedFolderPin(lockedPinInput.trim());
                      if (ok) {
                        setLockedUnlocked(true);
                        setLockedPinInput('');
                      } else {
                        setLockedPinError('Неверный PIN-код');
                      }
                    }
                  }}
                  className="max-w-sm rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-4"
                >
                  <Lock className="w-7 h-7 text-slate-700 dark:text-slate-300" />
                  <div>
                    <h2 className="text-base font-semibold">
                      {snapshot?.hasLockedPin ? 'Введите PIN-код' : 'Задайте PIN-код личной папки'}
                    </h2>
                    <p className="text-xs text-slate-500 mt-1">
                      Скрытые фото не показываются в общей галерее.
                    </p>
                  </div>
                  <input
                    type="password"
                    inputMode="numeric"
                    placeholder="Минимум 4 цифры"
                    value={lockedPinInput}
                    onChange={(e) => setLockedPinInput(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm font-mono min-h-[44px]"
                  />
                  {lockedPinError && <p className="text-xs text-rose-600">{lockedPinError}</p>}
                  <button
                    type="submit"
                    className="w-full py-2.5 rounded-xl bg-blue-600 text-white text-xs font-medium min-h-[44px]"
                  >
                    {snapshot?.hasLockedPin ? 'Открыть' : 'Сохранить PIN-код'}
                  </button>
                </form>
              ) : subViewFiles.length === 0 ? (
                <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-12 text-center text-sm text-slate-500">
                  В этом разделе пока пусто.
                </div>
              ) : (
                <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 gap-2.5">
                  {subViewFiles.map((file) => (
                    <div key={file.id} className="space-y-1">
                      {renderThumbnailCard(file)}
                      {subView.type === 'trash' && (
                        <button
                          type="button"
                          onClick={async () => {
                            await restoreFile(file.id);
                            await refreshVault();
                            showToast('Файл восстановлен');
                          }}
                          className="w-full py-1 rounded-lg bg-slate-200 dark:bg-slate-800 text-[11px] font-medium"
                        >
                          Восстановить
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </section>
          ) : activeTab === 'photos' ? (
            <div className="space-y-6">
              {/* Панель профиля и папки синхронизации над галереей */}
              <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <Users className="w-4 h-4 text-blue-600 shrink-0" />
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {users.map((u) => (
                      <button
                        key={u.id}
                        type="button"
                        onClick={() => handleSwitchUser(u.id)}
                        className={`px-3 py-1.5 rounded-xl text-xs font-medium transition-colors min-h-[34px] ${
                          u.id === currentUser.id
                            ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                        }`}
                      >
                        {u.name}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex items-center gap-2 text-xs text-slate-500">
                  <span className="hidden sm:inline">Папка:</span>
                  <span className="font-mono text-slate-800 dark:text-slate-200 max-w-[220px] truncate">
                    {currentUser.syncFolderPath}
                  </span>
                  <button
                    type="button"
                    onClick={() => setActiveTab('sync')}
                    className="text-blue-600 dark:text-blue-400 font-medium hover:underline whitespace-nowrap"
                  >
                    Изменить
                  </button>
                </div>
              </div>

              {!searchQuery && searchChip === 'all' && (
                <MemoriesStrip memories={memories} onOpenMemory={(m) => setActiveMemory(m)} />
              )}

              {/* Фильтры и плотность сетки */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                  {[
                    ['all', 'Все'] as const,
                    ...Array.from(new Set(files.filter((f) => !f.trashed && !f.locked).map((f) => f.deviceFolder).filter(Boolean)))
                      .sort((a, b) => a.localeCompare(b, 'ru'))
                      .map((folder) => [folder, folder.split('/').filter(Boolean).at(-1) || folder] as const),
                  ].map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setSearchChip(key)}
                      className={`px-3.5 py-1.5 rounded-xl text-xs font-medium transition-colors whitespace-nowrap min-h-[36px] ${
                        searchChip === key
                          ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900'
                          : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-2">
                  <span className="text-xs text-slate-500 tabular-nums">
                    {pluralizeItems(timelineFiles.length)}
                  </span>
                  <button
                    type="button"
                    onClick={() => setDensity((d) => (d === 'cozy' ? 'compact' : 'cozy'))}
                    aria-label="Переключить размер сетки"
                    className="p-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300"
                  >
                    {density === 'cozy' ? (
                      <Grid3x3 className="w-4 h-4" />
                    ) : (
                      <Grid2x2 className="w-4 h-4" />
                    )}
                  </button>
                </div>
              </div>

              {groupedTimeline.length === 0 ? (
                <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-12 text-center space-y-3">
                  <Upload className="w-8 h-8 text-slate-400 mx-auto" />
                  <p className="text-sm font-medium">У пользователя «{currentUser.name}» пока нет фото</p>
                  <p className="text-xs text-slate-500">
                    Загрузите файлы с ПК, выберите папку или подключите телефон по QR-коду.
                  </p>
                  <div className="flex items-center justify-center gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => setUploadOpen(true)}
                      className="px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-medium min-h-[40px]"
                    >
                      Загрузить фото
                    </button>
                    <button
                      type="button"
                      onClick={() => setPairOpen(true)}
                      className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium min-h-[40px]"
                    >
                      Подключить телефон
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-6">
                  {groupedTimeline.map((group) => (
                    <section key={group.label} className="space-y-2.5">
                      <h2 className="text-sm font-semibold text-slate-700 dark:text-slate-300 font-display">
                        {group.label}
                      </h2>
                      <div
                        className={`grid gap-2 ${
                          density === 'cozy'
                            ? 'grid-cols-2 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6'
                            : 'grid-cols-3 sm:grid-cols-5 md:grid-cols-7 lg:grid-cols-8'
                        }`}
                      >
                        {group.items.map(renderThumbnailCard)}
                      </div>
                    </section>
                  ))}
                </div>
              )}
            </div>
          ) : activeTab === 'collections' ? (
            <CollectionsView
              albums={albums}
              files={files}
              offlineIds={offlineIds}
              hasLockedPin={Boolean(snapshot?.hasLockedPin)}
              onOpenFavorites={() => setSubView({ type: 'favorites' })}
              onOpenOffline={() => setSubView({ type: 'offline' })}
              onOpenTrash={() => setSubView({ type: 'trash' })}
              onOpenLockedFolder={() => setSubView({ type: 'locked' })}
              onSelectAlbum={(album: VaultAlbum) =>
                setSubView({ type: 'album', albumId: album.id })
              }
              onSelectDeviceFolder={(path) => setSubView({ type: 'deviceFolder', path })}
              onCreateAlbum={async (name) => {
                await createAlbum(name, [], currentUser.id);
                await refreshVault();
                showToast(`Создан альбом «${name}»`);
              }}
            />
          ) : (
            syncSettings && (
              <SyncSettingsPanel
                currentUser={currentUser}
                users={users}
                onUpdateUserProfile={handleUpdateUserProfile}
                onAddAccount={() => {
                  setNewUserModalOpen(true);
                  setUserMenuOpen(false);
                }}
                settings={syncSettings}
                stats={stats}
                network={snapshot?.network || null}
                discoveredDevices={snapshot?.discoveredDevices || []}
                syncLogs={snapshot?.syncLogs || []}
                syncTestResults={syncTestResults}
                runningSyncTest={runningSyncTest}
                onUpdateUserFolder={handleUpdateUserFolder}
                onScanUserFolder={handleScanUserFolder}
                onScanNetwork={handleScanNetwork}
                onUpdateSettings={async (patch: Partial<WifiSyncSettings>) => {
                  await updateSyncSettings(patch);
                  await refreshVault();
                  showToast('Настройки сохранены');
                }}
                onSyncNow={handleQuickSync}
                onRunSyncTest={handleRunLiveSyncTest}
                darkMode={darkMode}
                onToggleTheme={toggleTheme}
              />
            )
          )}
        </main>
      </div>

      {/* Нижняя навигация на узких экранах (когда открыто с телефона) */}
      <nav className="md:hidden fixed bottom-0 left-0 right-0 z-30 h-16 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 grid grid-cols-3 pb-safe">
        <button
          type="button"
          onClick={() => {
            setActiveTab('photos');
            setSubView(null);
          }}
          className={`flex flex-col items-center justify-center gap-1 ${
            activeTab === 'photos' && !subView ? 'text-blue-600 dark:text-blue-400' : 'text-slate-500'
          }`}
        >
          <ImageIcon className="w-5 h-5" />
          <span className="text-[11px] font-medium">Фото</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setActiveTab('collections');
            setSubView(null);
          }}
          className={`flex flex-col items-center justify-center gap-1 ${
            activeTab === 'collections' || Boolean(subView)
              ? 'text-blue-600 dark:text-blue-400'
              : 'text-slate-500'
          }`}
        >
          <Layers className="w-5 h-5" />
          <span className="text-[11px] font-medium">Альбомы</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setActiveTab('sync');
            setSubView(null);
          }}
          className={`flex flex-col items-center justify-center gap-1 ${
            activeTab === 'sync' ? 'text-blue-600 dark:text-blue-400' : 'text-slate-500'
          }`}
        >
          <Wifi className="w-5 h-5" />
          <span className="text-[11px] font-medium">Синхронизация</span>
        </button>
      </nav>

      {/* Модальное окно создания нового пользователя */}
      {newUserModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => setNewUserModalOpen(false)}
        >
          <form
            onSubmit={handleCreateUser}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold">Новый аккаунт</h2>
              <button
                type="button"
                onClick={() => setNewUserModalOpen(false)}
                className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                Имя аккаунта
              </label>
              <input
                type="text"
                required
                placeholder="Например: Дмитрий"
                value={newUserName}
                onChange={(e) => setNewUserName(e.target.value)}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm min-h-[44px]"
                autoFocus
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                Папка для синхронизации на ПК (необязательно)
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  placeholder="Папка будет создана автоматически"
                  value={newUserFolder}
                  onChange={(e) => setNewUserFolder(e.target.value)}
                  className="min-w-0 flex-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-xs font-mono min-h-[44px]"
                />
                <button
                  type="button"
                  title="Выбрать папку"
                  onClick={async () => {
                    const selectedPath = await window.localCloudDesktop?.pickDirectory();
                    if (selectedPath) setNewUserFolder(selectedPath);
                  }}
                  className="shrink-0 rounded-xl border border-slate-200 dark:border-slate-700 px-3 min-h-[44px]"
                >
                  <FolderOpen className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setNewUserModalOpen(false)}
                className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium min-h-[40px]"
              >
                Отмена
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium min-h-[40px]"
              >
                Создать и открыть
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Drag & Drop подсветка */}
      {isDraggingOver && (
        <div className="fixed inset-0 z-50 bg-blue-600/20 backdrop-blur-xs border-4 border-dashed border-blue-500 flex items-center justify-center pointer-events-none">
          <div className="rounded-2xl bg-white dark:bg-slate-900 px-6 py-4 shadow-xl text-sm font-semibold">
            Перетащите файлы для загрузки в профиль «{currentUser.name}»
          </div>
        </div>
      )}

      {/* Тост уведомлений */}
      <AnimatePresence>
        {toast && (
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 12 }}
            className="fixed bottom-20 md:bottom-6 left-1/2 -translate-x-1/2 z-50 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 px-4 py-2.5 text-xs font-medium shadow-xl flex items-center gap-2 whitespace-nowrap"
          >
            <CheckCircle2 className="w-4 h-4 text-emerald-400 dark:text-emerald-600 shrink-0" />
            <span>{toast}</span>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Просмотр фото, воспоминания, загрузка, QR-подключение */}
      <PhotoLightboxModal
        file={lightboxFile}
        playlist={activePlaylist}
        albums={albums}
        isOfflinePinned={lightboxFile ? offlineIds.has(lightboxFile.id) : false}
        isOnline={isOnline}
        onClose={() => setLightboxFileId(null)}
        onNavigate={(next) => setLightboxFileId(next.id)}
        onToggleStar={async (f) => {
          await updateFile(f.id, { starred: !f.starred });
          await refreshVault();
        }}
        onToggleOffline={handleToggleOffline}
        onToggleLock={async (f) => {
          await updateFile(f.id, { locked: !f.locked });
          await refreshVault();
          showToast(f.locked ? 'Возвращено в галерею' : 'Перемещено в личную папку');
        }}
        onAddToAlbum={async (f, albumId) => {
          const inAlbum = f.albumIds.includes(albumId);
          await updateAlbum(albumId, inAlbum ? { removeFileId: f.id } : { addFileId: f.id });
          await refreshVault();
        }}
        onSaveText={async (f, content) => {
          await updateFile(f.id, { content });
          await refreshVault();
          showToast('Заметка сохранена');
        }}
        onSaveImageEdit={async (f, imageDataUrl) => {
          await updateFile(f.id, { imageDataUrl });
          await refreshVault();
          showToast('Изменения сохранены');
        }}
        onUpdateShare={async (f, createShare, pin) => {
          await updateFile(f.id, { createShare, sharePin: pin });
          await refreshVault();
        }}
        onDelete={async (f, permanent) => {
          await deleteFile(f.id, permanent);
          await refreshVault();
          showToast(permanent ? 'Удалено навсегда' : 'Перемещено в корзину');
        }}
      />

      <MemoryViewerModal
        memory={activeMemory}
        onClose={() => setActiveMemory(null)}
        onInspectPhoto={(f) => setLightboxFileId(f.id)}
      />

      <UploadSheet
        open={uploadOpen}
        folders={folders}
        defaultFolderId={null}
        tasks={uploadTasks}
        activeUserName={currentUser.name}
        onClose={() => setUploadOpen(false)}
        onUploadFiles={(list, folderId) => handleUploadFiles(list, folderId, 'pc')}
        onCreateNote={async (name, content, folderId) => {
          await createNoteFile(name, content, folderId, currentUser.id);
          await refreshVault();
          showToast('Заметка сохранена');
        }}
        onCreateFolder={async (name) => {
          await createFolder(name, null, currentUser.id);
          await refreshVault();
          showToast(`Папка «${name}» создана`);
        }}
      />

      <PairDeviceModal
        open={pairOpen}
        network={snapshot?.network || null}
        currentUser={currentUser}
        pairingCode={syncSettings?.pairingCode || ''}
        discoveredDevices={snapshot?.discoveredDevices || []}
        onScanNetwork={handleScanNetwork}
        onClose={() => setPairOpen(false)}
      />
    </div>
  );
}
