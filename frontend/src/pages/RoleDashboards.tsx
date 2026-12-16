import React, { useEffect, useState } from 'react';
import {
  Activity,
  BarChart3,
  Bot,
  Box,
  ClipboardList,
  Cpu,
  Database,
  LayoutDashboard,
  MapPin,
  MessageSquareHeart,
  PackageCheck,
  Route,
  Settings,
  ShieldAlert,
  TrendingUp,
  UserCircle,
  Users,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { ApiError, apiRequest } from '../lib/api';
import { DashboardLayout, type NavItem } from '../components/DashboardLayout';
import { DonationsPanel, InventorySafetyPanel, RequestsPanel } from '../components/FoodOperationsViews';
import { TransactionsVerificationPanel } from '../components/TransactionsVerificationPanel';
import { ForecastingXaiPanel } from '../components/ForecastingXaiPanel';
import { QuantumLabPanel, SmartMatchingPanel } from '../components/QuantumLabPanel';
import { MapTrackingPanel } from '../components/MapTrackingPanel';
import { AiVoiceAssistantPanel } from '../components/AiVoiceAssistantPanel';
import { FeedbackPanel, ProfileSettingsPanel, ReportsPanel } from '../components/ReportsFeedbackProfilePanels';
import { AuditSettingsPanel, UsersAndHistoryPanel } from '../components/AdminManagementPanels';

// ============================================================================
// SHARED METRIC CARD (Clean Swiss Data Typography — No Decorative Pills)
// ============================================================================

function MetricCard({ label, value, sub }: { label: string; value: string | number; sub?: string }) {
  return (
    <div className="bg-white border border-slate-200 rounded-xl p-4">
      <div className="text-xs font-medium text-slate-500">{label}</div>
      <div className="mt-1.5 text-2xl font-bold font-mono-tabular text-slate-900">{value}</div>
      {sub && <div className="mt-1 text-[11px] text-slate-500">{sub}</div>}
    </div>
  );
}

// ============================================================================
// 1. ADMIN DASHBOARD (/dashboard/admin)
// ============================================================================

const ADMIN_NAV: NavItem[] = [
  { id: 'overview', labelKey: 'nav.overview', icon: LayoutDashboard },
  { id: 'users', labelKey: 'nav.users', icon: Users },
  { id: 'donations', labelKey: 'nav.donations', icon: Box },
  { id: 'requests', labelKey: 'nav.requests', icon: ClipboardList },
  { id: 'inventory', labelKey: 'nav.inventory', icon: PackageCheck },
  { id: 'forecasting', labelKey: 'nav.forecasting', icon: TrendingUp },
  { id: 'matching', labelKey: 'nav.matching', icon: Route },
  { id: 'quantumLab', labelKey: 'nav.quantumLab', icon: Cpu },
  { id: 'transactions', labelKey: 'nav.transactions', icon: Activity },
  { id: 'maps', labelKey: 'nav.maps', icon: MapPin },
  { id: 'reports', labelKey: 'nav.reports', icon: BarChart3 },
  { id: 'assistant', labelKey: 'nav.assistant', icon: Bot },
  { id: 'feedback', labelKey: 'nav.feedback', icon: MessageSquareHeart },
  { id: 'audit', labelKey: 'nav.audit', icon: Settings },
  { id: 'profile', labelKey: 'nav.profile', icon: UserCircle },
];

function useSyncedTab(defaultTab = 'overview'): [string, (tab: string) => void] {
  const [activeTab, setActiveTabState] = useState<string>(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      return params.get('tab') || defaultTab;
    } catch {
      return defaultTab;
    }
  });

  const setActiveTab = (tab: string) => {
    setActiveTabState(tab);
    try {
      const url = new URL(window.location.href);
      if (tab === defaultTab) {
        url.searchParams.delete('tab');
      } else {
        url.searchParams.set('tab', tab);
      }
      window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
    } catch {
      // ignore history errors
    }
  };

  return [activeTab, setActiveTab];
}

