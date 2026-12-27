import { useEffect, useState, type FormEvent } from 'react';
import { Lock, Unlock, X } from 'lucide-react';
import { adminFetch, clearAdminToken, setAdminToken } from '../../lib/adminAuthClient.ts';

interface AdminUnlockModalProps {
  open: boolean;
  authenticated: boolean;
  onClose: () => void;
  onAuthenticated: () => void;
}

export function AdminUnlockModal({
  open,
  authenticated,
  onClose,
  onAuthenticated,
}: AdminUnlockModalProps) {
  const [needsSetup, setNeedsSetup] = useState(false);
  const [envManaged, setEnvManaged] = useState(false);
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setPassword('');
    setConfirmPassword('');
    void fetch('/api/auth/status')
      .then((r) => r.json())
      .then((data: { needsSetup?: boolean; envManaged?: boolean }) => {
        setNeedsSetup(Boolean(data.needsSetup));
        setEnvManaged(Boolean(data.envManaged));
      })
      .catch(() => {
        // Keep current status on transient error
      });
  }, [open]);

  if (!open) return null;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    if (needsSetup) {
      if (password.trim().length < 8) {
        setError('Please choose a password with at least 8 characters.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Passwords do not match.');
        return;
      }
    }

    setSubmitting(true);
    try {
      const endpoint = needsSetup ? '/api/auth/setup' : '/api/auth/login';
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      });
      const data = (await res.json()) as { token?: string; error?: string };
      if (!res.ok || !data.token) {
        setError(data.error ?? 'Unable to verify credentials.');
        return;
      }
      setAdminToken(data.token);
      setPassword('');
      setConfirmPassword('');
      onAuthenticated();
      onClose();
    } catch {
      setError('Connection failed. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleLock = async () => {
    try {
      await adminFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // Clear local session regardless
    }
    clearAdminToken();
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs">
      <div className="w-full max-w-sm rounded-lg border border-white/10 bg-[#11151d] p-5 text-slate-100 shadow-2xl">
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2 text-sm font-semibold">
            {authenticated ? (
              <Unlock className="h-4 w-4 text-emerald-400" />
            ) : (
              <Lock className="h-4 w-4 text-amber-400" />
            )}
            <span>
              {authenticated
                ? 'Controls Unlocked'
                : needsSetup
                  ? 'Set Admin Password'
                  : 'Unlock Controls'}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-slate-400 hover:bg-white/5 hover:text-white"
            aria-label="Close"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {authenticated ? (
          <div className="space-y-4">
            <p className="text-xs text-slate-300">
              Your session is unlocked in memory for settings, scanner, and paper trading actions.
            </p>
            <button
              type="button"
              onClick={() => void handleLock()}
              className="w-full rounded border border-white/15 bg-white/5 px-3 py-2 text-xs font-medium text-slate-100 hover:bg-white/10"
            >
              Lock Controls
            </button>
          </div>
        ) : (
          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3">
            <p className="text-xs text-slate-400">
              {needsSetup
                ? 'Create a password once to protect settings, scanner controls, and paper trading actions.'
                : envManaged
                  ? 'Enter the configured server password or access token to make changes.'
                  : 'Enter your admin password to make changes.'}
            </p>

            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-300">
                {needsSetup ? 'New Password' : 'Password'}
              </label>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full rounded border border-white/15 bg-[#0b0e14] px-3 py-2 text-xs text-white focus:border-amber-400/60 focus:outline-none"
                placeholder={needsSetup ? 'At least 8 characters' : 'Enter password'}
                autoFocus
                required
              />
            </div>

            {needsSetup && (
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-300">
                  Confirm Password
                </label>
                <input
                  type="password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  className="w-full rounded border border-white/15 bg-[#0b0e14] px-3 py-2 text-xs text-white focus:border-amber-400/60 focus:outline-none"
                  placeholder="Re-enter password"
                  required
                />
              </div>
            )}

            {error && <p className="text-xs text-rose-400">{error}</p>}

            <button
              type="submit"
              disabled={submitting}
              className="w-full rounded bg-amber-500 px-3 py-2 text-xs font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
            >
              {submitting ? 'Verifying...' : needsSetup ? 'Save & Unlock' : 'Unlock'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
