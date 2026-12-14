import { useEffect, useState } from 'react';
import { FolderOpen, UserRound, UserRoundPlus } from 'lucide-react';
import type { UserProfile } from '../types/vault';

interface AccountSettingsPanelProps {
  users: UserProfile[];
  activeUserId: string;
  onSave: (id: string, patch: { name: string; syncFolderPath: string }) => Promise<void>;
  onAddAccount: () => void;
}

export function AccountSettingsPanel({
  users,
  activeUserId,
  onSave,
  onAddAccount,
}: AccountSettingsPanelProps) {
  const [selectedId, setSelectedId] = useState(activeUserId);
  const selected = users.find((user) => user.id === selectedId) || users[0];
  const [name, setName] = useState(selected?.name || '');
  const [folder, setFolder] = useState(selected?.syncFolderPath || '');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setSelectedId(activeUserId);
  }, [activeUserId]);

  useEffect(() => {
    setName(selected?.name || '');
    setFolder(selected?.syncFolderPath || '');
    setMessage(null);
    setError(null);
  }, [selected?.id, selected?.name, selected?.syncFolderPath]);

  const pickFolder = async () => {
    if (!window.localCloudDesktop) {
      setError('Выбор папки доступен в настольном приложении LocalCloud.');
      return;
    }
    const path = await window.localCloudDesktop.pickDirectory();
    if (path) setFolder(path);
  };

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!selected) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      await onSave(selected.id, { name: name.trim(), syncFolderPath: folder.trim() });
      setMessage('Профиль сохранён.');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Не удалось сохранить профиль.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-4">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-2">
          <UserRound className="w-5 h-5 text-blue-600 dark:text-blue-400" />
          <h3 className="text-base font-semibold font-display">Аккаунты</h3>
        </div>
        <button
          type="button"
          onClick={onAddAccount}
          className="inline-flex items-center gap-2 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium min-h-[40px]"
        >
          <UserRoundPlus className="w-4 h-4" />
          Добавить аккаунт
        </button>
      </div>
      <p className="text-xs text-slate-500 dark:text-slate-400">
        У каждого аккаунта отдельная галерея и папка синхронизации. Выберите аккаунт, чтобы
        изменить именно его имя и расположение папки.
      </p>
      {users.length > 0 && (
        <form onSubmit={save} className="space-y-3">
          <select
            value={selected?.id || ''}
            onChange={(event) => setSelectedId(event.target.value)}
            className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm min-h-[44px]"
          >
            {users.map((user) => (
              <option key={user.id} value={user.id}>
                {user.name}{user.id === activeUserId ? ' · активный' : ''}
              </option>
            ))}
          </select>
          <input
            value={name}
            onChange={(event) => setName(event.target.value)}
            required
            maxLength={80}
            placeholder="Имя аккаунта"
            className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm min-h-[44px]"
          />
          <div className="flex gap-2">
            <input
              value={folder}
              onChange={(event) => setFolder(event.target.value)}
              required
              placeholder="Папка синхронизации"
              className="min-w-0 flex-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-xs font-mono min-h-[44px]"
            />
            <button
              type="button"
              onClick={pickFolder}
              title="Выбрать папку"
              className="shrink-0 rounded-xl border border-slate-200 dark:border-slate-700 px-3 min-h-[44px]"
            >
              <FolderOpen className="w-4 h-4" />
            </button>
          </div>
          {error && <p className="text-xs text-rose-600">{error}</p>}
          {message && <p className="text-xs text-emerald-600">{message}</p>}
          <button
            type="submit"
            disabled={busy || !selected}
            className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium min-h-[40px] disabled:opacity-60"
          >
            {busy ? 'Сохраняем…' : 'Сохранить аккаунт'}
          </button>
        </form>
      )}
    </section>
  );
}
