import { useEffect, useState } from 'react';
import { CheckCircle2, FolderSync, RefreshCw, Smartphone, Wifi, WifiOff } from 'lucide-react';
import type { PairedDevice, SyncLogEntry, VaultNetworkInfo, VaultStorageStats, WifiSyncSettings } from '../types/vault';
import { formatBytes, formatShortDate } from '../lib/format';
import { QrCodeBlock } from './QrCodeBlock';

interface SyncSettingsPanelProps {
  settings: WifiSyncSettings; stats: VaultStorageStats | null; network: VaultNetworkInfo | null;
  syncLogs: SyncLogEntry[]; pairedDevices: PairedDevice[]; contained?: boolean;
  onUpdateSettings: (patch: Partial<WifiSyncSettings>) => Promise<void>;
  onUpdatePairedDevice: (id: string, patch: { name?: string; folderPath?: string }) => Promise<void>;
  onRemovePairedDevice: (id: string) => Promise<void>; onSyncNow: () => Promise<void>;
}

export function SyncSettingsPanel({ settings, stats, network, syncLogs, pairedDevices, contained = false, onUpdateSettings, onUpdatePairedDevice, onRemovePairedDevice, onSyncNow }: SyncSettingsPanelProps) {
  const [selectedAddress, setSelectedAddress] = useState('');
  const [syncing, setSyncing] = useState(false);
  const [busyDevice, setBusyDevice] = useState<string | null>(null);
  const lanAddresses = network?.lanUrls?.length ? network.lanUrls : [window.location.origin];
  useEffect(() => setSelectedAddress(lanAddresses[0]), [network?.lanUrls?.join('|')]);

  const chooseFolder = async (currentPath: string) => window.localcloud?.chooseFolder ? window.localcloud.chooseFolder(currentPath) : null;
  const selectRoot = async () => { const path = await chooseFolder(settings.syncRootPath); if (path) await onUpdateSettings({ syncRootPath: path }); };
  const selectDeviceFolder = async (device: PairedDevice) => {
    setBusyDevice(device.id); try { const path = await chooseFolder(device.folderPath); if (path) await onUpdatePairedDevice(device.id, { folderPath: path }); } finally { setBusyDevice(null); }
  };
  const removeDevice = async (device: PairedDevice) => { setBusyDevice(device.id); try { await onRemovePairedDevice(device.id); } finally { setBusyDevice(null); } };
  const sync = async () => { setSyncing(true); try { await onSyncNow(); } finally { setSyncing(false); } };

  return <div className={`max-w-5xl space-y-5 ${contained ? '' : ''}`}>
    <section className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border bg-white p-5 dark:bg-slate-900">
      <div><h2 className="flex items-center gap-2 text-lg font-semibold"><Wifi className="h-5 w-5 text-blue-600"/>Синхронизация с телефонами</h2><p className="text-sm text-slate-500">Сохранено: {stats?.syncedCount ?? 0} · ожидает: {stats?.pendingCount ?? 0} · {settings.lastSyncAt ? `последняя передача ${formatShortDate(settings.lastSyncAt)}` : 'передач ещё не было'}</p></div>
      <div className="flex gap-2"><button type="button" onClick={() => onUpdateSettings({ enabled: !settings.enabled })} className="rounded-xl border px-3 py-2 text-sm">{settings.enabled ? 'Синхронизация включена' : 'Синхронизация выключена'}</button><button type="button" disabled={syncing} onClick={sync} className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2 text-sm text-white"><RefreshCw className={`h-4 w-4 ${syncing ? 'animate-spin' : ''}`}/>Синхронизировать</button></div>
    </section>
    <section className="space-y-4 rounded-2xl border bg-white p-5 dark:bg-slate-900">
      <div><h3 className="font-semibold">Связать новый телефон</h3><p className="text-sm text-slate-500">На телефоне откройте экран подключения и отсканируйте QR-код камерой приложения.</p></div>
      <div className="flex flex-wrap items-center gap-5"><div className="rounded-xl bg-slate-50 p-4 text-center dark:bg-slate-950"><div className="font-mono text-3xl font-bold tracking-[.25em]">{settings.pairingCode}</div><div className="mt-1 text-xs text-slate-500">Одноразовый код — также можно ввести вручную</div></div>{lanAddresses.length > 1 && <label className="text-sm">Адрес компьютера<select value={selectedAddress} onChange={e => setSelectedAddress(e.target.value)} className="mt-1 block rounded-xl border bg-transparent p-2">{lanAddresses.map(address => <option key={address}>{address}</option>)}</select></label>}<QrCodeBlock value={JSON.stringify({ url: selectedAddress || lanAddresses[0], pairingCode: settings.pairingCode })} size={128} label="QR-код подключения"/></div>
    </section>
    <section className="space-y-3 rounded-2xl border bg-white p-5 dark:bg-slate-900">
      <h3 className="flex items-center gap-2 font-semibold"><FolderSync className="h-5 w-5 text-blue-600"/>Папки синхронизации</h3><p className="text-sm text-slate-500">Для каждого телефона можно выбрать отдельную папку на этом компьютере.</p>
      <div className="flex flex-wrap gap-2"><input readOnly value={settings.syncRootPath} className="min-w-64 flex-1 rounded-xl border bg-slate-50 px-3 py-2 text-sm dark:bg-slate-950"/><button onClick={selectRoot} className="rounded-xl border px-4 py-2 text-sm">Выбрать папку по умолчанию</button></div>
      <label className="flex justify-between border-t py-3 text-sm"><span>Синхронизировать только по Wi-Fi</span><input type="checkbox" checked={settings.wifiOnly} onChange={e => onUpdateSettings({ wifiOnly: e.target.checked })}/></label>
      <label className="flex justify-between text-sm"><span>Синхронизировать только при зарядке</span><input type="checkbox" checked={settings.chargingOnly} onChange={e => onUpdateSettings({ chargingOnly: e.target.checked })}/></label>
    </section>
    <section className="space-y-3 rounded-2xl border bg-white p-5 dark:bg-slate-900"><h3 className="flex items-center gap-2 font-semibold"><Smartphone className="h-5 w-5 text-blue-600"/>Связанные устройства ({pairedDevices.length})</h3>
      {pairedDevices.length === 0 ? <p className="rounded-xl border border-dashed p-6 text-center text-sm text-slate-500">Телефоны пока не подключены. Отсканируйте QR-код выше.</p> : pairedDevices.map(device => { const online = device.lastSeenAt && Date.now() - Date.parse(device.lastSeenAt) < 60000; return <div key={device.id} className="flex flex-wrap items-center gap-3 border-t py-4"><div className={`rounded-full p-2 ${online ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 text-slate-500'}`}>{online ? <Wifi className="h-5 w-5"/> : <WifiOff className="h-5 w-5"/>}</div><div className="min-w-48 flex-1"><p className="font-medium">{device.name}</p><p className={`text-xs ${online ? 'text-emerald-700' : 'text-slate-500'}`}>{online ? 'Подключено сейчас' : `Не в сети · последнее соединение ${device.lastSeenAt ? formatShortDate(device.lastSeenAt) : 'ещё не было'}`}</p><p className="break-all text-xs text-slate-500">{device.folderPath}</p></div><button disabled={busyDevice === device.id} onClick={() => selectDeviceFolder(device)} className="rounded-xl border px-3 py-2 text-sm">Папка устройства</button><button disabled={busyDevice === device.id} onClick={() => removeDevice(device)} className="rounded-xl border border-rose-200 px-3 py-2 text-sm text-rose-600">Удалить связь</button></div>; })}
    </section>
    <section className="space-y-3 rounded-2xl border bg-white p-5 dark:bg-slate-900"><h3 className="font-semibold">История передачи</h3>{syncLogs.length === 0 ? <p className="py-4 text-center text-sm text-slate-500">Передач пока не было.</p> : syncLogs.slice(0,12).map(entry => <div key={entry.id} className="flex items-center justify-between gap-3 border-t py-2 text-sm"><div><p className="font-medium">{entry.fileName}</p><p className="text-xs text-slate-500">{entry.direction === 'mobile_to_pc' ? 'Телефон → компьютер' : 'Компьютер → телефон'} · {formatShortDate(entry.timestamp)}</p></div><span className="text-xs text-slate-500">{formatBytes(entry.bytes)}</span></div>)}</section>
  </div>;
}
