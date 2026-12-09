export function formatBytes(bytes: number): string {
  if (bytes <= 0) return '0 Б';
  const units = ['Б', 'КБ', 'МБ', 'ГБ', 'ТБ'];
  const idx = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / 1024 ** idx;
  return `${value >= 100 || idx === 0 ? Math.round(value) : value.toFixed(1)} ${units[idx]}`;
}

export function formatShortDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'Неизвестно';
  const now = new Date();
  const diffMs = now.getTime() - date.getTime();
  const diffHours = Math.floor(diffMs / 3600000);
  if (diffHours < 1) {
    const diffMins = Math.floor(diffMs / 60000);
    if (diffMins < 1) return 'Только что';
    return `${diffMins} мин назад`;
  }
  if (diffHours < 24 && date.getDate() === now.getDate()) {
    return date.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  }
  return date.toLocaleDateString('ru-RU', { month: 'short', day: 'numeric' });
}

export function formatDateGroupHeader(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'Без даты';
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfItem = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const dayDiff = Math.round((startOfToday - startOfItem) / 86400000);

  if (dayDiff === 0) return 'Сегодня';
  if (dayDiff === 1) return 'Вчера';
  if (dayDiff < 7) {
    return date.toLocaleDateString('ru-RU', { weekday: 'short', day: 'numeric', month: 'long' });
  }
  return date.toLocaleDateString('ru-RU', {
    day: 'numeric',
    month: 'long',
    year: date.getFullYear() === now.getFullYear() ? undefined : 'numeric',
  });
}

export function pluralizeItems(count: number): string {
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 === 1 && mod100 !== 11) return `${count} файл`;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 10 || mod100 >= 20)) return `${count} файла`;
  return `${count} файлов`;
}

export function isImageMime(mime: string): boolean {
  return mime.startsWith('image/');
}

export function isVideoMime(mime: string): boolean {
  return mime.startsWith('video/');
}

export function isAudioMime(mime: string): boolean {
  return mime.startsWith('audio/');
}

export function isPdfMime(mime: string): boolean {
  return mime === 'application/pdf';
}

export function isTextEditable(mime: string, name: string): boolean {
  if (mime.startsWith('text/') || mime === 'application/json') return true;
  return /\.(md|txt|json|csv|log|ts|tsx|js|jsx|css|html|yml|yaml|xml)$/i.test(name);
}

export function getFileExtensionLabel(name: string, mime: string): string {
  const parts = name.split('.');
  if (parts.length > 1) {
    return parts[parts.length - 1].toUpperCase().slice(0, 5);
  }
  if (mime === 'application/pdf') return 'PDF';
  if (mime.startsWith('image/')) return 'IMG';
  if (mime.startsWith('text/')) return 'TXT';
  return 'ФАЙЛ';
}
