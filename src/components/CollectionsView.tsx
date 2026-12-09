import { useState } from 'react';
import { Folder, Lock, Pin, Plus, Star, Trash2 } from 'lucide-react';
import type { VaultAlbum, VaultFile } from '../types/vault';
import { pluralizeItems } from '../lib/format';

interface CollectionsViewProps {
  albums: VaultAlbum[];
  files: VaultFile[];
  offlineIds: Set<string>;
  hasLockedPin: boolean;
  onOpenFavorites: () => void;
  onOpenOffline: () => void;
  onOpenTrash: () => void;
  onOpenLockedFolder: () => void;
  onSelectAlbum: (album: VaultAlbum) => void;
  onSelectDeviceFolder: (folderPath: string) => void;
  onCreateAlbum: (name: string) => Promise<void>;
}

export function CollectionsView({
  albums,
  files,
  offlineIds,
  hasLockedPin,
  onOpenFavorites,
  onOpenOffline,
  onOpenTrash,
  onOpenLockedFolder,
  onSelectAlbum,
  onSelectDeviceFolder,
  onCreateAlbum,
}: CollectionsViewProps) {
  const [creatingAlbum, setCreatingAlbum] = useState(false);
  const [albumName, setAlbumName] = useState('');

  const activeFiles = files.filter((f) => !f.trashed && !f.locked);
  const favCount = activeFiles.filter((f) => f.starred).length;
  const trashCount = files.filter((f) => f.trashed).length;
  const lockedCount = files.filter((f) => !f.trashed && f.locked).length;

  const deviceFolders = Array.from(
    activeFiles.reduce((map, file) => {
      const list = map.get(file.deviceFolder) || [];
      list.push(file);
      map.set(file.deviceFolder, list);
      return map;
    }, new Map<string, VaultFile[]>()),
  );

  const handleAlbumCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!albumName.trim()) return;
    await onCreateAlbum(albumName.trim());
    setAlbumName('');
    setCreatingAlbum(false);
  };

  return (
    <div className="space-y-8">
      {/* Быстрые разделы */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <button
          type="button"
          onClick={onOpenFavorites}
          className="flex items-center gap-3 p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 text-left min-h-[68px] transition-colors"
        >
          <Star className="w-5 h-5 text-amber-500 shrink-0" />
          <div className="min-w-0">
            <span className="block text-sm font-semibold truncate">Избранное</span>
            <span className="block text-xs text-slate-500 tabular-nums">{pluralizeItems(favCount)}</span>
          </div>
        </button>

        <button
          type="button"
          onClick={onOpenLockedFolder}
          className="flex items-center gap-3 p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 text-left min-h-[68px] transition-colors"
        >
          <Lock className="w-5 h-5 text-slate-700 dark:text-slate-300 shrink-0" />
          <div className="min-w-0">
            <span className="block text-sm font-semibold truncate">Личная папка</span>
            <span className="block text-xs text-slate-500 tabular-nums">
              {hasLockedPin ? `${pluralizeItems(lockedCount)}` : 'Задать PIN-код'}
            </span>
          </div>
        </button>

        <button
          type="button"
          onClick={onOpenOffline}
          className="flex items-center gap-3 p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 text-left min-h-[68px] transition-colors"
        >
          <Pin className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0" />
          <div className="min-w-0">
            <span className="block text-sm font-semibold truncate">Офлайн-кэш</span>
            <span className="block text-xs text-slate-500 tabular-nums">{pluralizeItems(offlineIds.size)}</span>
          </div>
        </button>

        <button
          type="button"
          onClick={onOpenTrash}
          className="flex items-center gap-3 p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 text-left min-h-[68px] transition-colors"
        >
          <Trash2 className="w-5 h-5 text-rose-500 shrink-0" />
          <div className="min-w-0">
            <span className="block text-sm font-semibold truncate">Корзина</span>
            <span className="block text-xs text-slate-500 tabular-nums">{pluralizeItems(trashCount)}</span>
          </div>
        </button>
      </section>

      {/* Альбомы */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold font-display">Альбомы</h2>
          <button
            type="button"
            onClick={() => setCreatingAlbum((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/40 min-h-[40px]"
          >
            <Plus className="w-4 h-4" />
            <span>Новый альбом</span>
          </button>
        </div>

        {creatingAlbum && (
          <form onSubmit={handleAlbumCreate} className="flex items-center gap-2 max-w-md">
            <input
              type="text"
              placeholder="Название альбома..."
              value={albumName}
              onChange={(e) => setAlbumName(e.target.value)}
              className="flex-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-sm min-h-[44px]"
              autoFocus
            />
            <button
              type="submit"
              className="px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-medium min-h-[44px]"
            >
              Создать
            </button>
          </form>
        )}

        {albums.length === 0 ? (
          <p className="text-sm text-slate-500 dark:text-slate-400">
            У этого пользователя пока нет альбомов.
          </p>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
            {albums.map((album) => {
              const items = activeFiles.filter((f) => f.albumIds.includes(album.id));
              const cover = items.find((f) => f.id === album.coverFileId) || items[0];
              return (
                <button
                  key={album.id}
                  type="button"
                  onClick={() => onSelectAlbum(album)}
                  className="group text-left space-y-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 rounded-2xl"
                >
                  <div className="aspect-square rounded-2xl overflow-hidden bg-slate-200 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-800">
                    {cover ? (
                      <img
                        src={`/api/files/${cover.id}/content`}
                        alt={album.name}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover transition-transform duration-200 group-hover:scale-105"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-slate-400">
                        <Folder className="w-8 h-8" />
                      </div>
                    )}
                  </div>
                  <div className="px-1">
                    <p className="text-sm font-medium truncate">{album.name}</p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      {pluralizeItems(items.length)}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* Папки источников */}
      <section className="space-y-4">
        <h2 className="text-base font-semibold font-display">Папки с устройств</h2>
        {deviceFolders.length === 0 ? (
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Папки появятся после загрузки или синхронизации фотографий.
          </p>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
            {deviceFolders.map(([folderPath, folderFiles]) => {
              const cover = folderFiles.find((f) => f.mimeType.startsWith('image/'));
              return (
                <button
                  key={folderPath}
                  type="button"
                  onClick={() => onSelectDeviceFolder(folderPath)}
                  className="group text-left space-y-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 rounded-2xl"
                >
                  <div className="aspect-square rounded-2xl overflow-hidden bg-slate-100 dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800">
                    {cover ? (
                      <img
                        src={`/api/files/${cover.id}/content`}
                        alt={folderPath}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover transition-transform duration-200 group-hover:scale-105"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-slate-400">
                        <Folder className="w-8 h-8" />
                      </div>
                    )}
                  </div>
                  <div className="px-1">
                    <p className="text-sm font-medium truncate font-mono">{folderPath}</p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      {pluralizeItems(folderFiles.length)}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
