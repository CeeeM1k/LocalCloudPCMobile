import { useState } from 'react';
import { Lock, ShieldAlert } from 'lucide-react';
import { loginWeb } from '../lib/api';

interface LoginScreenProps {
  hasPassword: boolean;
  host: boolean;
  onAuthenticated: () => Promise<void> | void;
}

export function LoginScreen({ hasPassword, host, onAuthenticated }: LoginScreenProps) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!hasPassword) return;
    setBusy(true);
    setError(null);
    try {
      await loginWeb(password);
      setPassword('');
      await onAuthenticated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось войти.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-7 space-y-5">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-xl bg-blue-600 text-white flex items-center justify-center font-bold font-display text-lg">
            L
          </div>
          <div>
            <h1 className="text-lg font-bold font-display leading-none">LocalCloud</h1>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
              Локальное облако для ПК
            </p>
          </div>
        </div>

        {hasPassword ? (
          <>
            <div className="flex items-center gap-2 text-sm font-medium">
              <Lock className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              <span>Вход в галерею</span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              Этот компьютер защищён паролем. Введите его, чтобы просматривать файлы с этого
              устройства.
            </p>
            <form onSubmit={handleSubmit} className="space-y-3">
              <input
                type="password"
                autoFocus
                autoComplete="current-password"
                placeholder="Пароль"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm min-h-[44px]"
              />
              {error && <p className="text-xs text-rose-600">{error}</p>}
              <button
                type="submit"
                disabled={busy || password.length === 0}
                className="w-full py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium min-h-[44px] disabled:opacity-60"
              >
                {busy ? 'Проверяем…' : 'Войти'}
              </button>
            </form>
          </>
        ) : (
          <>
            <div className="flex items-center gap-2 text-sm font-medium">
              <ShieldAlert className="w-4 h-4 text-amber-500" />
              <span>Веб-доступ с других устройств закрыт</span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              На компьютере, где работает LocalCloud, задайте пароль веб-доступа в разделе
              «Синхронизация». После этого галерею можно будет открывать с телефона или планшета
              в этой же сети.
            </p>
            {host && (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Вы открыли интерфейс на самом ПК — просто обновите страницу.
              </p>
            )}
          </>
        )}
      </div>
    </div>
  );
}