export function AdminDashboard() {
  const [activeTab, setActiveTab] = useSyncedTab('overview');
  const [overview, setOverview] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [scenarioBusy, setScenarioBusy] = useState(false);
  const [scenarioNotice, setScenarioNotice] = useState('');
  const [error, setError] = useState('');

  const loadOverview = async () => {
    setLoading(true);
    try {
      const data = await apiRequest('/api/dashboard/overview');
      setOverview(data);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load Admin overview.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadOverview();
  }, [activeTab]);

  const handleLoadScenarioPack = async () => {
    setScenarioBusy(true);
    setError('');
    setScenarioNotice('');
    try {
      const res = await apiRequest<any>('/api/admin/scenario-pack', { method: 'POST', body: {} });
      setScenarioNotice(
        `${res.note} (${res.donations_created} donations, ${res.requests_created} requests added.)`,
      );
      await loadOverview();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not load evaluation scenario pack.');
    } finally {
      setScenarioBusy(false);
    }
  };

  return (
    <DashboardLayout
      roleTitle="Admin Control Center"
      navItems={ADMIN_NAV}
      activeTab={activeTab}
      onSelectTab={setActiveTab}
    >
      {activeTab === 'overview' && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="text-2xl font-bold text-slate-900">Platform Governance Overview</h1>
              <p className="text-xs text-slate-500 mt-0.5">
                Single-Admin control plane · Live metrics computed directly from persisted relational tables.
              </p>
            </div>
            <button
              type="button"
              onClick={handleLoadScenarioPack}
              disabled={scenarioBusy}
              className="px-3.5 py-2 text-xs font-semibold border border-emerald-700 text-emerald-800 bg-emerald-50 hover:bg-emerald-100 rounded-lg flex items-center gap-1.5 disabled:opacity-60"
            >
              <Database className="w-3.5 h-3.5" />
              {scenarioBusy ? 'Loading Test Scenario...' : 'Load Optional Evaluation Scenario Pack'}
            </button>
          </div>

          {error && <div className="p-3 text-xs text-red-800 bg-red-50 border border-red-200 rounded-lg">{error}</div>}
          {scenarioNotice && (
            <div className="p-3.5 text-xs text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-lg">
              {scenarioNotice}
            </div>
          )}

          {loading || !overview ? (
            <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-xs text-slate-500">
              Loading platform metrics...
            </div>
          ) : (
            <>
              <div>
                <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-3">
                  Registered Accounts &amp; Approvals
                </h2>
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4">
                  <MetricCard label="Total Users" value={overview.users?.total ?? 0} />
                  <MetricCard label="Admins" value={overview.users?.admins ?? 0} sub="Singleton lock (max 1)" />
                  <MetricCard
                    label="Managers"
                    value={overview.users?.managers ?? 0}
                    sub={`${overview.users?.pending_managers ?? 0} pending approval`}
                  />
                  <MetricCard label="Donors" value={overview.users?.donors ?? 0} />
                  <MetricCard label="Recipients" value={overview.users?.recipients ?? 0} />
                  <MetricCard
                    label="Est. Waste Prevented"
                    value={`${overview.operations?.estimated_waste_prevented_kg ?? 0} kg`}
                    sub="Based on allocated food"
                  />
                </div>
              </div>

              <div>
                <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-3">
                  Food Redistribution &amp; Transaction Operations
                </h2>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                  <MetricCard
                    label="Total Donations"
                    value={overview.operations?.total_donations ?? 0}
                    sub={`${overview.operations?.total_donated_quantity ?? 0} total units`}
                  />
                  <MetricCard
                    label="Total Food Requests"
                    value={overview.operations?.total_requests ?? 0}
                    sub={`${overview.operations?.total_requested_quantity ?? 0} requested units`}
                  />
                  <MetricCard
                    label="Total Allocated Food"
                    value={overview.operations?.total_allocated_food ?? 0}
                    sub="Committed non-cancelled"
                  />
                  <MetricCard
                    label="Completed Transactions"
                    value={overview.operations?.completed_transactions ?? 0}
                    sub={`${overview.operations?.pending_transactions ?? 0} active · ${overview.operations?.cancelled_transactions ?? 0} cancelled · ${overview.operations?.failed_transactions ?? 0} failed/disputed`}
                  />
                </div>
              </div>

              {/* Quick Operational Launchpad */}
              <div className="bg-white border border-slate-200 rounded-xl p-5">
                <h3 className="text-sm font-bold text-slate-900 mb-3">Quick Governance Actions</h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                  {[
                    { tab: 'users', title: 'Review Managers & Users', desc: 'Approve pending Managers, edit permissions, view histories.' },
                    { tab: 'forecasting', title: 'Train ML + Exact SHAP', desc: 'Run 5-model chronological forecasting with exact SHAP.' },
                    { tab: 'quantumLab', title: 'Run Quantum Lab (QAOA)', desc: 'Benchmark Greedy/LP/MIP vs QAOA simulation and commit.' },
                    { tab: 'transactions', title: 'Audit Transactions & OTP', desc: 'Monitor statuses, pickup schedules, and disputes.' },
                  ].map((q) => (
                    <button
                      key={q.tab}
                      type="button"
                      onClick={() => setActiveTab(q.tab)}
                      className="p-3.5 text-left border border-slate-200 rounded-lg hover:border-emerald-600 hover:bg-emerald-50/40 transition-colors"
                    >
                      <div className="font-bold text-slate-900">{q.title}</div>
                      <div className="text-slate-500 mt-1 leading-relaxed">{q.desc}</div>
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {activeTab === 'users' && <UsersAndHistoryPanel />}
      {activeTab === 'donations' && <DonationsPanel onChanged={loadOverview} />}
      {activeTab === 'requests' && <RequestsPanel onChanged={loadOverview} />}
      {activeTab === 'inventory' && <InventorySafetyPanel />}
      {activeTab === 'forecasting' && <ForecastingXaiPanel />}
      {activeTab === 'matching' && <SmartMatchingPanel />}
      {activeTab === 'quantumLab' && <QuantumLabPanel onCommitted={loadOverview} />}
      {activeTab === 'transactions' && <TransactionsVerificationPanel />}
      {activeTab === 'maps' && <MapTrackingPanel />}
      {activeTab === 'reports' && <ReportsPanel />}
      {activeTab === 'assistant' && <AiVoiceAssistantPanel />}
      {activeTab === 'feedback' && <FeedbackPanel />}
      {activeTab === 'audit' && <AuditSettingsPanel />}
      {activeTab === 'profile' && <ProfileSettingsPanel />}
    </DashboardLayout>
  );
}

// ============================================================================
// 2. MANAGER DASHBOARD (/dashboard/manager)
// ============================================================================

const MANAGER_NAV: NavItem[] = [
  { id: 'overview', labelKey: 'nav.overview', icon: LayoutDashboard },
  { id: 'users', labelKey: 'nav.users', icon: Users },
  { id: 'donations', labelKey: 'nav.donations', icon: Box },
  { id: 'requests', labelKey: 'nav.requests', icon: ClipboardList },
  { id: 'inventory', labelKey: 'nav.inventory', icon: PackageCheck },
  { id: 'forecasting', labelKey: 'nav.forecasting', icon: TrendingUp },
  { id: 'matching', labelKey: 'nav.matching', icon: Route },
  { id: 'quantumLab', labelKey: 'nav.quantumLab', icon: Cpu },
  { id: 'transactions', labelKey: 'nav.transactions', icon: Activity },
  { id: 'maps', labelKey: 'nav.maps', icon: MapPin },
  { id: 'reports', labelKey: 'nav.reports', icon: BarChart3 },
  { id: 'assistant', labelKey: 'nav.assistant', icon: Bot },
  { id: 'feedback', labelKey: 'nav.feedback', icon: MessageSquareHeart },
  { id: 'profile', labelKey: 'nav.profile', icon: UserCircle },
];

export function ManagerDashboard() {
  const { user, refreshProfile } = useAuth();
  const [activeTab, setActiveTab] = useSyncedTab('overview');
  const [overview, setOverview] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [checkingApproval, setCheckingApproval] = useState(false);
  const [approvalBanner, setApprovalBanner] = useState<{
    status: "approved" | "rejected" | "pending";
    message: string;
    checkedAt: string;
  } | null>(null);

  const isPendingOrRejected = user?.account_status !== 'active';

  const loadOverview = async () => {
    setLoading(true);
    try {
      const data = await apiRequest('/api/dashboard/overview');
      setOverview(data);
    } catch {
      // handled via status check
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!isPendingOrRejected) {
      loadOverview();
    } else {
      setLoading(false);
    }
  }, [activeTab, isPendingOrRejected]);

  const effectiveNav = isPendingOrRejected
    ? MANAGER_NAV.filter((n) => n.id === 'overview' || n.id === 'profile')
    : MANAGER_NAV;

  return (
    <DashboardLayout
      roleTitle="Manager Operations"
      navItems={effectiveNav}
      activeTab={activeTab}
      onSelectTab={setActiveTab}
    >
      {isPendingOrRejected && activeTab !== 'profile' ? (
        <div className="max-w-xl mx-auto mt-10 bg-white border border-amber-300 rounded-xl p-6 space-y-4">
          <div className="flex items-center gap-3">
            <ShieldAlert className="w-6 h-6 text-amber-700 shrink-0" />
            <div>
              <h1 className="text-lg font-bold text-slate-900">
                Manager Account {user?.account_status === 'rejected' ? 'Rejected' : 'Pending Admin Approval'}
              </h1>
              <p className="text-xs text-slate-600 mt-0.5">
                Status: <span className="font-mono-tabular font-semibold">{user?.account_status}</span>
              </p>
            </div>
          </div>
          <p className="text-xs text-slate-700 leading-relaxed">
            {user?.account_status === 'rejected'
              ? `Your Manager registration was declined by the Platform Admin. ${
                  user?.manager_profile?.rejection_reason ? `Notes: ${user.manager_profile.rejection_reason}` : ''
                }`
              : 'All Manager accounts require explicit Admin review and permission assignment before accessing operational donations, requests, matching, Quantum Lab, or reports.'}
          </p>
          <div className="flex items-center gap-3 pt-2">
            <button
              type="button"
              disabled={checkingApproval}
              onClick={async () => {
                setCheckingApproval(true);
                try {
                  const latest = await apiRequest<any>('/api/profiles/me');
                  await refreshProfile();
                  const checkedAt = new Date().toLocaleTimeString();
                  if (latest?.account_status === 'active') {
                    setApprovalBanner({
                      status: 'approved',
                      message: 'Approved — Your Manager account has been approved by the Admin.',
                      checkedAt,
                    });
                  } else if (latest?.account_status === 'rejected') {
                    const notes = latest?.manager_profile?.rejection_reason;
                    setApprovalBanner({
                      status: 'rejected',
                      message: `Rejected — Your Manager registration was declined by the Admin.${notes ? ` Reason: ${notes}` : ''}`,
                      checkedAt,
                    });
                  } else {
                    setApprovalBanner({
                      status: 'pending',
                      message: 'Pending — Your Manager registration is still awaiting Platform Admin review.',
                      checkedAt,
                    });
                  }
                } finally {
                  setCheckingApproval(false);
                }
              }}
              className="px-4 py-2 text-xs font-semibold bg-emerald-700 text-white rounded-lg hover:bg-emerald-800 disabled:opacity-50"
            >
              {checkingApproval ? 'Checking Status...' : 'Check Approval Status'}
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('profile')}
              className="px-4 py-2 text-xs font-semibold border border-slate-300 rounded-lg text-slate-700 hover:bg-slate-50"
            >
              View Account Profile
            </button>
          </div>
          {approvalBanner && (
            <div
              className={`p-3 rounded-lg border text-xs font-medium flex items-center justify-between gap-2 ${
                approvalBanner.status === 'approved'
                  ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                  : approvalBanner.status === 'rejected'
                  ? 'bg-red-50 border-red-300 text-red-900'
                  : 'bg-amber-50 border-amber-300 text-amber-900'
              }`}
            >
              <span>{approvalBanner.message}</span>
              <span className="text-[11px] opacity-75 shrink-0">Checked {approvalBanner.checkedAt}</span>
            </div>
          )}
        </div>
      ) : (
        <>
          {approvalBanner?.status === 'approved' && (
            <div className="mb-4 p-3 rounded-lg border bg-emerald-50 border-emerald-300 text-emerald-900 text-xs font-medium flex items-center justify-between gap-2">
              <span>{approvalBanner.message}</span>
              <button
                type="button"
                onClick={() => setApprovalBanner(null)}
                className="text-[11px] underline opacity-80 hover:opacity-100"
              >
                Dismiss
              </button>
            </div>
          )}
          {activeTab === 'overview' && (
            <div className="space-y-6">
              <div>
                <h1 className="text-2xl font-bold text-slate-900">Operations Manager Dashboard</h1>
                <p className="text-xs text-slate-500 mt-0.5">
                  Coordinate donations, recipient requests, 25 km smart matching, Quantum Lab allocations, and handovers within Admin-configured permissions.
                </p>
              </div>

              {loading || !overview ? (
                <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-xs text-slate-500">
                  Loading operational metrics...
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                    <MetricCard
                      label="Donations Logged"
                      value={overview.operations?.total_donations ?? 0}
                      sub={`${overview.operations?.total_donated_quantity ?? 0} units`}
                    />
                    <MetricCard
                      label="Recipient Requests"
                      value={overview.operations?.total_requests ?? 0}
                      sub={`${overview.operations?.total_requested_quantity ?? 0} requested`}
                    />
                    <MetricCard
                      label="Allocated Food"
                      value={overview.operations?.total_allocated_food ?? 0}
                      sub={`${overview.operations?.completed_transactions ?? 0} completed`}
                    />
                    <MetricCard
                      label="Active / Pending Tx"
                      value={overview.operations?.pending_transactions ?? 0}
                      sub={`${overview.users?.donors ?? 0} donors · ${overview.users?.recipients ?? 0} recipients`}
                    />
                  </div>

                  {/* Active Admin-Configured Permissions Summary */}
                  <div className="bg-white border border-slate-200 rounded-xl p-5">
                    <h2 className="text-sm font-bold text-slate-900 mb-2">Your Active Operational Permissions</h2>
                    <p className="text-xs text-slate-500 mb-3">
                      Configured by the Platform Admin (Managers cannot modify Admin settings, promote Admins, or view recipient 4-digit OTP codes).
                    </p>
                    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2 text-xs">
                      {Object.entries(user?.permissions || {}).map(([k, enabled]) => (
                        <div
                          key={k}
                          className={`px-3 py-2 rounded-lg border ${
                            enabled
                              ? 'bg-emerald-50/60 border-emerald-200 text-emerald-900'
                              : 'bg-slate-50 border-slate-200 text-slate-400'
                          }`}
                        >
                          <div className="font-medium capitalize">{k.replace(/_/g, ' ')}</div>
                          <div className="text-[11px] font-mono-tabular">{enabled ? 'Enabled' : 'Restricted'}</div>
                        </div>
                      ))}
                    </div>
                  </div>
                </>
              )}
            </div>
          )}

          {activeTab === 'users' && <UsersAndHistoryPanel />}
          {activeTab === 'donations' && <DonationsPanel onChanged={loadOverview} />}
          {activeTab === 'requests' && <RequestsPanel onChanged={loadOverview} />}
          {activeTab === 'inventory' && <InventorySafetyPanel />}
          {activeTab === 'forecasting' && <ForecastingXaiPanel />}
          {activeTab === 'matching' && <SmartMatchingPanel />}
          {activeTab === 'quantumLab' && <QuantumLabPanel onCommitted={loadOverview} />}
          {activeTab === 'transactions' && <TransactionsVerificationPanel />}
          {activeTab === 'maps' && <MapTrackingPanel />}
          {activeTab === 'reports' && <ReportsPanel />}
          {activeTab === 'assistant' && <AiVoiceAssistantPanel />}
          {activeTab === 'feedback' && <FeedbackPanel />}
          {activeTab === 'profile' && <ProfileSettingsPanel />}
        </>
      )}
    </DashboardLayout>
  );
}

// ============================================================================
// 3. DONOR DASHBOARD (/dashboard/donor)
// ============================================================================

const DONOR_NAV: NavItem[] = [
  { id: 'overview', labelKey: 'nav.overview', icon: LayoutDashboard },
  { id: 'donations', labelKey: 'nav.donations', icon: Box },
  { id: 'inventory', labelKey: 'nav.inventory', icon: PackageCheck },
  { id: 'transactions', labelKey: 'nav.transactions', icon: Activity },
  { id: 'maps', labelKey: 'nav.maps', icon: MapPin },
  { id: 'assistant', labelKey: 'nav.assistant', icon: Bot },
  { id: 'feedback', labelKey: 'nav.feedback', icon: MessageSquareHeart },
  { id: 'profile', labelKey: 'nav.profile', icon: UserCircle },
];

export function DonorDashboard() {
  const { user } = useAuth();
  const [activeTab, setActiveTab] = useSyncedTab('overview');
  const [overview, setOverview] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);

  const loadOverview = async () => {
    setLoading(true);
    try {
      const data = await apiRequest('/api/dashboard/overview');
      setOverview(data);
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadOverview();
  }, [activeTab]);

  return (
    <DashboardLayout
      roleTitle="Donor Workspace"
      navItems={DONOR_NAV}
      activeTab={activeTab}
      onSelectTab={setActiveTab}
    >
      {activeTab === 'overview' && (
        <div className="space-y-6">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">
              {user?.donor_profile?.organization_name || user?.full_name} — Donor Dashboard
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Submit surplus food batches, track expiry &amp; traceability, schedule pickups, and verify Recipient 4-digit handover codes.
            </p>
          </div>

          {loading || !overview ? (
            <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-xs text-slate-500">
              Loading your donation summary...
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4">
                <MetricCard label="My Donations" value={overview.donations_count ?? 0} />
                <MetricCard label="Total Donated Qty" value={overview.total_donated_qty ?? 0} />
                <MetricCard label="Remaining Available" value={overview.remaining_available_qty ?? 0} />
                <MetricCard label="Allocated Qty" value={overview.allocated_qty ?? 0} />
                <MetricCard label="Transactions" value={overview.transactions_count ?? 0} />
                <MetricCard label="Completed Handovers" value={overview.completed_handovers ?? 0} />
              </div>

              <div className="bg-white border border-slate-200 rounded-xl p-5 grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
                <button
                  type="button"
                  onClick={() => setActiveTab('donations')}
                  className="p-4 text-left border border-slate-200 rounded-lg hover:border-emerald-600 hover:bg-emerald-50/40"
                >
                  <div className="font-bold text-slate-900">Submit New Surplus Batch</div>
                  <div className="text-slate-500 mt-1">
                    Declare quantity, expiry window, storage conditions, and allergens for safe allocation.
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('transactions')}
                  className="p-4 text-left border border-slate-200 rounded-lg hover:border-emerald-600 hover:bg-emerald-50/40"
                >
                  <div className="font-bold text-slate-900">Verify Recipient Handover Code</div>
                  <div className="text-slate-500 mt-1">
                    Enter the Recipient&apos;s private 4-digit code at handover to complete the transaction securely.
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('maps')}
                  className="p-4 text-left border border-slate-200 rounded-lg hover:border-emerald-600 hover:bg-emerald-50/40"
                >
                  <div className="font-bold text-slate-900">Pickup Routes &amp; Live GPS</div>
                  <div className="text-slate-500 mt-1">
                    View verified ≤ 25 km road routes and share live device location during active deliveries.
                  </div>
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {activeTab === 'donations' && <DonationsPanel onChanged={loadOverview} />}
      {activeTab === 'inventory' && <InventorySafetyPanel />}
      {activeTab === 'transactions' && <TransactionsVerificationPanel />}
      {activeTab === 'maps' && <MapTrackingPanel />}
      {activeTab === 'assistant' && <AiVoiceAssistantPanel />}
      {activeTab === 'feedback' && <FeedbackPanel />}
      {activeTab === 'profile' && <ProfileSettingsPanel />}
    </DashboardLayout>
  );
}

// ============================================================================
// 4. RECIPIENT DASHBOARD (/dashboard/recipient)
// ============================================================================

const RECIPIENT_NAV: NavItem[] = [
  { id: 'overview', labelKey: 'nav.overview', icon: LayoutDashboard },
  { id: 'requests', labelKey: 'nav.requests', icon: ClipboardList },
  { id: 'transactions', labelKey: 'nav.transactions', icon: Activity },
  { id: 'maps', labelKey: 'nav.maps', icon: MapPin },
  { id: 'assistant', labelKey: 'nav.assistant', icon: Bot },
  { id: 'feedback', labelKey: 'nav.feedback', icon: MessageSquareHeart },
  { id: 'profile', labelKey: 'nav.profile', icon: UserCircle },
];

export function RecipientDashboard() {
  const { user } = useAuth();
  const [activeTab, setActiveTab] = useSyncedTab('overview');
  const [overview, setOverview] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);

  const loadOverview = async () => {
    setLoading(true);
    try {
      const data = await apiRequest('/api/dashboard/overview');
      setOverview(data);
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadOverview();
  }, [activeTab]);

  return (
    <DashboardLayout
      roleTitle="Recipient Workspace"
      navItems={RECIPIENT_NAV}
      activeTab={activeTab}
      onSelectTab={setActiveTab}
    >
      {activeTab === 'overview' && (
        <div className="space-y-6">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">
              {user?.recipient_profile?.organization_name || user?.full_name} — Recipient Dashboard
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Request food allocations by urgency, view your private 4-digit verification codes, and track incoming deliveries.
            </p>
          </div>

          {loading || !overview ? (
            <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-xs text-slate-500">
              Loading your recipient summary...
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4">
                <MetricCard label="My Requests" value={overview.requests_count ?? 0} />
                <MetricCard label="Total Requested" value={overview.total_requested_qty ?? 0} />
                <MetricCard label="Total Fulfilled" value={overview.total_fulfilled_qty ?? 0} />
                <MetricCard label="Allocated Qty" value={overview.allocated_qty ?? 0} />
                <MetricCard label="Transactions" value={overview.transactions_count ?? 0} />
                <MetricCard label="Completed Deliveries" value={overview.completed_deliveries ?? 0} />
              </div>

              <div className="bg-white border border-slate-200 rounded-xl p-5 grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
                <button
                  type="button"
                  onClick={() => setActiveTab('requests')}
                  className="p-4 text-left border border-slate-200 rounded-lg hover:border-emerald-600 hover:bg-emerald-50/40"
                >
                  <div className="font-bold text-slate-900">Submit New Food Request</div>
                  <div className="text-slate-500 mt-1">
                    Specify food category, quantity, urgency level, and required-by deadline.
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('transactions')}
                  className="p-4 text-left border border-slate-200 rounded-lg hover:border-emerald-600 hover:bg-emerald-50/40"
                >
                  <div className="font-bold text-slate-900">Reveal My Private 4-Digit Handover Code</div>
                  <div className="text-slate-500 mt-1">
                    Only you can view your single-use 4-digit code. Share it with the Donor strictly upon physical handover.
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('maps')}
                  className="p-4 text-left border border-slate-200 rounded-lg hover:border-emerald-600 hover:bg-emerald-50/40"
                >
                  <div className="font-bold text-slate-900">Track Delivery &amp; Road Route</div>
                  <div className="text-slate-500 mt-1">
                    Inspect the static road-routed path or live GPS coordinates shared during active transit.
                  </div>
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {activeTab === 'requests' && <RequestsPanel onChanged={loadOverview} />}
      {activeTab === 'transactions' && <TransactionsVerificationPanel />}
      {activeTab === 'maps' && <MapTrackingPanel />}
      {activeTab === 'assistant' && <AiVoiceAssistantPanel />}
      {activeTab === 'feedback' && <FeedbackPanel />}
      {activeTab === 'profile' && <ProfileSettingsPanel />}
    </DashboardLayout>
  );
}
