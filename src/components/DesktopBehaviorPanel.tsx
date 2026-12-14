import { useEffect, useState } from 'react';
import { AppWindow, Power } from 'lucide-react';

export function DesktopBehaviorPanel() {
  const [preferences, setPreferences] = useState<LocalCloudDesktopPreferences | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    window.localCloudDesktop?.getPreferences().then(setPreferences).catch(() => undefined);
  }, []);

  if (!preferences) return null;

  const update = async (patch: Partial<LocalCloudDesktopPreferences>) => {
    setSaving(true);
    try {
      setPreferences(await window.localCloudDesktop!.setPreferences(patch));
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-4">
      <div className="flex items-center gap-2">
        <AppWindow className="w-5 h-5 text-blue-600 dark:text-blue-400" />
        <h3 className="text-base font-semibold font-display">Поведение приложения</h3>
      </div>
      <label className="flex items-center justify-between gap-4 cursor-pointer min-h-[44px]">
        <span className="text-sm">Сворачивать приложение в системный трей</span>
        <input
          type="checkbox"
          checked={preferences.minimizeToTray}
          disabled={saving}
          onChange={(event) => update({ minimizeToTray: event.target.checked })}
          className="w-5 h-5 accent-blue-600"
        />
      </label>
      <label className="flex items-center justify-between gap-4 cursor-pointer min-h-[44px]">
        <span className="flex items-center gap-2 text-sm">
          <Power className="w-4 h-4 text-slate-500" />
          Запускать Windows вместе с приложением в фоне
        </span>
        <input
          type="checkbox"
          checked={preferences.launchAtStartup}
          disabled={saving}
          onChange={(event) => update({ launchAtStartup: event.target.checked })}
          className="w-5 h-5 accent-blue-600"
        />
      </label>
      <p className="text-xs text-slate-500 dark:text-slate-400">
        При фоновом запуске окно скрыто, сервер синхронизации продолжает работать. Откройте
        LocalCloud из значка в трее.
      </p>
    </section>
  );
}
