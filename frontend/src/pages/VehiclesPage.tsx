import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import Layout from '../components/Layout';
import { apiRequest } from '../lib/api';

interface VehicleRow {
  VehicleId: number;
  RegistrationNumber: string;
  VIN: string;
  CategoryId?: number;
  Manufacturer: string;
  Model: string;
  ManufactureYear: number;
  Odometer: number;
  Status: string;
  DepotId?: number;
}

export default function VehiclesPage() {
  const [rows, setRows] = useState<VehicleRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [sortKey, setSortKey] = useState<'RegistrationNumber' | 'ManufactureYear' | 'Odometer'>('RegistrationNumber');
  const [page, setPage] = useState(0);
  const pageSize = 10;

  useEffect(() => {
    const load = async () => {
      try {
        const data = await apiRequest(`/api/vehicles?limit=${pageSize}&offset=${page * pageSize}`);
        setRows(Array.isArray(data) ? data : []);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load vehicles');
      } finally {
        setLoading(false);
      }
    };
    load();
  }, [page]);

  const filteredRows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows
      .filter((row) => (!statusFilter || row.Status.toLowerCase() === statusFilter.toLowerCase()) && (!q || [row.RegistrationNumber, row.VIN, row.Manufacturer, row.Model, row.CategoryId, row.DepotId].some((value) => value?.toString().toLowerCase().includes(q))))
      .sort((a, b) => {
        if (sortKey === 'ManufactureYear') return a.ManufactureYear - b.ManufactureYear;
        if (sortKey === 'Odometer') return a.Odometer - b.Odometer;
        return a.RegistrationNumber.localeCompare(b.RegistrationNumber);
      });
  }, [rows, query, statusFilter, sortKey]);

  return (
    <Layout>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-[28px] border border-slate-200 bg-white/85 p-6 shadow-[0_18px_45px_rgba(15,23,42,0.08)] backdrop-blur">
          <div>
            <p className="text-sm font-medium uppercase tracking-[0.24em] text-sky-700">Fleet inventory</p>
            <h1 className="mt-1 text-3xl font-semibold tracking-tight text-slate-900">Vehicles</h1>
            <p className="mt-2 text-sm text-slate-600">Search, filter, sort, and drill into each vehicle.</p>
          </div>
          <Link className="rounded-2xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-100" to="/dashboard">Back</Link>
        </div>

        <div className="card-surface p-5">
          <div className="mb-4 flex flex-wrap gap-3">
            <input className="min-w-[280px] rounded-2xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-500" placeholder="Search registration, VIN, depot" value={query} onChange={(e) => setQuery(e.target.value)} />
            <select className="rounded-2xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-900" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              <option value="">All statuses</option>
              <option value="Available">Available</option>
              <option value="In Service">In Service</option>
              <option value="Maintenance">Maintenance</option>
            </select>
            <select className="rounded-2xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-900" value={sortKey} onChange={(e) => setSortKey(e.target.value as any)}>
              <option value="RegistrationNumber">Registration</option>
              <option value="ManufactureYear">Year</option>
              <option value="Odometer">Odometer</option>
            </select>
          </div>
          {loading ? <div className="rounded-2xl border border-slate-200 bg-slate-50 p-6 text-center text-slate-500">Loading vehicles…</div> : null}
          {error ? <div className="rounded-2xl border border-red-200 bg-red-50 p-4 text-red-700">{error}</div> : null}
          {!loading && !error && !filteredRows.length ? <div className="rounded-2xl border border-slate-200 bg-slate-50 p-6 text-center text-slate-500">No vehicles match your filter.</div> : null}
          {!loading && !error && filteredRows.length ? (
            <div className="overflow-x-auto">
              <table className="min-w-full text-sm">
                <thead>
                  <tr className="text-left text-slate-500">
                    <th className="pb-3 font-medium">Registration</th><th className="pb-3 font-medium">VIN</th><th className="pb-3 font-medium">Category ID</th><th className="pb-3 font-medium">Make/Model</th><th className="pb-3 font-medium">Year</th><th className="pb-3 font-medium">Odometer</th><th className="pb-3 font-medium">Depot ID</th><th className="pb-3 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredRows.map((row, index) => (
                    <tr key={row.VehicleId} className={`table-row-hover ${index % 2 === 0 ? 'bg-slate-50' : 'bg-transparent'}`}>
                      <td className="py-3 pl-2"><Link className="font-medium text-sky-700 hover:text-sky-800" to={`/vehicles/${row.VehicleId}`}>{row.RegistrationNumber}</Link></td>
                      <td className="py-3 text-slate-700">{row.VIN}</td>
                      <td className="py-3 text-slate-700">{row.CategoryId ?? '-'}</td>
                      <td className="py-3 text-slate-700">{row.Manufacturer} {row.Model}</td>
                      <td className="py-3 text-slate-700">{row.ManufactureYear}</td>
                      <td className="py-3 text-slate-700">{row.Odometer}</td>
                      <td className="py-3 text-slate-700">{row.DepotId ?? '-'}</td>
                      <td className="py-3 pr-2"><span className="rounded-full border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700">{row.Status}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
          {!loading && !error && filteredRows.length ? (
            <div className="mt-4 flex items-center justify-end gap-2">
              <button className="rounded-2xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-medium text-slate-700 disabled:cursor-not-allowed disabled:opacity-50" disabled={page === 0} onClick={() => setPage((value) => Math.max(0, value - 1))}>Previous</button>
              <span className="text-sm text-slate-500">Page {page + 1}</span>
              <button className="rounded-2xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-medium text-slate-700" onClick={() => setPage((value) => value + 1)}>Next</button>
            </div>
          ) : null}
        </div>
      </div>
    </Layout>
  );
}
