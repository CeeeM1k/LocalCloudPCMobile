import { useEffect, useState } from 'react';
import { ShieldCheck, ShieldOff } from 'lucide-react';
import {
  clearWebPassword,
  fetchWebSession,
  setWebPassword,
  type WebSessionInfo,
} from '../lib/api';

export function WebAccessPanel() {
  const [session, setSession] = useState<WebSessionInfo | null>(null);
  const [currentPassword, setCurrentPassword] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const refreshSession = async () => {
    try {
      setSession(await fetchWebSession());
    } catch {
      // Сервер недоступен — панель просто не показываем.
    }
  };

  useEffect(() => {
    refreshSession();
  }, []);

  if (!session?.host) return null;

  const hasPassword = session.hasPassword;

  const resetFields = () => {
    setCurrentPassword('');
    setPassword('');
    setConfirm('');
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    if (password.length < 6) {
      setError('Пароль должен содержать минимум 6 символов.');
      return;
    }
    if (password !== confirm) {
      setError('Пароли не совпадают.');
      return;
    }
    setBusy(true);
    try {
      await setWebPassword(password, hasPassword ? currentPassword : undefined);
      resetFields();
      setNotice(hasPassword ? 'Пароль изменён.' : 'Пароль включён.');
      await refreshSession();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось сохранить пароль.');
    } finally {
      setBusy(false);
    }
  };

  const handleClear = async () => {
    setError(null);
    setNotice(null);
    if (!currentPassword) {
      setError('Введите текущий пароль, чтобы отключить защиту.');
      return;
    }
    setBusy(true);
    try {
      await clearWebPassword(currentPassword);
      resetFields();
      setNotice('Пароль отключён. Галерея снова доступна всем устройствам в этой сети.');
      await refreshSession();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось отключить пароль.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-4">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-2">
          {hasPassword ? (
            <ShieldCheck className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
          ) : (
            <ShieldOff className="w-5 h-5 text-amber-500" />
          )}
          <h3 className="text-base font-semibold font-display">Доступ к веб-интерфейсу</h3>
        </div>
        <span
          className={`px-2.5 py-1 rounded-full text-[11px] font-medium border ${
            hasPassword
              ? 'border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
              : 'border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300'
          }`}
        >
          {hasPassword ? 'Защищено паролем' : 'Пароль не задан'}
        </span>
      </div>

      <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
        Телефоны синхронизируются по-прежнему без пароля. Пароль нужен только для просмотра
        галереи из браузера на другом устройстве в этой сети. Само приложение на этом ПК
        открывается без ввода пароля.
      </p>

      <form onSubmit={handleSave} className="space-y-3">
        {hasPassword && (
          <input
            type="password"
            autoComplete="current-password"
            placeholder="Текущий пароль"
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
            className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-xs min-h-[44px]"
          />
        )}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <input
            type="password"
            autoComplete="new-password"
            placeholder={hasPassword ? 'Новый пароль' : 'Пароль (минимум 6 символов)'}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-xs min-h-[44px]"
          />
          <input
            type="password"
            autoComplete="new-password"
            placeholder="Повторите пароль"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-xs min-h-[44px]"
          />
        </div>

        {error && <p className="text-xs text-rose-600">{error}</p>}
        {notice && <p className="text-xs text-emerald-600 dark:text-emerald-400">{notice}</p>}

        <div className="flex items-center gap-2.5 flex-wrap">
          <button
            type="submit"
            disabled={busy}
            className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium min-h-[44px] disabled:opacity-60"
          >
            {busy ? 'Сохраняем…' : hasPassword ? 'Сменить пароль' : 'Включить пароль'}
          </button>
          {hasPassword && (
            <button
              type="button"
              disabled={busy}
              onClick={handleClear}
              className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 text-xs font-medium min-h-[44px] disabled:opacity-60"
            >
              Отключить пароль
            </button>
          )}
        </div>
      </form>
    </section>
  );
}
