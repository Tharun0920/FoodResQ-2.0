import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  CheckCircle2,
  Download,
  History,
  Settings,
  Shield,
  Sliders,
  UserCheck,
  UserX,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { formatLocaleDate } from '../i18n';
import { ApiError, apiRequest } from '../lib/api';

const MANAGER_PERMISSION_LABELS: Record<string, string> = {
  approve_donations: 'Approve / Reject Donations',
  approve_requests: 'Approve / Reject Food Requests',
  manage_inventory: 'Manage Inventory & Safety Recalls',
  run_matching: 'Run 25 km Smart Matching',
  monitor_quantum_lab: 'Run & Monitor Quantum Lab',
  manage_transactions: 'Manage Transactions & Handovers',
  resolve_disputes: 'Resolve Transaction Disputes',
  moderate_feedback: 'Moderate Feedback Reviews',
  view_reports: 'View Analytics & Reports',
  export_reports: 'Export CSV / PDF Reports',
};

// ============================================================================
// 1. USERS, MANAGER APPROVALS/PERMISSIONS & INDIVIDUAL DONOR/RECIPIENT HISTORY
// ============================================================================

export function UsersAndHistoryPanel() {
  const { user } = useAuth();
  const { i18n } = useTranslation();
  const isAdmin = user?.role === 'admin';

  const [roleFilter, setRoleFilter] = useState<string>(isAdmin ? 'all' : 'donor');
  const [users, setUsers] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Manager permission editor state
  const [editingManager, setEditingManager] = useState<any | null>(null);
  const [permDraft, setPermDraft] = useState<Record<string, boolean>>({});

  // Individual Donor/Recipient History modal state
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyData, setHistoryData] = useState<{ role: 'donor' | 'recipient'; payload: any } | null>(null);

  const loadUsers = async (filter = roleFilter) => {
    setLoading(true);
    setError('');
    try {
      const qs = filter && filter !== 'all' ? `?role=${encodeURIComponent(filter)}` : '';
      const res = await apiRequest<{ users: any[] }>(`/api/admin/users${qs}`);
      setUsers(res.users || []);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load directory.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadUsers(roleFilter);
  }, [roleFilter]);

  const handleReviewManager = async (managerId: string, decision: 'approved' | 'rejected') => {
    setError('');
    setNotice('');
    try {
      await apiRequest(`/api/admin/managers/${managerId}/review`, {
        method: 'POST',
        body: { decision, reason: decision === 'rejected' ? 'Declined during Admin review' : 'Approved by Admin' },
      });
      setNotice(`Manager account ${decision}.`);
      await loadUsers(roleFilter);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Manager review failed.');
    }
  };

  const handleSavePermissions = async () => {
    if (!editingManager) return;
    setError('');
    setNotice('');
    try {
      await apiRequest(`/api/admin/managers/${editingManager.id}/permissions`, {
        method: 'PUT',
        body: { permissions: permDraft },
      });
      setEditingManager(null);
      setNotice('Manager permissions updated.');
      await loadUsers(roleFilter);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to update permissions.');
    }
  };

  const handleUpdateUserStatus = async (targetId: string, body: Record<string, any>, label: string) => {
    setError('');
    setNotice('');
    try {
      await apiRequest(`/api/admin/users/${targetId}/status`, {
        method: 'PUT',
        body,
      });
      setNotice(label);
      await loadUsers(roleFilter);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Status update failed.');
    }
  };

  const handleInspectHistory = async (targetRole: 'donor' | 'recipient', targetId: string) => {
    setHistoryLoading(true);
    setError('');
    try {
      const payload = await apiRequest(`/api/history/${targetRole}/${targetId}`);
      setHistoryData({ role: targetRole, payload });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load user history.');
    } finally {
      setHistoryLoading(false);
    }
  };

  const filterOptions = isAdmin ? ['all', 'admin', 'manager', 'donor', 'recipient'] : ['donor', 'recipient'];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-slate-900">
            {isAdmin ? 'User Directory, Manager Approvals & Individual Histories' : 'Authorized Donor & Recipient Directory'}
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            {isAdmin
              ? 'Approve or reject pending Managers, configure granular Manager permissions, verify profiles, and inspect newest-first Donor/Recipient histories.'
              : 'Inspect verified Donors and Recipients and review their individual newest-first donation and received-food histories.'}
          </p>
        </div>

        <div className="inline-flex rounded-lg border border-slate-300 bg-white overflow-hidden">
          {filterOptions.map((opt) => (
            <button
              key={opt}
              type="button"
              onClick={() => setRoleFilter(opt)}
              className={`px-3 py-1.5 text-xs font-semibold capitalize ${
                roleFilter === opt ? 'bg-emerald-700 text-white' : 'text-slate-700 hover:bg-slate-50'
              }`}
            >
              {opt}
            </button>
          ))}
        </div>
      </div>

      {error && <div className="p-3 text-xs text-red-800 bg-red-50 border border-red-200 rounded-lg">{error}</div>}
      {notice && <div className="p-3 text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg">{notice}</div>}

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 uppercase tracking-wider text-[11px]">
              <tr>
                <th className="px-4 py-3">Account</th>
                <th className="px-4 py-3">Role</th>
                <th className="px-4 py-3">Location / Org</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Joined</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-slate-500">Loading directory...</td>
                </tr>
              ) : users.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-slate-500">No accounts found for this filter.</td>
                </tr>
              ) : (
                users.map((u) => (
                  <tr key={u.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3">
                      <div className="font-semibold text-slate-900">{u.full_name}</div>
                      <div className="text-slate-500">{u.email}</div>
                    </td>
                    <td className="px-4 py-3 capitalize font-medium text-slate-800">{u.role}</td>
                    <td className="px-4 py-3 text-slate-600">
                      <div>{u.donor_org || u.recipient_org || u.location_name || '—'}</div>
                      {u.role === 'recipient' && u.beneficiary_count ? (
                        <div className="text-[11px] text-slate-400">
                          {u.beneficiary_count} beneficiaries · cap {u.daily_capacity}
                        </div>
                      ) : null}
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-medium capitalize text-slate-800">{u.account_status.replace('_', ' ')}</div>
                      <div className="text-[11px] text-slate-500">
                        {u.is_verified_profile ? 'Verified profile' : 'Unverified'}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-slate-500 font-mono-tabular">
                      {formatLocaleDate(u.created_at, i18n.language)}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap items-center justify-end gap-1.5">
                        {(u.role === 'donor' || u.role === 'recipient') && (
                          <button
                            type="button"
                            onClick={() => handleInspectHistory(u.role, u.id)}
                            className="px-2.5 py-1 text-[11px] font-semibold border border-slate-300 rounded-md text-slate-700 hover:bg-slate-50 flex items-center gap-1"
                          >
                            <History className="w-3 h-3" />
                            History
                          </button>
                        )}

                        {isAdmin && u.role === 'manager' && u.account_status === 'pending_approval' && (
                          <>
                            <button
                              type="button"
                              onClick={() => handleReviewManager(u.id, 'approved')}
                              className="px-2.5 py-1 text-[11px] font-semibold bg-emerald-700 text-white rounded-md hover:bg-emerald-800 flex items-center gap-1"
                            >
                              <UserCheck className="w-3 h-3" />
                              Approve
                            </button>
                            <button
                              type="button"
                              onClick={() => handleReviewManager(u.id, 'rejected')}
                              className="px-2.5 py-1 text-[11px] font-semibold bg-red-600 text-white rounded-md hover:bg-red-700 flex items-center gap-1"
                            >
                              <UserX className="w-3 h-3" />
                              Reject
                            </button>
                          </>
                        )}

                        {isAdmin && u.role === 'manager' && (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingManager(u);
                              setPermDraft(u.permissions || {});
                            }}
                            className="px-2.5 py-1 text-[11px] font-semibold border border-slate-300 rounded-md text-slate-700 hover:bg-slate-50 flex items-center gap-1"
                          >
                            <Sliders className="w-3 h-3" />
                            Permissions
                          </button>
                        )}

                        {isAdmin && u.role !== 'admin' && (
                          <>
                            <button
                              type="button"
                              onClick={() =>
                                handleUpdateUserStatus(
                                  u.id,
                                  { is_verified_profile: !u.is_verified_profile },
                                  `Profile verification updated for ${u.full_name}.`,
                                )
                              }
                              className="px-2 py-1 text-[11px] border border-slate-300 rounded-md text-slate-700 hover:bg-slate-50"
                            >
                              {u.is_verified_profile ? 'Unverify' : 'Verify'}
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                handleUpdateUserStatus(
                                  u.id,
                                  { account_status: u.account_status === 'deactivated' ? 'active' : 'deactivated' },
                                  `Account status updated for ${u.full_name}.`,
                                )
                              }
                              className="px-2 py-1 text-[11px] border border-slate-300 rounded-md text-slate-700 hover:bg-slate-50"
                            >
                              {u.account_status === 'deactivated' ? 'Reactivate' : 'Deactivate'}
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Manager Permissions Modal */}
      {editingManager && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-lg w-full p-5 space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-slate-900">Configure Manager Permissions</h3>
                <p className="text-xs text-slate-500">{editingManager.full_name} ({editingManager.email})</p>
              </div>
              <button type="button" onClick={() => setEditingManager(null)} className="p-1 text-slate-500 hover:text-slate-900">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-2 max-h-80 overflow-y-auto pr-1 text-xs">
              {Object.entries(MANAGER_PERMISSION_LABELS).map(([key, label]) => (
                <label key={key} className="flex items-center justify-between py-2 border-b border-slate-100 cursor-pointer">
                  <span className="font-medium text-slate-800">{label}</span>
                  <input
                    type="checkbox"
                    checked={Boolean(permDraft[key])}
                    onChange={(e) => setPermDraft((prev) => ({ ...prev, [key]: e.target.checked }))}
                    className="h-4 w-4 accent-emerald-700"
                  />
                </label>
              ))}
            </div>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingManager(null)}
                className="px-3 py-1.5 text-xs font-semibold border border-slate-300 rounded-lg text-slate-700"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSavePermissions}
                className="px-4 py-1.5 text-xs font-semibold bg-emerald-700 text-white rounded-lg hover:bg-emerald-800"
              >
                Save Permissions
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Individual Donor/Recipient History Drawer/Modal */}
      {(historyLoading || historyData) && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-3xl w-full max-h-[85vh] flex flex-col shadow-xl">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-slate-900 capitalize">
                  Individual {historyData?.role || ''} History (Newest First)
                </h3>
                <p className="text-xs text-slate-500">
                  {historyData?.payload?.profile?.full_name} · {historyData?.payload?.profile?.email}
                </p>
              </div>
              <button type="button" onClick={() => setHistoryData(null)} className="p-1 text-slate-500 hover:text-slate-900">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 overflow-y-auto space-y-5 text-xs">
              {historyLoading ? (
                <div className="text-center text-slate-500 py-8">Loading individual history...</div>
              ) : historyData?.role === 'donor' ? (
                <>
                  <div>
                    <h4 className="font-bold text-slate-900 mb-2">Donation History ({historyData.payload.donations?.length || 0})</h4>
                    {historyData.payload.donations?.length ? (
                      <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
                        {historyData.payload.donations.map((d: any) => (
                          <div key={d.id} className="p-3 flex items-center justify-between gap-2">
                            <div>
                              <div className="font-semibold text-slate-900">{d.food_name}</div>
                              <div className="text-slate-500">
                                {d.category_name} · {d.quantity} {d.unit} (rem {d.remaining_quantity}) · {d.status}
                              </div>
                            </div>
                            <span className="font-mono-tabular text-slate-400">{formatLocaleDate(d.created_at, i18n.language)}</span>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-slate-500">No donations submitted yet.</p>
                    )}
                  </div>
                  <div>
                    <h4 className="font-bold text-slate-900 mb-2">Transactions ({historyData.payload.transactions?.length || 0})</h4>
                    {historyData.payload.transactions?.length ? (
                      <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
                        {historyData.payload.transactions.map((t: any) => (
                          <div key={t.id} className="p-3 flex items-center justify-between gap-2">
                            <div>
                              <div className="font-mono-tabular font-semibold text-slate-900">{t.transaction_code} · {t.food_name}</div>
                              <div className="text-slate-500">{t.allocated_quantity} {t.unit} · {t.status} · {t.road_distance_km} km</div>
                            </div>
                            <span className="font-mono-tabular text-slate-400">{formatLocaleDate(t.created_at, i18n.language)}</span>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-slate-500">No linked transactions yet.</p>
                    )}
                  </div>
                </>
              ) : (
                <>
                  <div>
                    <h4 className="font-bold text-slate-900 mb-2">Received Food History ({historyData?.payload.received_food?.length || 0})</h4>
                    {historyData?.payload.received_food?.length ? (
                      <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
                        {historyData.payload.received_food.map((t: any) => (
                          <div key={t.id} className="p-3 flex items-center justify-between gap-2">
                            <div>
                              <div className="font-mono-tabular font-semibold text-slate-900">{t.transaction_code} · {t.food_name}</div>
                              <div className="text-slate-500">
                                From {t.donor_org || t.donor_name || 'Donor'} · {t.allocated_quantity} {t.unit} · {t.status}
                              </div>
                            </div>
                            <span className="font-mono-tabular text-slate-400">{formatLocaleDate(t.created_at, i18n.language)}</span>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-slate-500">No received food transactions yet.</p>
                    )}
                  </div>
                  <div>
                    <h4 className="font-bold text-slate-900 mb-2">Food Requests ({historyData?.payload.requests?.length || 0})</h4>
                    {historyData?.payload.requests?.length ? (
                      <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
                        {historyData.payload.requests.map((r: any) => (
                          <div key={r.id} className="p-3 flex items-center justify-between gap-2">
                            <div>
                              <div className="font-semibold text-slate-900">{r.food_name}</div>
                              <div className="text-slate-500">
                                {r.required_quantity} {r.unit} (fulfilled {r.fulfilled_quantity}) · {r.urgency} · {r.status}
                              </div>
                            </div>
                            <span className="font-mono-tabular text-slate-400">{formatLocaleDate(r.created_at, i18n.language)}</span>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-slate-500">No requests submitted yet.</p>
                    )}
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ============================================================================
// 2. AUDIT LOGS, PLATFORM SETTINGS & BACKUP SNAPSHOT (Admin Only)
// ============================================================================

export function AuditSettingsPanel() {
  const { refreshAuthStatus } = useAuth();
  const { i18n } = useTranslation();

  const [logs, setLogs] = useState<any[]>([]);
  const [settings, setSettings] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const loadAll = async () => {
    setLoading(true);
    setError('');
    try {
      const [auditRes, setRes] = await Promise.all([
        apiRequest<{ logs: any[] }>('/api/audit'),
        apiRequest('/api/admin/settings'),
      ]);
      setLogs(auditRes.logs || []);
      setSettings(setRes);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load audit logs and settings.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settings) return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const updated = await apiRequest('/api/admin/settings', {
        method: 'PUT',
        body: {
          greeting_ranges: settings.greeting_ranges,
          quantum_limits: settings.quantum_limits,
          data_retention_days: settings.data_retention_days,
        },
      });
      setSettings(updated);
      await refreshAuthStatus();
      setNotice('Platform settings saved and applied immediately.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to save platform settings.');
    } finally {
      setSaving(false);
    }
  };

  const handleDownloadSnapshot = () => {
    const snapshot = {
      exported_at: new Date().toISOString(),
      platform: 'FoodResQ 2.0',
      settings,
      recent_audit_entries: logs.slice(0, 100),
    };
    const blob = new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `foodresq_governance_snapshot_${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Audit Logs, Platform Settings &amp; Governance</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Immutable operational audit trail, configurable greeting schedules, Quantum Lab resource caps, and backup snapshots.
          </p>
        </div>
        <button
          type="button"
          onClick={handleDownloadSnapshot}
          disabled={!settings}
          className="px-3.5 py-2 text-xs font-semibold border border-slate-300 bg-white rounded-lg text-slate-800 hover:bg-slate-50 flex items-center gap-1.5"
        >
          <Download className="w-3.5 h-3.5" />
          Export Governance Snapshot (JSON)
        </button>
      </div>

      {error && <div className="p-3 text-xs text-red-800 bg-red-50 border border-red-200 rounded-lg">{error}</div>}
      {notice && <div className="p-3 text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg">{notice}</div>}

      {loading ? (
        <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-xs text-slate-500">
          Loading governance controls...
        </div>
      ) : (
        <>
          {settings && (
            <form onSubmit={handleSaveSettings} className="bg-white border border-slate-200 rounded-xl p-5 space-y-5 text-xs">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <Settings className="w-4 h-4 text-emerald-700" />
                  Platform Configuration
                </h3>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 font-semibold bg-emerald-700 text-white rounded-lg hover:bg-emerald-800 disabled:opacity-60"
                >
                  {saving ? 'Saving...' : 'Save Platform Settings'}
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                <div className="space-y-2.5">
                  <div className="font-bold text-slate-800">Dynamic Greeting Hour Boundaries (24h)</div>
                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <label className="block text-[11px] text-slate-500 mb-1">Morning</label>
                      <input
                        type="number"
                        min={0}
                        max={23}
                        value={settings.greeting_ranges?.morning_start ?? 5}
                        onChange={(e) =>
                          setSettings({
                            ...settings,
                            greeting_ranges: { ...settings.greeting_ranges, morning_start: Number(e.target.value) },
                          })
                        }
                        className="w-full border border-slate-300 rounded px-2 py-1.5 font-mono-tabular"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-500 mb-1">Afternoon</label>
                      <input
                        type="number"
                        min={0}
                        max={23}
                        value={settings.greeting_ranges?.afternoon_start ?? 12}
                        onChange={(e) =>
                          setSettings({
                            ...settings,
                            greeting_ranges: { ...settings.greeting_ranges, afternoon_start: Number(e.target.value) },
                          })
                        }
                        className="w-full border border-slate-300 rounded px-2 py-1.5 font-mono-tabular"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-500 mb-1">Evening</label>
                      <input
                        type="number"
                        min={0}
                        max={23}
                        value={settings.greeting_ranges?.evening_start ?? 17}
                        onChange={(e) =>
                          setSettings({
                            ...settings,
                            greeting_ranges: { ...settings.greeting_ranges, evening_start: Number(e.target.value) },
                          })
                        }
                        className="w-full border border-slate-300 rounded px-2 py-1.5 font-mono-tabular"
                      />
                    </div>
                  </div>
                </div>

                <div className="space-y-2.5">
                  <div className="font-bold text-slate-800">Quantum Lab Resource Caps</div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[11px] text-slate-500 mb-1">Max Qubits</label>
                      <input
                        type="number"
                        min={2}
                        max={14}
                        value={settings.quantum_limits?.max_qubits ?? 12}
                        onChange={(e) =>
                          setSettings({
                            ...settings,
                            quantum_limits: { ...settings.quantum_limits, max_qubits: Number(e.target.value) },
                          })
                        }
                        className="w-full border border-slate-300 rounded px-2 py-1.5 font-mono-tabular"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-500 mb-1">Max Depth (p)</label>
                      <input
                        type="number"
                        min={1}
                        max={6}
                        value={settings.quantum_limits?.max_depth ?? 4}
                        onChange={(e) =>
                          setSettings({
                            ...settings,
                            quantum_limits: { ...settings.quantum_limits, max_depth: Number(e.target.value) },
                          })
                        }
                        className="w-full border border-slate-300 rounded px-2 py-1.5 font-mono-tabular"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-500 mb-1">Max Shots</label>
                      <input
                        type="number"
                        min={64}
                        max={4096}
                        value={settings.quantum_limits?.max_shots ?? 2048}
                        onChange={(e) =>
                          setSettings({
                            ...settings,
                            quantum_limits: { ...settings.quantum_limits, max_shots: Number(e.target.value) },
                          })
                        }
                        className="w-full border border-slate-300 rounded px-2 py-1.5 font-mono-tabular"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-500 mb-1">Timeout (ms)</label>
                      <input
                        type="number"
                        min={1000}
                        max={30000}
                        value={settings.quantum_limits?.timeout_ms ?? 15000}
                        onChange={(e) =>
                          setSettings({
                            ...settings,
                            quantum_limits: { ...settings.quantum_limits, timeout_ms: Number(e.target.value) },
                          })
                        }
                        className="w-full border border-slate-300 rounded px-2 py-1.5 font-mono-tabular"
                      />
                    </div>
                  </div>
                </div>

                <div className="space-y-2.5">
                  <div className="font-bold text-slate-800">Retention &amp; Security Policy</div>
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">GPS Retention (days)</label>
                    <input
                      type="number"
                      min={1}
                      max={365}
                      value={settings.data_retention_days?.gps_days ?? 14}
                      onChange={(e) =>
                        setSettings({
                          ...settings,
                          data_retention_days: { ...settings.data_retention_days, gps_days: Number(e.target.value) },
                        })
                      }
                      className="w-full border border-slate-300 rounded px-2 py-1.5 font-mono-tabular"
                    />
                  </div>
                  <div className="text-[11px] text-slate-500 flex items-center gap-1.5 pt-1">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                    Single-Admin DB lock &amp; 25.0 km road-distance rule strictly enforced.
                  </div>
                </div>
              </div>
            </form>
          )}

          {/* Audit Trail Table */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Shield className="w-4 h-4 text-emerald-700" />
                System Audit Trail (Latest 100 Events)
              </h3>
              <span className="text-xs font-mono-tabular text-slate-500">{logs.length} event(s)</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 uppercase tracking-wider text-[11px]">
                  <tr>
                    <th className="px-4 py-2.5">Timestamp</th>
                    <th className="px-4 py-2.5">Role</th>
                    <th className="px-4 py-2.5">Action</th>
                    <th className="px-4 py-2.5">Target</th>
                    <th className="px-4 py-2.5">Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {logs.map((log) => (
                    <tr key={log.id} className="hover:bg-slate-50/60">
                      <td className="px-4 py-2.5 font-mono-tabular text-slate-500 whitespace-nowrap">
                        {formatLocaleDate(log.created_at, i18n.language)}
                      </td>
                      <td className="px-4 py-2.5 capitalize font-medium text-slate-700">{log.actor_role}</td>
                      <td className="px-4 py-2.5 font-mono-tabular font-semibold text-slate-900">{log.action}</td>
                      <td className="px-4 py-2.5 text-slate-600 font-mono-tabular">
                        {log.entity_type} · {String(log.entity_id || '').slice(0, 8)}
                      </td>
                      <td className="px-4 py-2.5 text-slate-500 max-w-md truncate font-mono-tabular">
                        {JSON.stringify(log.details || {})}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
