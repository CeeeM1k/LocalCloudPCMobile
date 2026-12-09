import { useEffect, useState } from 'react';
import { ArrowLeft, Download, FileText, Lock } from 'lucide-react';
import type { SharedFilePublicInfo } from '../types/vault';
import { fetchSharedInfo, verifySharePin } from '../lib/api';
import {
  formatBytes,
  formatShortDate,
  getFileExtensionLabel,
  isAudioMime,
  isImageMime,
  isTextEditable,
  isVideoMime,
} from '../lib/format';

interface SharedViewProps {
  token: string;
  onExitShare: () => void;
}

export function SharedView({ token, onExitShare }: SharedViewProps) {
  const [info, setInfo] = useState<SharedFilePublicInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pin, setPin] = useState('');
  const [unlocked, setUnlocked] = useState(false);
  const [pinError, setPinError] = useState<string | null>(null);
  const [textPreview, setTextPreview] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    fetchSharedInfo(token)
      .then((data) => {
        if (!active) return;
        setInfo(data);
        setUnlocked(!data.requiresPin);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Не удалось загрузить общий файл.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [token]);

  useEffect(() => {
    if (!info || !unlocked) return;
    if (!isTextEditable(info.mimeType, info.name)) return;
    const qs = pin ? `?pin=${encodeURIComponent(pin)}` : '';
    fetch(`/api/share/${encodeURIComponent(token)}/content${qs}`)
      .then((r) => (r.ok ? r.text() : ''))
      .then((txt) => setTextPreview(txt))
      .catch(() => setTextPreview(null));
  }, [info, unlocked, token, pin]);

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    setPinError(null);
    const ok = await verifySharePin(token, pin.trim());
    if (ok) {
      setUnlocked(true);
    } else {
      setPinError('Неверный PIN-код. Проверьте его у отправителя.');
    }
  };

  const contentUrl = `/api/share/${encodeURIComponent(token)}/content${
    pin ? `?pin=${encodeURIComponent(pin)}` : ''
  }`;
  const downloadUrl = `/api/share/${encodeURIComponent(token)}/content?download=1${
    pin ? `&pin=${encodeURIComponent(pin)}` : ''
  }`;

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col">
      <header className="border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-6 py-4 flex items-center justify-between gap-8">
        <span className="text-lg font-bold tracking-tight whitespace-nowrap shrink-0 font-display">
          LocalCloud Фото
        </span>
        <button
          type="button"
          onClick={onExitShare}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white min-h-[44px] whitespace-nowrap shrink-0"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Открыть хранилище</span>
        </button>
      </header>

      <main className="flex-1 flex items-center justify-center p-4 sm:p-8">
        {loading ? (
          <div className="w-8 h-8 rounded-full border-2 border-blue-600 border-t-transparent animate-spin" />
        ) : error || !info ? (
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-8 text-center">
            <FileText className="w-10 h-10 text-slate-400 mx-auto mb-3" />
            <h1 className="text-lg font-semibold">Ссылка недоступна</h1>
            <p className="text-sm text-slate-500 dark:text-slate-400 mt-1 mb-5">
              {error || 'Эта ссылка не существует или доступ по ней отозван.'}
            </p>
            <button
              type="button"
              onClick={onExitShare}
              className="px-5 py-2.5 rounded-xl bg-blue-600 text-white text-sm font-medium min-h-[44px]"
            >
              Вернуться в хранилище
            </button>
          </div>
        ) : !unlocked ? (
          <form
            onSubmit={handleUnlock}
            className="w-full max-w-sm rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-4"
          >
            <div className="w-11 h-11 rounded-2xl bg-amber-50 dark:bg-amber-950/40 text-amber-600 dark:text-amber-400 flex items-center justify-center">
              <Lock className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-lg font-semibold truncate">{info.name}</h1>
              <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                {formatBytes(info.size)} · PIN required to view
              </p>
            </div>
            <div>
              <input
                type="password"
                inputMode="numeric"
                placeholder="Введите PIN-код"
                value={pin}
                onChange={(e) => setPin(e.target.value)}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm font-mono min-h-[44px]"
                autoFocus
              />
              {pinError && <p className="text-xs text-rose-600 mt-1.5">{pinError}</p>}
            </div>
            <button
              type="submit"
              className="w-full py-2.5 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium min-h-[44px]"
            >
              Открыть файл
            </button>
          </form>
        ) : (
          <div className="w-full max-w-2xl rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
            <div className="p-5 sm:p-6 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-4">
              <div className="min-w-0">
                <h1 className="text-lg font-semibold truncate">{info.name}</h1>
                <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                  {formatBytes(info.size)} <span aria-hidden="true">·</span> Shared{' '}
                  {formatShortDate(info.createdAt)}
                </p>
              </div>
              <a
                href={downloadUrl}
                download={info.name}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium min-h-[44px] whitespace-nowrap"
              >
                <Download className="w-4 h-4" />
                <span>Скачать</span>
              </a>
            </div>

            <div className="p-5 sm:p-6 bg-slate-50/70 dark:bg-slate-950/40">
              {isImageMime(info.mimeType) ? (
                <img
                  src={contentUrl}
                  alt={info.name}
                  referrerPolicy="no-referrer"
                  className="max-h-[60vh] mx-auto rounded-xl object-contain"
                />
              ) : isVideoMime(info.mimeType) ? (
                <video src={contentUrl} controls className="w-full max-h-[60vh] rounded-xl bg-black" />
              ) : isAudioMime(info.mimeType) ? (
                <audio src={contentUrl} controls className="w-full" />
              ) : textPreview !== null ? (
                <pre className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 font-mono text-sm whitespace-pre-wrap max-h-[55vh] overflow-y-auto">
                  {textPreview}
                </pre>
              ) : (
                <div className="py-10 text-center">
                  <div className="w-14 h-14 mx-auto rounded-2xl bg-slate-200 dark:bg-slate-800 flex items-center justify-center font-mono text-sm font-semibold mb-3">
                    {getFileExtensionLabel(info.name, info.mimeType)}
                  </div>
                  <p className="text-sm text-slate-600 dark:text-slate-400">
                    Click Download above to save {info.name} to your device.
                  </p>
                </div>
              )}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}

