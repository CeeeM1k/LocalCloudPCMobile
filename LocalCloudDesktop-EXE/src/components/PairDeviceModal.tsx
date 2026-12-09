import { useState } from 'react';
import { Check, Copy, Smartphone, Wifi, X } from 'lucide-react';
import type { VaultNetworkInfo } from '../types/vault';
import { QrCodeBlock } from './QrCodeBlock';

interface PairDeviceModalProps {
  open: boolean;
  network: VaultNetworkInfo | null;
  pairingCode: string;
  contained?: boolean;
  onClose: () => void;
}

export function PairDeviceModal({ open, network, pairingCode, contained = false, onClose }: PairDeviceModalProps) {
  const [selectedUrlIndex, setSelectedUrlIndex] = useState(0);
  const [copied, setCopied] = useState(false);

  if (!open) return null;

  const candidates = Array.from(
    new Set(
      [
        ...(network?.lanUrls || []),
        ...(network?.appUrl ? [network.appUrl] : []),
        window.location.origin,
      ].filter(Boolean),
    ),
  );

  const activeUrl = candidates[selectedUrlIndex] || window.location.origin;
  const activePairPayload = JSON.stringify({ url: activeUrl, pairingCode });

  const handleCopy = async () => {
    await navigator.clipboard.writeText(activeUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div
      className={`${contained ? 'absolute' : 'fixed'} inset-0 z-50 flex items-end ${contained ? '' : 'lg:items-center'} justify-center bg-slate-950/60 backdrop-blur-sm p-0 ${contained ? '' : 'lg:p-6'}`}
      role="dialog"
      aria-modal="true"
      aria-label="Подключить телефон"
      onClick={onClose}
    >
      <div
        className={`w-full ${contained ? '' : 'lg:max-w-md lg:rounded-2xl'} rounded-t-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className={`${contained ? '' : 'lg:hidden'} w-10 h-1.5 bg-slate-300 dark:bg-slate-700 rounded-full mx-auto mt-3 mb-1`} />

        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <Smartphone className="w-5 h-5 text-blue-600 dark:text-blue-400" />
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Открыть на телефоне
            </h2>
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

        <div className="p-5 space-y-5 pb-safe">
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Отсканируйте этот QR-код камерой телефона, чтобы просматривать и загружать фото и сохранять файлы для офлайн-доступа.
          </p>

          <div className="flex justify-center py-2">
            <QrCodeBlock value={activePairPayload} size={190} label="LocalCloud: подключение телефона" />
          </div>

          {candidates.length > 1 && (
            <div>
              <label className="flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                <Wifi className="w-3.5 h-3.5" />
                <span>Адрес подключения</span>
              </label>
              <div className="flex flex-wrap gap-1.5">
                {candidates.map((url, index) => (
                  <button
                    key={url}
                    type="button"
                    onClick={() => setSelectedUrlIndex(index)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-mono transition-colors min-h-[36px] ${
                      index === selectedUrlIndex
                        ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {url.replace(/^https?:\/\//, '').slice(0, 32)}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="flex items-center gap-2">
            <input
              type="text"
              readOnly
              value={activeUrl}
              className="flex-1 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 px-3 py-2.5 text-xs font-mono text-slate-700 dark:text-slate-300"
            />
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium min-h-[44px] whitespace-nowrap"
            >
              {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
              <span>{copied ? 'Скопировано' : 'Копировать'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

