import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../lib/auth';

export default function Layout({ children }: { children: React.ReactNode }) {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const navItems = [
    { to: '/dashboard', label: 'Dashboard', icon: '◉' },
    { to: '/vehicles', label: 'Vehicles', icon: '⧉' },
    ...(user?.role === 'Admin' ? [{ to: '/admin', label: 'Admin', icon: '⚙' }] : []),
  ];

  return (
    <div className="min-h-screen bg-transparent text-slate-900">
      <a href="#main-content" className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded-full focus:bg-sky-600 focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-white">
        Skip to content
      </a>
      <div className="mx-auto flex min-h-screen max-w-7xl flex-col lg:flex-row lg:px-4 lg:py-4">
        <aside className="w-full rounded-none border-b border-slate-200 bg-white/85 p-6 shadow-[0_18px_45px_rgba(15,23,42,0.08)] backdrop-blur lg:mr-4 lg:w-72 lg:rounded-[28px] lg:border lg:border-slate-200 lg:p-6">
          <div className="mb-8">
            <div className="inline-flex items-center gap-2 rounded-full border border-sky-200 bg-sky-50 px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.28em] text-sky-700">
              <span className="h-2 w-2 rounded-full bg-sky-500" /> Last Ticket
            </div>
            <h2 className="mt-4 text-xl font-semibold tracking-tight text-slate-900">Fleet Command Center</h2>
            <p className="mt-1 text-sm text-slate-600">Enterprise operations workspace</p>
          </div>

          <nav className="space-y-2" aria-label="Primary navigation">
            {navItems.map((item) => {
              const active = location.pathname === item.to;
              return (
                <Link
                  key={item.to}
                  className={`flex items-center gap-3 rounded-2xl px-3 py-2.5 text-sm font-medium transition ${active ? 'bg-sky-600 text-white shadow-sm' : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'}`}
                  to={item.to}
                >
                  <span className="text-base">{item.icon}</span>
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </nav>

          <div className="mt-8 rounded-[22px] border border-slate-200 bg-slate-50 p-4 shadow-inner">
            <p className="text-xs font-medium uppercase tracking-[0.24em] text-slate-500">Signed in as</p>
            <p className="mt-2 font-semibold text-slate-900">{user?.username}</p>
            <p className="mt-1 text-sm text-slate-600">{user?.role}</p>
            <button
              type="button"
              className="mt-4 w-full rounded-2xl border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-100"
              onClick={() => logout().then(() => navigate('/login'))}
            >
              Sign out
            </button>
          </div>
        </aside>

        <main id="main-content" className="flex-1 p-4 sm:p-6 lg:p-8" tabIndex={-1}>{children}</main>
      </div>
    </div>
  );
}
