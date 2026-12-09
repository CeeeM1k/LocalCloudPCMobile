import { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import {
  ArrowLeft,
  Check,
  ChevronLeft,
  ChevronRight,
  CloudCheck,
  CloudUpload,
  Copy,
  Download,
  FolderPlus,
  Info,
  Lock,
  Pin,
  PinOff,
  RotateCw,
  Share2,
  SlidersHorizontal,
  Star,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { VaultAlbum, VaultFile } from '../types/vault';
import {
  formatBytes,
  formatShortDate,
  getFileExtensionLabel,
  isAudioMime,
  isImageMime,
  isPdfMime,
  isTextEditable,
  isVideoMime,
} from '../lib/format';
import { getOfflineFileBlob } from '../lib/offlineCache';
import { QrCodeBlock } from './QrCodeBlock';

interface PhotoLightboxModalProps {
  file: VaultFile | null;
  playlist: VaultFile[];
  albums: VaultAlbum[];
  isOfflinePinned: boolean;
  isOnline: boolean;
  contained?: boolean;
  onClose: () => void;
  onNavigate: (file: VaultFile) => void;
  onToggleStar: (file: VaultFile) => Promise<void>;
  onToggleOffline: (file: VaultFile) => Promise<void>;
  onToggleLock: (file: VaultFile) => Promise<void>;
  onAddToAlbum: (file: VaultFile, albumId: string) => Promise<void>;
  onSaveText: (file: VaultFile, content: string) => Promise<void>;
  onSaveImageEdit: (file: VaultFile, dataUrl: string) => Promise<void>;
  onUpdateShare: (file: VaultFile, createShare: boolean, pin?: string | null) => Promise<void>;
  onDelete: (file: VaultFile, permanent?: boolean) => Promise<void>;
}

export function PhotoLightboxModal({
  file,
  playlist,
  albums,
  isOfflinePinned,
  isOnline,
  contained = false,
  onClose,
  onNavigate,
  onToggleStar,
  onToggleOffline,
  onToggleLock,
  onAddToAlbum,
  onSaveText,
  onSaveImageEdit,
  onUpdateShare,
  onDelete,
}: PhotoLightboxModalProps) {
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [textContent, setTextContent] = useState('');
  const [loading, setLoading] = useState(false);
  const [zoom, setZoom] = useState(1);

  const [drawer, setDrawer] = useState<'none' | 'info' | 'share' | 'edit' | 'album'>('none');
  const [brightness, setBrightness] = useState(100);
  const [contrast, setContrast] = useState(100);
  const [saturate, setSaturate] = useState(100);
  const [rotation, setRotation] = useState(0);
  const [savingEdit, setSavingEdit] = useState(false);

  const [editingText, setEditingText] = useState(false);
  const [pinDraft, setPinDraft] = useState('');
  const [copiedLink, setCopiedLink] = useState(false);

  const imgRef = useRef<HTMLImageElement>(null);

  const currentIdx = file ? playlist.findIndex((item) => item.id === file.id) : -1;
  const prevFile = currentIdx > 0 ? playlist[currentIdx - 1] : null;
  const nextFile = currentIdx >= 0 && currentIdx < playlist.length - 1 ? playlist[currentIdx + 1] : null;

  useEffect(() => {
    if (!file) return;
    setZoom(1);
    setDrawer('none');
    setBrightness(100);
    setContrast(100);
    setSaturate(100);
    setRotation(0);
    setEditingText(false);
    setCopiedLink(false);

    let revokedUrl: string | null = null;
    let cancelled = false;

    async function load() {
      if (!file) return;
      setLoading(true);
      try {
        let blob: Blob | null = null;
        if (isOfflinePinned) {
          blob = await getOfflineFileBlob(file.id);
        }
        if (!blob && isOnline) {
          const res = await fetch(`/api/files/${file.id}/content?t=${encodeURIComponent(file.updatedAt)}`);
          if (res.ok) blob = await res.blob();
        }
        if (!blob || cancelled) return;

        if (isTextEditable(file.mimeType, file.name)) {
          setTextContent(await blob.text());
          setObjectUrl(null);
        } else {
          const url = URL.createObjectURL(blob);
          revokedUrl = url;
          setObjectUrl(url);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    load();
    return () => {
      cancelled = true;
      if (revokedUrl) URL.revokeObjectURL(revokedUrl);
    };
  }, [file?.id, file?.updatedAt, isOfflinePinned, isOnline]);

  useEffect(() => {
    if (!file) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (drawer !== 'none') setDrawer('none');
        else onClose();
      } else if (e.key === 'ArrowLeft' && prevFile && drawer === 'none') {
        onNavigate(prevFile);
      } else if (e.key === 'ArrowRight' && nextFile && drawer === 'none') {
        onNavigate(nextFile);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [file, drawer, prevFile, nextFile, onClose, onNavigate]);

  if (!file) return null;

  const isImg = isImageMime(file.mimeType);
  const shareUrl = file.shareToken ? `${window.location.origin}/?share=${file.shareToken}` : '';

  const handleSaveCanvasEdit = async () => {
    if (!imgRef.current) return;
    setSavingEdit(true);
    try {
      const image = imgRef.current;
      const rad = (rotation * Math.PI) / 180;
      const swap = rotation % 180 !== 0;
      const canvas = document.createElement('canvas');
      canvas.width = swap ? image.naturalHeight : image.naturalWidth;
      canvas.height = swap ? image.naturalWidth : image.naturalHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.filter = `brightness(${brightness}%) contrast(${contrast}%) saturate(${saturate}%)`;
      ctx.translate(canvas.width / 2, canvas.height / 2);
      ctx.rotate(rad);
      ctx.drawImage(image, -image.naturalWidth / 2, -image.naturalHeight / 2);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.92);
      await onSaveImageEdit(file, dataUrl);
      setDrawer('none');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDownload = () => {
    const a = document.createElement('a');
    a.href = `/api/files/${file.id}/content?download=1`;
    a.download = file.name;
    a.click();
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.16 }}
      className={`${contained ? 'absolute' : 'fixed'} inset-0 z-50 bg-black text-white flex flex-col`}
      role="dialog"
      aria-modal="true"
      aria-label={file.name}
    >
      {/* Top Bar */}
      <header className="h-14 px-3 sm:px-5 flex items-center justify-between gap-4 bg-gradient-to-b from-black/80 to-transparent z-20 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={onClose}
            aria-label="К ленте фото"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full hover:bg-white/10 transition-colors"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div className="min-w-0">
            <p className="text-sm font-medium truncate">{file.name}</p>
            <p className="text-xs text-white/70 tabular-nums truncate">
              {formatShortDate(file.takenAt)} <span aria-hidden="true">·</span> {formatBytes(file.size)}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <span
            title={file.syncState === 'synced' ? 'Скопировано на компьютер' : 'Ожидает синхронизации по Wi-Fi'}
            className="hidden sm:inline-flex items-center gap-1.5 text-xs text-white/80 mr-2"
          >
            {file.syncState === 'synced' ? (
              <>
                <CloudCheck className="w-4 h-4 text-emerald-400" />
                <span>Синхронизировано с компьютером</span>
              </>
            ) : (
              <>
                <CloudUpload className="w-4 h-4 text-amber-400" />
                <span>Ожидает подключения по Wi-Fi</span>
              </>
            )}
          </span>

          {isImg && (
            <button
              type="button"
              onClick={() => setZoom((z) => (z > 1 ? 1 : 2))}
              aria-label={zoom > 1 ? 'Сбросить масштаб' : 'Увеличить'}
              className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full hover:bg-white/10"
            >
              {zoom > 1 ? <ZoomOut className="w-5 h-5" /> : <ZoomIn className="w-5 h-5" />}
            </button>
          )}
          <button
            type="button"
            onClick={() => onToggleOffline(file)}
            aria-label={isOfflinePinned ? 'Удалить офлайн-копию' : 'Сохранить офлайн'}
            className={`min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full hover:bg-white/10 ${
              isOfflinePinned ? 'text-emerald-400' : 'text-white'
            }`}
          >
            {isOfflinePinned ? <Pin className="w-5 h-5" /> : <PinOff className="w-5 h-5" />}
          </button>
          <button
            type="button"
            onClick={() => onToggleStar(file)}
            aria-label={file.starred ? 'Убрать из избранного' : 'В избранное'}
            className={`min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full hover:bg-white/10 ${
              file.starred ? 'text-amber-400' : 'text-white'
            }`}
          >
            <Star className="w-5 h-5" fill={file.starred ? 'currentColor' : 'none'} />
          </button>
          <button
            type="button"
            onClick={() => setDrawer((d) => (d === 'info' ? 'none' : 'info'))}
            aria-label="Сведения о фото"
            className={`min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full hover:bg-white/10 ${
              drawer === 'info' ? 'bg-white/20' : ''
            }`}
          >
            <Info className="w-5 h-5" />
          </button>
        </div>
      </header>

      {/* Main Viewport */}
      <div className="relative flex-1 flex items-center justify-center overflow-hidden px-2 sm:px-14">
        {prevFile && drawer === 'none' && (
          <button
            type="button"
            onClick={() => onNavigate(prevFile)}
            aria-label="Предыдущее фото"
            className="hidden sm:flex absolute left-3 z-10 w-11 h-11 rounded-full bg-white/10 hover:bg-white/20 items-center justify-center transition-colors"
          >
            <ChevronLeft className="w-6 h-6" />
          </button>
        )}
        {nextFile && drawer === 'none' && (
          <button
            type="button"
            onClick={() => onNavigate(nextFile)}
            aria-label="Следующее фото"
            className="hidden sm:flex absolute right-3 z-10 w-11 h-11 rounded-full bg-white/10 hover:bg-white/20 items-center justify-center transition-colors"
          >
            <ChevronRight className="w-6 h-6" />
          </button>
        )}

        {loading ? (
          <div className="w-8 h-8 rounded-full border-2 border-white border-t-transparent animate-spin" />
        ) : isImg && objectUrl ? (
          <motion.img
            ref={imgRef}
            key={file.id}
            src={objectUrl}
            alt={file.name}
            referrerPolicy="no-referrer"
            initial={{ opacity: 0.4, scale: 0.96 }}
            animate={{ opacity: 1, scale: zoom }}
            transition={{ type: 'spring', stiffness: 280, damping: 28 }}
            onDoubleClick={() => setZoom((z) => (z > 1 ? 1 : 2.2))}
            style={{
              filter: `brightness(${brightness}%) contrast(${contrast}%) saturate(${saturate}%)`,
              transform: `rotate(${rotation}deg)`,
            }}
            className="max-h-full max-w-full object-contain cursor-zoom-in select-none"
          />
        ) : isVideoMime(file.mimeType) && objectUrl ? (
          <video src={objectUrl} controls className="max-h-full max-w-full rounded-xl" />
        ) : isAudioMime(file.mimeType) && objectUrl ? (
          <div className="w-full max-w-md p-6 rounded-2xl bg-slate-900 border border-slate-800 space-y-4 text-center">
            <p className="text-sm font-medium">{file.name}</p>
            <audio src={objectUrl} controls className="w-full" />
          </div>
        ) : isPdfMime(file.mimeType) && objectUrl ? (
          <iframe src={objectUrl} title={file.name} className="w-full h-full rounded-xl bg-white" />
        ) : isTextEditable(file.mimeType, file.name) ? (
          <div className="w-full max-w-3xl max-h-[75vh] rounded-2xl bg-slate-900 border border-slate-800 p-4 sm:p-6 flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <span className="font-mono text-xs text-slate-400">{file.name}</span>
              {editingText ? (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setEditingText(false)}
                    className="px-3 py-1.5 rounded-lg text-xs text-slate-300 hover:bg-slate-800 min-h-[36px]"
                  >
                    Отмена
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await onSaveText(file, textContent);
                      setEditingText(false);
                    }}
                    className="px-3.5 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-medium min-h-[36px]"
                  >
                    Сохранить
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setEditingText(true)}
                  className="px-3 py-1.5 rounded-lg bg-slate-800 text-xs font-medium min-h-[36px]"
                >
                  Изменить текст
                </button>
              )}
            </div>
            {editingText ? (
              <textarea
                value={textContent}
                onChange={(e) => setTextContent(e.target.value)}
                rows={14}
                className="w-full rounded-xl bg-slate-950 border border-slate-700 p-3 font-mono text-sm text-slate-100"
              />
            ) : (
              <pre className="overflow-y-auto font-mono text-sm text-slate-200 whitespace-pre-wrap leading-relaxed">
                {textContent}
              </pre>
            )}
          </div>
        ) : (
          <div className="text-center space-y-3">
            <div className="w-16 h-16 mx-auto rounded-2xl bg-slate-800 flex items-center justify-center font-mono text-sm font-semibold">
              {getFileExtensionLabel(file.name, file.mimeType)}
            </div>
            <p className="text-sm text-slate-300">{file.name}</p>
            <button
              type="button"
              onClick={handleDownload}
              className="px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-medium min-h-[44px]"
            >
              Скачать файл
            </button>
          </div>
        )}
      </div>

      {/* Contextual Bottom Drawer (Info / Edit / Share / Album) */}
      {drawer !== 'none' && (
        <div className="bg-slate-900 border-t border-slate-800 px-4 sm:px-6 py-4 max-h-[45vh] overflow-y-auto z-20">
          <div className="max-w-2xl mx-auto">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-sm font-semibold">
                {drawer === 'info'
                  ? 'Сведения о фото'
                  : drawer === 'edit'
                    ? 'Изменить фото'
                    : drawer === 'share'
                      ? 'Ссылка и QR-код'
                      : 'Добавить в альбом'}
              </h3>
              <button
                type="button"
                onClick={() => setDrawer('none')}
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {drawer === 'info' && (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 text-xs">
                <div>
                  <span className="block text-slate-400">Папка устройства</span>
                  <span className="font-mono text-slate-100">{file.deviceFolder}</span>
                </div>
                <div>
                  <span className="block text-slate-400">Размер файла</span>
                  <span className="font-mono tabular-nums text-slate-100">{formatBytes(file.size)}</span>
                </div>
                <div>
                  <span className="block text-slate-400">Копия на компьютере по Wi-Fi</span>
                  <span className="text-slate-100">
                    {file.syncState === 'synced' ? 'Сохранено (SHA-256)' : 'В очереди на отправку по Wi-Fi'}
                  </span>
                </div>
                <div className="col-span-2">
                  <span className="block text-slate-400">Камера и съёмка</span>
                  <span className="text-slate-100">{file.cameraMeta || 'Исходный медиафайл'}</span>
                </div>
                <div>
                  <span className="block text-slate-400">SHA-256</span>
                  <span className="font-mono text-slate-300">{file.sha256.slice(0, 14)}…</span>
                </div>
              </div>
            )}

            {drawer === 'edit' && isImg && (
              <div className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <label className="text-xs space-y-1">
                    <span className="flex justify-between text-slate-300">
                      <span>Яркость</span>
                      <span className="font-mono tabular-nums">{brightness}%</span>
                    </span>
                    <input
                      type="range"
                      min={50}
                      max={150}
                      value={brightness}
                      onChange={(e) => setBrightness(Number(e.target.value))}
                      className="w-full accent-blue-500"
                    />
                  </label>
                  <label className="text-xs space-y-1">
                    <span className="flex justify-between text-slate-300">
                      <span>Контраст</span>
                      <span className="font-mono tabular-nums">{contrast}%</span>
                    </span>
                    <input
                      type="range"
                      min={50}
                      max={150}
                      value={contrast}
                      onChange={(e) => setContrast(Number(e.target.value))}
                      className="w-full accent-blue-500"
                    />
                  </label>
                  <label className="text-xs space-y-1">
                    <span className="flex justify-between text-slate-300">
                      <span>Насыщенность</span>
                      <span className="font-mono tabular-nums">{saturate}%</span>
                    </span>
                    <input
                      type="range"
                      min={0}
                      max={180}
                      value={saturate}
                      onChange={(e) => setSaturate(Number(e.target.value))}
                      className="w-full accent-blue-500"
                    />
                  </label>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => setRotation((r) => (r + 90) % 360)}
                    className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-medium min-h-[40px]"
                  >
                    <RotateCw className="w-4 h-4" />
                    <span>Повернуть на 90°</span>
                  </button>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setBrightness(100);
                        setContrast(100);
                        setSaturate(100);
                        setRotation(0);
                      }}
                      className="px-3 py-2 rounded-xl text-xs text-slate-300 hover:bg-slate-800 min-h-[40px]"
                    >
                      Сбросить
                    </button>
                    <button
                      type="button"
                      disabled={savingEdit}
                      onClick={handleSaveCanvasEdit}
                      className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium min-h-[40px]"
                    >
                      {savingEdit ? 'Сохранение...' : 'Сохранить в хранилище'}
                    </button>
                  </div>
                </div>
              </div>
            )}

            {drawer === 'share' && (
              <div className="flex flex-col sm:flex-row items-center gap-5">
                {file.shareToken ? (
                  <>
                    <QrCodeBlock value={shareUrl} size={130} />
                    <div className="flex-1 w-full space-y-3">
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          readOnly
                          value={shareUrl}
                          className="flex-1 rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 text-xs font-mono text-slate-200"
                        />
                        <button
                          type="button"
                          onClick={async () => {
                            await navigator.clipboard.writeText(shareUrl);
                            setCopiedLink(true);
                            setTimeout(() => setCopiedLink(false), 1800);
                          }}
                          className="px-3.5 py-2 rounded-xl bg-blue-600 text-white text-xs font-medium min-h-[40px] inline-flex items-center gap-1.5"
                        >
                          {copiedLink ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                          <span>{copiedLink ? 'Скопировано' : 'Копировать'}</span>
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => onUpdateShare(file, false)}
                        className="text-xs text-rose-400 hover:underline"
                      >
                        Отключить ссылку
                      </button>
                    </div>
                  </>
                ) : (
                  <div className="flex flex-wrap items-center gap-3 w-full">
                    <input
                      type="text"
                      inputMode="numeric"
                      placeholder="PIN-код (пустое поле — без защиты)"
                      value={pinDraft}
                      onChange={(e) => setPinDraft(e.target.value)}
                      className="flex-1 min-w-[180px] rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-xs font-mono"
                    />
                    <button
                      type="button"
                      onClick={() => onUpdateShare(file, true, pinDraft.trim() || null)}
                      className="px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-medium min-h-[40px]"
                    >
                      Создать QR-ссылку
                    </button>
                  </div>
                )}
              </div>
            )}

            {drawer === 'album' && (
              <div className="flex flex-wrap gap-2">
                {albums.map((album) => {
                  const inAlbum = file.albumIds.includes(album.id);
                  return (
                    <button
                      key={album.id}
                      type="button"
                      onClick={() => onAddToAlbum(file, album.id)}
                      className={`px-3.5 py-2 rounded-xl text-xs font-medium min-h-[40px] border transition-colors ${
                        inAlbum
                          ? 'bg-blue-600 border-blue-600 text-white'
                          : 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700'
                      }`}
                    >
                      {album.name} {inAlbum ? '· Добавлено' : ''}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Bottom Google Photos Action Bar */}
      <footer className="h-16 px-4 flex items-center justify-around bg-black/90 border-t border-white/10 shrink-0 pb-safe">
        <button
          type="button"
          onClick={() => setDrawer((d) => (d === 'share' ? 'none' : 'share'))}
          className="flex flex-col items-center justify-center gap-1 min-w-[56px] min-h-[44px] text-white/85 hover:text-white"
        >
          <Share2 className="w-5 h-5" />
          <span className="text-[11px]">Поделиться</span>
        </button>

        {isImg && (
          <button
            type="button"
            onClick={() => setDrawer((d) => (d === 'edit' ? 'none' : 'edit'))}
            className="flex flex-col items-center justify-center gap-1 min-w-[56px] min-h-[44px] text-white/85 hover:text-white"
          >
            <SlidersHorizontal className="w-5 h-5" />
            <span className="text-[11px]">Изменить</span>
          </button>
        )}

        <button
          type="button"
          onClick={() => setDrawer((d) => (d === 'album' ? 'none' : 'album'))}
          className="flex flex-col items-center justify-center gap-1 min-w-[56px] min-h-[44px] text-white/85 hover:text-white"
        >
          <FolderPlus className="w-5 h-5" />
          <span className="text-[11px]">Альбом</span>
        </button>

        <button
          type="button"
          onClick={() => onToggleLock(file)}
          className="flex flex-col items-center justify-center gap-1 min-w-[56px] min-h-[44px] text-white/85 hover:text-white"
        >
          <Lock className="w-5 h-5" />
          <span className="text-[11px]">{file.locked ? 'Открыть' : 'Защитить'}</span>
        </button>

        <button
          type="button"
          onClick={handleDownload}
          className="hidden sm:flex flex-col items-center justify-center gap-1 min-w-[56px] min-h-[44px] text-white/85 hover:text-white"
        >
          <Download className="w-5 h-5" />
          <span className="text-[11px]">Скачать</span>
        </button>

        <button
          type="button"
          onClick={async () => {
            await onDelete(file, file.trashed);
            onClose();
          }}
          className="flex flex-col items-center justify-center gap-1 min-w-[56px] min-h-[44px] text-rose-400 hover:text-rose-300"
        >
          <Trash2 className="w-5 h-5" />
          <span className="text-[11px]">{file.trashed ? 'Удалить' : 'Корзина'}</span>
        </button>
      </footer>
    </motion.div>
  );
}

