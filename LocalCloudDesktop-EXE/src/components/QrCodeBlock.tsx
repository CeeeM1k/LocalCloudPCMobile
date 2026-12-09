import { useEffect, useState } from 'react';
import QRCode from 'qrcode';

interface QrCodeBlockProps {
  value: string;
  size?: number;
  label?: string;
}

export function QrCodeBlock({ value, size = 180, label }: QrCodeBlockProps) {
  const [dataUrl, setDataUrl] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    QRCode.toDataURL(value, {
      width: size * 2,
      margin: 2,
      color: {
        dark: '#0f172a',
        light: '#ffffff',
      },
      errorCorrectionLevel: 'M',
    })
      .then((url) => {
        if (active) setDataUrl(url);
      })
      .catch(() => {
        if (active) setDataUrl(null);
      });

    return () => {
      active = false;
    };
  }, [value, size]);

  return (
    <div className="inline-flex flex-col items-center gap-2 rounded-2xl bg-white p-3 border border-slate-200">
      {dataUrl ? (
        <img
          src={dataUrl}
          alt={label || 'QR-код'}
          width={size}
          height={size}
          referrerPolicy="no-referrer"
          className="rounded-lg block"
        />
      ) : (
        <div
          style={{ width: size, height: size }}
          className="rounded-lg bg-slate-100 animate-pulse"
          aria-label="Создание QR-кода"
        />
      )}
      {label && (
        <span className="text-xs text-slate-600 font-medium text-center max-w-[180px] truncate">
          {label}
        </span>
      )}
    </div>
  );
}

