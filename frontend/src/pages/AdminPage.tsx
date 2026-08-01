import { type FormEvent, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import Layout from '../components/Layout';
import { apiRequest } from '../lib/api';

interface UserRow {
  UserId: number;
  Username: string;
  Email: string;
  RoleId: number;
  IsActive: boolean;
}

interface RoleRow {
  RoleId: number;
  RoleName: string;
}

interface ReferenceOption {
  resource: string;
  table: string;
  path: string;
  primary_key: string;
}

interface UserFormState {
  Username: string;
  Email: string;
  Password: string;
  RoleId: string;
  IsActive: boolean;
}

type ResourceRow = Record<string, unknown>;

export default function AdminPage() {
  const [users, setUsers] = useState<UserRow[]>([]);
  const [roles, setRoles] = useState<RoleRow[]>([]);
  const [resources, setResources] = useState<ReferenceOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [selectedResource, setSelectedResource] = useState<ReferenceOption | null>(null);
  const [resourceRows, setResourceRows] = useState<ResourceRow[]>([]);
  const [resourceLoading, setResourceLoading] = useState(false);
  const [resourceError, setResourceError] = useState('');
  const [resourcePayload, setResourcePayload] = useState('');
  const [resourceEditId, setResourceEditId] = useState<string | null>(null);
  const [resourceSubmitting, setResourceSubmitting] = useState(false);
  const [userForm, setUserForm] = useState<UserFormState>({
    Username: '',
    Email: '',
    Password: '',
    RoleId: '1',
    IsActive: true,
  });
  const [userSubmitting, setUserSubmitting] = useState(false);
  const [userError, setUserError] = useState('');
  const [editingUserId, setEditingUserId] = useState<number | null>(null);

  async function loadInitial() {
    try {
      const [usersData, rolesData, resourcesData] = await Promise.all([
        apiRequest('/api/users'),
        apiRequest('/api/roles'),
        apiRequest('/api/resources'),
      ]);
      setUsers(Array.isArray(usersData) ? usersData : []);
      setRoles(Array.isArray(rolesData) ? rolesData : []);
      const resourceOptions = Array.isArray(resourcesData) ? resourcesData : [];
      setResources(resourceOptions);
      if (resourceOptions.length) {
        setSelectedResource(resourceOptions[0]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load admin data');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadInitial();
  }, []);

  async function loadResourceRows(resource: ReferenceOption) {
    setResourceLoading(true);
    setResourceError('');
    try {
      const rows = await apiRequest(resource.path);
      setResourceRows(Array.isArray(rows) ? rows : []);
      setResourcePayload('');
      setResourceEditId(null);
    } catch (err) {
      setResourceError(err instanceof Error ? err.message : 'Unable to load resource rows');
      setResourceRows([]);
    } finally {
      setResourceLoading(false);
    }
  }

  useEffect(() => {
    if (selectedResource) {
      void loadResourceRows(selectedResource);
    }
  }, [selectedResource]);

  const filteredUsers = useMemo(() => {
    const q = query.trim().toLowerCase();
    const roleMap = Object.fromEntries(roles.map((role) => [role.RoleId, role.RoleName]));
    return users.filter((user) => !q || [user.Username, user.Email, roleMap[user.RoleId] || ''].some((value) => value.toLowerCase().includes(q)));
  }, [users, roles, query]);

  async function submitUser(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setUserError('');
    setUserSubmitting(true);
    try {
      const payload = {
        Username: userForm.Username.trim(),
        Email: userForm.Email.trim(),
        Password: userForm.Password.trim(),
        RoleId: Number(userForm.RoleId),
        IsActive: userForm.IsActive,
      };
      if (!payload.Username || !payload.Email || (!editingUserId && !payload.Password)) {
        throw new Error('Please complete the user form');
      }
      if (editingUserId) {
        await apiRequest(`/api/users/${editingUserId}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
      } else {
        await apiRequest('/api/users', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
      }
      setUserForm({ Username: '', Email: '', Password: '', RoleId: '1', IsActive: true });
      setEditingUserId(null);
      const refreshed = await apiRequest('/api/users');
      setUsers(Array.isArray(refreshed) ? refreshed : []);
    } catch (err) {
      setUserError(err instanceof Error ? err.message : 'Unable to save user');
    } finally {
      setUserSubmitting(false);
    }
  }

  async function deleteUser(userId: number) {
    setUserError('');
    try {
      await apiRequest(`/api/users/${userId}`, { method: 'DELETE' });
      setUsers((current) => current.filter((user) => user.UserId !== userId));
    } catch (err) {
      setUserError(err instanceof Error ? err.message : 'Unable to delete user');
    }
  }

  async function submitResource(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedResource) return;
    setResourceSubmitting(true);
    setResourceError('');
    try {
      const parsed = JSON.parse(resourcePayload);
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
        throw new Error('Payload must be a JSON object');
      }
      if (resourceEditId) {
        await apiRequest(`${selectedResource.path}/${resourceEditId}`, {
          method: 'PUT',
          body: JSON.stringify(parsed),
        });
      } else {
        await apiRequest(selectedResource.path, {
          method: 'POST',
          body: JSON.stringify(parsed),
        });
      }
      await loadResourceRows(selectedResource);
    } catch (err) {
      setResourceError(err instanceof Error ? err.message : 'Unable to save resource record');
    } finally {
      setResourceSubmitting(false);
    }
  }

  async function deleteResourceRow(row: ResourceRow) {
    if (!selectedResource) return;
    const primaryKey = selectedResource.primary_key;
    const rowId = row[primaryKey] ?? row[primaryKey.toLowerCase()] ?? row[primaryKey.toUpperCase()];
    if (!rowId) return;
    setResourceError('');
    try {
      await apiRequest(`${selectedResource.path}/${rowId}`, { method: 'DELETE' });
      await loadResourceRows(selectedResource);
    } catch (err) {
      setResourceError(err instanceof Error ? err.message : 'Unable to delete item');
    }
  }

  return (
    <Layout>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-[28px] border border-slate-200 bg-white/85 p-6 shadow-[0_18px_45px_rgba(15,23,42,0.08)] backdrop-blur">
          <div>
            <p className="text-sm font-medium uppercase tracking-[0.24em] text-sky-700">Administration</p>
            <h1 className="mt-1 text-3xl font-semibold tracking-tight text-slate-900">Admin center</h1>
            <p className="mt-2 text-sm text-slate-600">Users and backend-managed reference resources.</p>
          </div>
          <Link className="rounded-2xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-100" to="/dashboard">Back</Link>
        </div>

        <div className="grid gap-6 xl:grid-cols-[1.2fr_0.8fr]">
          <div className="card-surface p-5">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <h3 className="text-lg font-semibold text-slate-900">Users</h3>
              <input className="min-w-[280px] rounded-2xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-500" placeholder="Search users" value={query} onChange={(e) => setQuery(e.target.value)} />
            </div>

            <form onSubmit={submitUser} className="mb-4 grid gap-3 rounded-2xl border border-slate-200 bg-slate-50 p-4 md:grid-cols-2">
              <label className="text-sm text-slate-700">
                Username
                <input className="mt-1 w-full rounded-2xl border border-slate-200 bg-white px-3.5 py-2.5 text-slate-900" value={userForm.Username} onChange={(e) => setUserForm((prev) => ({ ...prev, Username: e.target.value }))} required />
              </label>
              <label className="text-sm text-slate-700">
                Email
                <input className="mt-1 w-full rounded-2xl border border-slate-200 bg-white px-3.5 py-2.5 text-slate-900" type="email" value={userForm.Email} onChange={(e) => setUserForm((prev) => ({ ...prev, Email: e.target.value }))} required />
              </label>
              <label className="text-sm text-slate-700">
                Password
                <input className="mt-1 w-full rounded-2xl border border-slate-200 bg-white px-3.5 py-2.5 text-slate-900" type="password" value={userForm.Password} onChange={(e) => setUserForm((prev) => ({ ...prev, Password: e.target.value }))} required={!editingUserId} />
              </label>
              <label className="text-sm text-slate-700">
                Role ID
                <input className="mt-1 w-full rounded-2xl border border-slate-200 bg-white px-3.5 py-2.5 text-slate-900" type="number" min="1" value={userForm.RoleId} onChange={(e) => setUserForm((prev) => ({ ...prev, RoleId: e.target.value }))} />
              </label>
              <label className="flex items-center gap-2 text-sm text-slate-700 md:col-span-2">
                <input type="checkbox" checked={userForm.IsActive} onChange={(e) => setUserForm((prev) => ({ ...prev, IsActive: e.target.checked }))} />
                Active
              </label>
              <div className="flex flex-wrap gap-2 md:col-span-2">
                <button className="rounded-2xl bg-sky-600 px-3.5 py-2.5 text-sm font-medium text-white transition hover:bg-sky-500" type="submit" disabled={userSubmitting}>{userSubmitting ? 'Saving…' : editingUserId ? 'Update user' : 'Create user'}</button>
                {editingUserId ? <button className="rounded-2xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm font-medium text-slate-700" type="button" onClick={() => { setEditingUserId(null); setUserForm({ Username: '', Email: '', Password: '', RoleId: '1', IsActive: true }); }}>Cancel</button> : null}
              </div>
            </form>

            {userError ? <div className="mb-4 rounded-2xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">{userError}</div> : null}
            {loading ? <div className="rounded-2xl border border-slate-200 bg-slate-50 p-6 text-center text-slate-500">Loading admin data…</div> : null}
            {error ? <div className="rounded-2xl border border-red-200 bg-red-50 p-4 text-red-700">{error}</div> : null}
            {!loading && !error && (
              <div className="overflow-x-auto">
                <table className="min-w-full text-sm">
                  <thead><tr className="text-left text-slate-500"><th className="pb-3 font-medium">User</th><th className="pb-3 font-medium">Email</th><th className="pb-3 font-medium">Role</th><th className="pb-3 font-medium">Status</th><th className="pb-3 font-medium">Actions</th></tr></thead>
                  <tbody>
                    {filteredUsers.map((user, index) => {
                      const roleName = roles.find((role) => role.RoleId === user.RoleId)?.RoleName || 'Unknown';
                      return (
                        <tr key={user.UserId} className={`table-row-hover ${index % 2 === 0 ? 'bg-slate-50' : 'bg-transparent'}`}>
                          <td className="py-3 pl-2 font-medium text-slate-900">{user.Username}</td>
                          <td className="py-3 text-slate-700">{user.Email}</td>
                          <td className="py-3 text-slate-700">{roleName}</td>
                          <td className="py-3"><span className="rounded-full border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700">{user.IsActive ? 'Active' : 'Inactive'}</span></td>
                          <td className="py-3 pr-2">
                            <div className="flex flex-wrap gap-2">
                              <button className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700" type="button" onClick={() => { setEditingUserId(user.UserId); setUserForm({ Username: user.Username, Email: user.Email, Password: '', RoleId: String(user.RoleId), IsActive: user.IsActive }); }}>Edit</button>
                              <button className="rounded-lg border border-red-200 bg-red-50 px-2.5 py-1 text-xs font-medium text-red-700" type="button" onClick={() => void deleteUser(user.UserId)}>Delete</button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="card-surface p-5">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <h3 className="text-lg font-semibold text-slate-900">Reference resources</h3>
              <select className="rounded-2xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-900" value={selectedResource?.resource || ''} onChange={(e) => {
                const picked = resources.find((resource) => resource.resource === e.target.value) || null;
                setSelectedResource(picked);
              }}>
                {resources.map((resource) => <option key={resource.path} value={resource.resource}>{resource.resource}</option>)}
              </select>
            </div>
            {resourceError ? <div className="mb-3 rounded-2xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">{resourceError}</div> : null}
            {selectedResource ? (
              <>
                <form onSubmit={submitResource} className="mb-4 rounded-2xl border border-slate-200 bg-slate-50 p-4">
                  <label className="text-sm text-slate-700">
                    Payload JSON
                    <textarea className="mt-1 min-h-28 w-full rounded-2xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900" value={resourcePayload} onChange={(e) => setResourcePayload(e.target.value)} placeholder={`{"field":"value"}`} required />
                  </label>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button className="rounded-2xl bg-sky-600 px-3.5 py-2.5 text-sm font-medium text-white transition hover:bg-sky-500" type="submit" disabled={resourceSubmitting}>{resourceSubmitting ? 'Saving…' : resourceEditId ? 'Update record' : 'Create record'}</button>
                    {resourceEditId ? <button className="rounded-2xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm font-medium text-slate-700" type="button" onClick={() => { setResourcePayload(''); setResourceEditId(null); }}>Cancel</button> : null}
                  </div>
                </form>
                {resourceLoading ? <div className="rounded-2xl border border-slate-200 bg-slate-50 p-6 text-center text-slate-500">Loading resource rows…</div> : null}
                {!resourceLoading && (
                  <div className="overflow-x-auto">
                    <table className="min-w-full text-sm">
                      <thead><tr className="text-left text-slate-500"><th className="pb-3 font-medium">Record</th><th className="pb-3 font-medium">Actions</th></tr></thead>
                      <tbody>
                        {resourceRows.map((row, index) => {
                          const primaryKey = selectedResource.primary_key;
                          const rowId = String(row[primaryKey] ?? row[primaryKey.toLowerCase()] ?? row[primaryKey.toUpperCase()] ?? index);
                          return (
                            <tr key={`${selectedResource.resource}-${rowId}`} className={`table-row-hover ${index % 2 === 0 ? 'bg-slate-50' : 'bg-transparent'}`}>
                              <td className="py-3 pl-2"><pre className="whitespace-pre-wrap text-xs text-slate-700">{JSON.stringify(row, null, 2)}</pre></td>
                              <td className="py-3 pr-2">
                                <div className="flex flex-wrap gap-2">
                                  <button className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700" type="button" onClick={() => { setResourceEditId(String(rowId)); setResourcePayload(JSON.stringify(row, null, 2)); }}>Edit</button>
                                  <button className="rounded-lg border border-red-200 bg-red-50 px-2.5 py-1 text-xs font-medium text-red-700" type="button" onClick={() => void deleteResourceRow(row)}>Delete</button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </>
            ) : null}
          </div>
        </div>
      </div>
    </Layout>
  );
}
