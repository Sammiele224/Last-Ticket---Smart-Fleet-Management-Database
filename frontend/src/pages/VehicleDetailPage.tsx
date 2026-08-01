import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import Layout from '../components/Layout';
import { apiRequest } from '../lib/api';

interface VehicleDetail {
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

export default function VehicleDetailPage() {
  const { id } = useParams();
  const [vehicle, setVehicle] = useState<VehicleDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    const load = async () => {
      try {
        const [detail, list] = await Promise.all([
          apiRequest(`/api/vehicles/${id}`),
          apiRequest('/api/dashboard/vehicles'),
        ]);
        const listItems = Array.isArray(list) ? list : [];
        const match = listItems.find((item: VehicleDetail) => String(item.VehicleId) === String(id));
        setVehicle((match as VehicleDetail | undefined) || (detail as VehicleDetail));
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load vehicle');
      } finally {
        setLoading(false);
      }
    };
    load();
  }, [id]);

  return (
    <Layout>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-[28px] border border-slate-200 bg-white/85 p-6 shadow-[0_18px_45px_rgba(15,23,42,0.08)] backdrop-blur">
          <div>
            <p className="text-sm font-medium uppercase tracking-[0.24em] text-sky-700">Vehicle profile</p>
            <h1 className="mt-1 text-3xl font-semibold tracking-tight text-slate-900">Vehicle detail</h1>
            <p className="mt-2 text-sm text-slate-600">Live detail from the backend resource endpoint.</p>
          </div>
          <Link className="rounded-2xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-100" to="/vehicles">Back to list</Link>
        </div>
        {loading ? <div className="card-surface p-8 text-center text-slate-500">Loading vehicle…</div> : null}
        {error ? <div className="card-surface border-red-200 bg-red-50 p-4 text-red-700">{error}</div> : null}
        {vehicle ? (
          <div className="card-surface p-5">
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
              <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4"><h3 className="text-sm font-medium text-slate-500">Registration</h3><div className="mt-2 text-xl font-semibold text-slate-900">{vehicle.RegistrationNumber}</div></div>
              <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4"><h3 className="text-sm font-medium text-slate-500">VIN</h3><div className="mt-2 text-xl font-semibold text-slate-900">{vehicle.VIN}</div></div>
              <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4"><h3 className="text-sm font-medium text-slate-500">Category ID</h3><div className="mt-2 text-xl font-semibold text-slate-900">{vehicle.CategoryId ?? '-'}</div></div>
              <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4"><h3 className="text-sm font-medium text-slate-500">Status</h3><div className="mt-2 text-xl font-semibold text-slate-900">{vehicle.Status}</div></div>
            </div>
            <div className="mt-6 overflow-x-auto">
              <table className="min-w-full text-sm">
                <tbody>
                  <tr className="border-t border-slate-200"><th className="py-3 pr-6 text-left font-medium text-slate-500">Make</th><td className="py-3 text-slate-700">{vehicle.Manufacturer}</td></tr>
                  <tr className="border-t border-slate-200"><th className="py-3 pr-6 text-left font-medium text-slate-500">Model</th><td className="py-3 text-slate-700">{vehicle.Model}</td></tr>
                  <tr className="border-t border-slate-200"><th className="py-3 pr-6 text-left font-medium text-slate-500">Year</th><td className="py-3 text-slate-700">{vehicle.ManufactureYear}</td></tr>
                  <tr className="border-t border-slate-200"><th className="py-3 pr-6 text-left font-medium text-slate-500">Odometer</th><td className="py-3 text-slate-700">{vehicle.Odometer}</td></tr>
                  <tr className="border-t border-slate-200"><th className="py-3 pr-6 text-left font-medium text-slate-500">Depot ID</th><td className="py-3 text-slate-700">{vehicle.DepotId ?? '-'}</td></tr>
                </tbody>
              </table>
            </div>
          </div>
        ) : null}
      </div>
    </Layout>
  );
}
