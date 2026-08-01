import { FormEvent, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { apiRequest } from '../lib/api';
import { useAuth } from '../lib/auth';

export default function LoginPage() {
  const navigate = useNavigate();
  const { login, user } = useAuth();
  const [identifier, setIdentifier] = useState('admin');
  const [password, setPassword] = useState('admin123');
  const [rememberMe, setRememberMe] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (user) {
      navigate('/dashboard');
    }
  }, [navigate, user]);

  if (user) {
    return null;
  }

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setError('');
    setSuccess('');
    setLoading(true);
    try {
      const currentUser = await login(identifier, password, rememberMe);
      if (currentUser.role === 'Admin') navigate('/admin');
      else navigate('/dashboard');
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Login failed';
      setError(message.includes('<html') || message.includes('<!DOCTYPE') ? 'Unable to connect to the authentication server. Please try again later.' : message);
    } finally {
      setLoading(false);
    }
  };

  const onForgotPassword = async () => {
    if (!identifier.trim()) {
      setError('Enter your email or username first.');
      return;
    }
    setError('');
    setSuccess('');
    try {
      const data = await apiRequest('/api/auth/forgot-password', {
        method: 'POST',
        body: JSON.stringify({ identifier }),
      });
      setSuccess(data?.detail || 'Reset instructions sent.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send reset instructions');
    }
  };

  return (
    <div className="min-h-screen bg-[radial-gradient(circle_at_top_left,_rgba(37,99,235,0.18),_transparent_28%),linear-gradient(135deg,_#f8fbff_0%,_#eef3ff_100%)] px-4 py-8 text-slate-900">
      <div className="mx-auto flex max-w-6xl flex-col gap-6 lg:flex-row lg:items-center">
        <div className="max-w-xl rounded-[32px] border border-slate-200/80 bg-white/80 p-8 shadow-[0_30px_80px_rgba(15,23,42,0.10)] backdrop-blur sm:p-10">
          <div className="inline-flex items-center gap-2 rounded-full border border-sky-200 bg-sky-50 px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.28em] text-sky-700">
            <span className="h-2 w-2 rounded-full bg-sky-500" /> Last Ticket
          </div>
          <h2 className="mt-5 text-3xl font-semibold tracking-tight text-slate-900">Welcome back</h2>
          <p className="mt-2 text-sm leading-6 text-slate-600">Sign in to the fleet operations workspace and keep every depot, driver, and vehicle moving smoothly.</p>
          <div className="mt-6 rounded-2xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-600">
            <p className="font-semibold text-slate-800">Demo access</p>
            <p className="mt-1">Use admin/admin123 to explore the admin console or try one of the seeded role-based accounts.</p>
          </div>
        </div>

        <div className="w-full max-w-md rounded-[32px] border border-slate-200/80 bg-slate-950/95 p-8 shadow-[0_35px_90px_rgba(2,6,23,0.24)]">
          <div className="mb-7">
            <p className="text-sm font-medium uppercase tracking-[0.24em] text-sky-300">Secure sign in</p>
            <h2 className="mt-2 text-3xl font-semibold tracking-tight text-white">Sign in</h2>
            <p className="mt-2 text-sm text-slate-400">Use your fleet account credentials to continue.</p>
          </div>
          <form onSubmit={onSubmit} className="space-y-4">
            <label className="block text-sm text-slate-300" htmlFor="identifier">
              <span className="mb-1.5 block">Email or Username</span>
              <input id="identifier" autoComplete="username" className="w-full rounded-2xl border border-slate-700/80 bg-slate-950/70 px-3.5 py-2.5 text-slate-100 outline-none ring-0 focus:border-sky-500" value={identifier} onChange={(e) => setIdentifier(e.target.value)} required />
            </label>
            <label className="block text-sm text-slate-300" htmlFor="password">
              <span className="mb-1.5 block">Password</span>
              <input id="password" autoComplete="current-password" className="w-full rounded-2xl border border-slate-700/80 bg-slate-950/70 px-3.5 py-2.5 text-slate-100 outline-none ring-0 focus:border-sky-500" type="password" value={password} onChange={(e) => setPassword(e.target.value)} required />
            </label>
            <label className="flex items-center justify-between rounded-2xl border border-slate-800/80 bg-slate-950/60 px-3.5 py-2.5 text-sm text-slate-300" htmlFor="remember-me">
              <span>Remember me</span>
              <input id="remember-me" type="checkbox" checked={rememberMe} onChange={(e) => setRememberMe(e.target.checked)} />
            </label>
            {error ? <div className="rounded-2xl border border-red-900/40 bg-red-950/40 p-3 text-sm text-red-300" role="alert" aria-live="assertive">{error}</div> : null}
            {success ? <div className="rounded-2xl border border-emerald-900/40 bg-emerald-950/40 p-3 text-sm text-emerald-300" role="status" aria-live="polite">{success}</div> : null}
            <button className="w-full rounded-2xl bg-sky-600 px-3.5 py-2.5 font-medium text-white shadow-[0_10px_25px_rgba(14,165,233,0.25)] transition hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-60" type="submit" disabled={loading}>{loading ? 'Signing in…' : 'Sign in'}</button>
            <button type="button" className="w-full rounded-2xl border border-slate-700/80 bg-slate-950/50 px-3.5 py-2.5 text-sm font-medium text-slate-300 transition hover:bg-slate-800/80" onClick={onForgotPassword}>Forgot password</button>
          </form>
        </div>
      </div>
    </div>
  );
}
