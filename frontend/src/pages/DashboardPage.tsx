import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import Layout from '../components/Layout';
import { apiRequest } from '../lib/api';
import { useAuth } from '../lib/auth';

interface Stats {
  depots: number;
  vehicles: number;
  drivers: number;
  workshops: number;
  mechanics: number;
  open_maintenance_jobs: number;
}

function formatMetricValue(value: number | string) {
  return typeof value === 'number' ? value.toLocaleString() : value;
}

export default function DashboardPage() {
  const { user } = useAuth();
  const [stats, setStats] = useState<Stats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    const load = async () => {
      try {
        const data = await apiRequest('/api/dashboard/stats');
        setStats(data as Stats);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load dashboard');
      } finally {
        setLoading(false);
      }
    };
    load();
  }, []);

  const cards = useMemo(() => {
    const role = user?.role || '';
    const base = [
      { label: 'Depots', value: stats?.depots ?? 0, link: '/admin' },
      { label: 'Vehicles', value: stats?.vehicles ?? 0, link: '/vehicles' },
      { label: 'Drivers', value: stats?.drivers ?? 0, link: '/vehicles' },
      { label: 'Open jobs', value: stats?.open_maintenance_jobs ?? 0, link: '/admin' },
    ];
    if (role.includes('Admin')) return base;
    if (role.includes('Driver')) return [{ label: 'Vehicles', value: stats?.vehicles ?? 0, link: '/vehicles' }, { label: 'Drivers', value: stats?.drivers ?? 0, link: '/vehicles' }, { label: 'Open jobs', value: stats?.open_maintenance_jobs ?? 0, link: '/admin' }, { label: 'Depots', value: stats?.depots ?? 0, link: '/admin' }];
    return base;
  }, [stats, user?.role]);

  return (
    <Layout>
      <div className="space-y-6">
        <div className="rounded-[30px] border border-slate-200 bg-white/85 p-6 shadow-[0_18px_45px_rgba(15,23,42,0.08)] backdrop-blur">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="text-sm font-medium uppercase tracking-[0.24em] text-sky-700">Operations overview</p>
              <h1 className="mt-1 text-3xl font-semibold tracking-tight text-slate-900">Operations dashboard</h1>
              <p className="mt-2 text-sm text-slate-600">Role-aware KPIs from the backend and a calmer command view for daily operations.</p>
            </div>
            <div className="rounded-full border border-slate-200 bg-slate-50 px-3 py-1.5 text-sm font-medium text-slate-700">{user?.role}</div>
          </div>
        </div>

        {loading ? <div className="card-surface p-8 text-center text-slate-500">Loading dashboard…</div> : null}
        {error ? <div className="card-surface border-red-200 bg-red-50 p-4 text-red-700">{error}</div> : null}

        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          {cards.map((card) => (
            <Link key={card.label} to={card.link} className="card-surface group p-5 hover:-translate-y-1">
              <div className="flex items-center justify-between">
                <p className="text-sm font-medium text-slate-500">{card.label}</p>
                <span className="rounded-full bg-sky-100 px-2 py-1 text-[11px] font-semibold uppercase tracking-[0.2em] text-sky-700">Live</span>
              </div>
              <div className="mt-4 text-3xl font-semibold text-slate-900">{formatMetricValue(card.value)}</div>
              <p className="mt-2 text-sm text-slate-500 transition group-hover:text-slate-700">Open details →</p>
            </Link>
          ))}
        </div>

        <div className="card-surface p-5">
          <div className="mb-4 flex items-center justify-between">
            <h3 className="text-lg font-semibold text-slate-900">Latest backend data</h3>
            <span className="text-sm text-slate-500">Updated in real time</span>
          </div>
          <div className="overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead>
                <tr className="text-left text-slate-500">
                  <th className="pb-3 font-medium">Metric</th>
                  <th className="pb-3 font-medium">Value</th>
                </tr>
              </thead>
              <tbody>
                {stats ? Object.entries(stats).map(([key, value], index) => (
                  <tr key={key} className={`table-row-hover ${index % 2 === 0 ? 'bg-slate-50' : 'bg-transparent'}`}>
                    <td className="py-3 pl-2 text-slate-700">{key}</td>
                    <td className="py-3 pr-2 font-medium text-slate-900">{formatMetricValue(value as number | string)}</td>
                  </tr>
                )) : null}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </Layout>
  );
}
