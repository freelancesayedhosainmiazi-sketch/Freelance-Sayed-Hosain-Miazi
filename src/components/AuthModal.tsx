import React, { useState } from 'react';
import { Lock, Shield, UserPlus, X } from 'lucide-react';
import { apiRequest, setAuthToken } from '../lib/api';
import type { SafeUser } from '../lib/types';
import { OsbdLogoMark } from './BrandMark';

interface AuthModalProps {
  mode: 'signin' | 'claim' | 'invite';
  authLocked: boolean;
  dismissible: boolean;
  onClose: () => void;
  onSuccess: (user: SafeUser, locked: boolean) => void;
}

export const AuthModal: React.FC<AuthModalProps> = ({
  mode: initialMode,
  authLocked,
  dismissible,
  onClose,
  onSuccess,
}) => {
  const [mode, setMode] = useState<'signin' | 'claim' | 'invite'>(initialMode);
  const [email, setEmail] = useState('admin@osbd.agency');
  const [password, setPassword] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [name, setName] = useState('');
  const [title, setTitle] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);

    try {
      if (mode === 'signin') {
        const res = await apiRequest<{ token: string; user: SafeUser }>('/api/auth/login', {
          method: 'POST',
          body: { email, password },
        });
        setAuthToken(res.token);
        onSuccess(res.user, true);
      } else if (mode === 'claim') {
        const res = await apiRequest<{ token: string; user: SafeUser; authLocked: boolean }>(
          '/api/auth/claim-admin',
          {
            method: 'POST',
            body: { email, password },
          }
        );
        setAuthToken(res.token);
        onSuccess(res.user, res.authLocked);
      } else {
        const res = await apiRequest<{ token: string; user: SafeUser }>('/api/auth/accept-invite', {
          method: 'POST',
          body: { code: inviteCode, name, title, password },
        });
        setAuthToken(res.token);
        onSuccess(res.user, authLocked);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-[#050811]/85 backdrop-blur-md">
      <div className="w-full max-w-md max-h-[92dvh] overflow-y-auto rounded-2xl bg-[#0D1426] border border-slate-700/80 shadow-2xl">
        <div className="p-4 sm:p-6 border-b border-slate-800/80 flex items-center justify-between gap-2">
          <div className="flex items-center gap-3">
            <OsbdLogoMark className="w-9 h-9" />
            <div>
              <h2 className="font-display font-bold text-base text-white">OSBD AI Agent</h2>
              <p className="text-xs text-slate-400">Authorized OSBD Team Members Only</p>
            </div>
          </div>
          {dismissible && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close modal"
              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Mode Switcher */}
        <div className="px-6 pt-4">
          <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-900/90 border border-slate-800">
            <button
              type="button"
              onClick={() => {
                setMode(authLocked ? 'signin' : 'claim');
                setError(null);
              }}
              className={`py-2 px-3 rounded-lg text-xs font-medium transition-colors ${
                mode !== 'invite'
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {authLocked ? 'Team Sign In' : 'Claim Admin Lock'}
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('invite');
                setError(null);
              }}
              className={`py-2 px-3 rounded-lg text-xs font-medium transition-colors ${
                mode === 'invite'
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Accept Invite Code
            </button>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          {mode === 'claim' && (
            <div className="p-3 rounded-xl bg-blue-500/10 border border-blue-500/25 text-xs text-blue-200 leading-relaxed flex gap-2.5">
              <Shield className="w-4 h-4 text-blue-400 shrink-0 mt-0.5" />
              <span>
                Set the Super Admin password to lock this workspace into private invite-only mode.
                Public registration is disabled.
              </span>
            </div>
          )}

          {mode === 'invite' ? (
            <>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  OSBD Invite Code
                </label>
                <input
                  type="text"
                  required
                  value={inviteCode}
                  onChange={(e) => setInviteCode(e.target.value)}
                  placeholder="OSBD-XXXXXXXX"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#080D1B] border border-slate-700/80 text-sm text-white font-mono focus:outline-none focus:border-blue-500"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    Full Name
                  </label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Alex Karim"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#080D1B] border border-slate-700/80 text-sm text-white focus:outline-none focus:border-blue-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    Title
                  </label>
                  <input
                    type="text"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="Senior Developer"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#080D1B] border border-slate-700/80 text-sm text-white focus:outline-none focus:border-blue-500"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Create Password (min 8 chars)
                </label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••••••"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#080D1B] border border-slate-700/80 text-sm text-white focus:outline-none focus:border-blue-500"
                />
              </div>
            </>
          ) : (
            <>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  OSBD Work Email
                </label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="member@osbd.agency"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#080D1B] border border-slate-700/80 text-sm text-white focus:outline-none focus:border-blue-500"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  {mode === 'claim' ? 'Choose Super Admin Password (min 8 chars)' : 'Password'}
                </label>
                <input
                  type="password"
                  required
                  minLength={mode === 'claim' ? 8 : 1}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••••••"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#080D1B] border border-slate-700/80 text-sm text-white focus:outline-none focus:border-blue-500"
                />
              </div>
            </>
          )}

          {error && (
            <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/35 text-xs text-rose-200">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full py-2.5 px-4 rounded-xl bg-gradient-to-r from-blue-600 to-blue-500 hover:from-blue-500 hover:to-blue-400 text-white text-sm font-semibold flex items-center justify-center gap-2 transition-all disabled:opacity-60"
          >
            {mode === 'invite' ? <UserPlus className="w-4 h-4" /> : <Lock className="w-4 h-4" />}
            <span>
              {loading
                ? 'Verifying…'
                : mode === 'claim'
                  ? 'Lock Workspace & Sign In'
                  : mode === 'invite'
                    ? 'Activate Invited Account'
                    : 'Sign In to Workspace'}
            </span>
          </button>

          <p className="text-[11px] text-center text-slate-500">
            Invite-only private instance · Sessions are verified server-side
          </p>
        </form>
      </div>
    </div>
  );
};
