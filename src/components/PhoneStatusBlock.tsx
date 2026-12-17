import { Smartphone } from 'lucide-react';
import type { DiscoveredDevice } from '../types/vault';

interface PhoneStatusBlockProps {
  devices: DiscoveredDevice[];
}

/**
 * Статус подключённых телефонов в левом нижнем углу главного экрана:
 * сколько Android-устройств видно в сети прямо сейчас. Все найденные
 * телефоны показываются как подключённые (сервер помечает online тех,
 * кто выходил на связь не позже 5 минут назад).
 */
export function PhoneStatusBlock({ devices }: PhoneStatusBlockProps) {
  const phones = devices.filter((d) => d.platform === 'android' && d.online);

  return (
    <div className="space-y-1.5 pb-2.5 border-b border-slate-200 dark:border-slate-800">
      <div className="flex items-center gap-1.5">
        <Smartphone
          className={`w-3.5 h-3.5 ${phones.length > 0 ? 'text-emerald-600' : 'text-slate-400'}`}
        />
        <span className="text-xs font-semibold">
          {phones.length > 0
            ? `Телефонов в сети: ${phones.length}`
            : 'Телефоны не подключены'}
        </span>
      </div>
      {phones.length > 0 && (
        <ul className="space-y-1">
          {phones.map((phone) => (
            <li
              key={phone.id}
              className="flex items-center gap-2 text-[11px] text-slate-600 dark:text-slate-400"
            >
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" />
              <span className="truncate">{phone.userName || phone.name}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
