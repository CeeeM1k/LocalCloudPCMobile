import { useEffect, useState } from 'react';
import { Check, Copy, Laptop, Radar, RefreshCw, Smartphone, Wifi, X } from 'lucide-react';
import type { DiscoveredDevice, UserProfile, VaultNetworkInfo } from '../types/vault';
import { formatShortDate } from '../lib/format';
import { QrCodeBlock } from './QrCodeBlock';

// Loopback и приватные подсети RFC1918: 127/8, 10/8, 172.16/12, 192.168/16.
export function isPrivateLanHost(hostname: string): boolean {
  if (!hostname) return false;
  if (hostname === 'localhost' || hostname === '::1' || hostname.startsWith('127.')) return true;
  if (hostname.startsWith('10.') || hostname.startsWith('192.168.')) return true;
  const m = /^172\.(\d+)\./.exec(hostname);
  if (m) {
    const second = Number(m[1]);
    return second >= 16 && second <= 31;
  }
  return false;
}

interface PairDeviceModalProps {
  open: boolean;
  network: VaultNetworkInfo | null;
  currentUser: UserProfile;
  pairingCode: string;
  discoveredDevices: DiscoveredDevice[];
  onScanNetwork: () => Promise<void>;
  onClose: () => void;
}

export function PairDeviceModal({
  open,
  network,
  currentUser,
  pairingCode,
  discoveredDevices,
  onScanNetwork,
  onClose,
}: PairDeviceModalProps) {
  const [selectedUrlIndex, setSelectedUrlIndex] = useState(0);
  const [copied, setCopied] = useState(false);
  const [scanning, setScanning] = useState(false);

  useEffect(() => {
    if (!open) return;
    setScanning(true);
    onScanNetwork().finally(() => setScanning(false));
  }, [open]);

  if (!open) return null;

  const candidates = Array.from(
    new Set(
      [
        ...(network?.lanUrls || []),
        window.location.origin,
        ...(network?.appUrl ? [network.appUrl] : []),
      ]
        .filter(Boolean)
        .map((candidate) => {
          try {
            const parsed = new URL(candidate);
            const ip = parsed.hostname;
            if (isPrivateLanHost(ip)) return parsed.origin;
            return '';
          } catch {
            return '';
          }
        })
        .filter(Boolean),
    ),
  );

  const currentOrigin = new URL(window.location.origin);
  const fallbackBase = isPrivateLanHost(currentOrigin.hostname)
    ? currentOrigin.origin
    : `http://127.0.0.1:${currentOrigin.port || '3000'}`;
  const baseUrl = candidates[selectedUrlIndex] || fallbackBase;
  const qrPairUrl = `${baseUrl}/?pair=1&userId=${encodeURIComponent(currentUser.id)}&code=${encodeURIComponent(pairingCode)}`;

  const handleCopy = async () => {
    await navigator.clipboard.writeText(qrPairUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleRefreshScan = async () => {
    setScanning(true);
    try {
      await onScanNetwork();
    } finally {
      setScanning(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end lg:items-center justify-center bg-slate-950/60 backdrop-blur-sm p-0 lg:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="Подключение устройства"
      onClick={onClose}
    >
      <div
        className="w-full lg:max-w-xl lg:rounded-2xl rounded-t-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden max-h-[90vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 shrink-0">
          <div className="flex items-center gap-2.5">
            <Smartphone className="w-5 h-5 text-blue-600 dark:text-blue-400" />
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Подключение по QR и поиск в сети
              </h2>
              <p className="text-xs text-slate-500">
                Профиль: <span className="font-medium text-slate-800 dark:text-slate-200">{currentUser.name}</span>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-5 overflow-y-auto pb-safe">
          {/* QR и адрес подключения */}
          <div className="flex flex-col sm:flex-row items-center gap-5 rounded-2xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200/80 dark:border-slate-800 p-4">
            <QrCodeBlock value={qrPairUrl} size={172} label={`Профиль: ${currentUser.name}`} />

            <div className="flex-1 w-full space-y-3">
              <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
                Наведите камеру телефона на QR-код. Все фото с телефона автоматически попадут в папку пользователя{' '}
                <strong className="font-semibold">{currentUser.name}</strong>.
              </p>

              <div className="text-xs text-slate-500 dark:text-slate-400">
                Папка на ПК:{' '}
                <span className="font-mono text-slate-800 dark:text-slate-200 break-all">
                  {currentUser.syncFolderPath}
                </span>
              </div>

              <div className="text-xs text-slate-500 dark:text-slate-400">
                Код подтверждения:{' '}
                <span className="font-mono font-semibold text-slate-900 dark:text-white">{pairingCode}</span>
              </div>

              {candidates.length > 1 && (
                <div className="space-y-1">
                  <span className="flex items-center gap-1.5 text-xs text-slate-500">
                    <Wifi className="w-3.5 h-3.5" />
                    <span>Адрес сети</span>
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {candidates.map((url, index) => (
                      <button
                        key={url}
                        type="button"
                        onClick={() => setSelectedUrlIndex(index)}
                        className={`px-2.5 py-1 rounded-lg text-xs font-mono transition-colors min-h-[32px] ${
                          index === selectedUrlIndex
                            ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900'
                            : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        {url.replace(/^https?:\/\//, '').slice(0, 30)}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="flex items-center gap-2 pt-1">
                <input
                  type="text"
                  readOnly
                  value={qrPairUrl}
                  className="flex-1 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-mono text-slate-700 dark:text-slate-300"
                />
                <button
                  type="button"
                  onClick={handleCopy}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium min-h-[40px] whitespace-nowrap"
                >
                  {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                  <span>{copied ? 'Готово' : 'Копировать'}</span>
                </button>
              </div>
            </div>
          </div>

          {/* Активный поиск устройств в сети */}
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Radar className={`w-4 h-4 text-blue-600 dark:text-blue-400 ${scanning ? 'animate-spin' : ''}`} />
                <h3 className="text-sm font-semibold">Устройства в локальной сети</h3>
              </div>
              <button
                type="button"
                disabled={scanning}
                onClick={handleRefreshScan}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium min-h-[36px]"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${scanning ? 'animate-spin' : ''}`} />
                <span>{scanning ? 'Поиск...' : 'Найти устройства'}</span>
              </button>
            </div>

            <div className="divide-y divide-slate-100 dark:divide-slate-800 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden">
              {discoveredDevices.length === 0 ? (
                <p className="p-4 text-xs text-slate-500 text-center">
                  Устройства в подсети пока не обнаружены. Отсканируйте QR-код с телефона.
                </p>
              ) : (
                discoveredDevices.map((dev) => (
                  <div
                    key={dev.id}
                    className="px-4 py-3 flex items-center justify-between gap-3 bg-white dark:bg-slate-900 text-xs"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      {dev.platform === 'android' ? (
                        <Smartphone className="w-4 h-4 text-blue-600 shrink-0" />
                      ) : (
                        <Laptop className="w-4 h-4 text-emerald-600 shrink-0" />
                      )}
                      <div className="min-w-0">
                        <p className="font-medium text-slate-900 dark:text-slate-100 truncate">
                          {dev.name}
                        </p>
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
                ))
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
