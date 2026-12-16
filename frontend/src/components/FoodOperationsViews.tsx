import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Check, Plus, RefreshCw, ShieldAlert, XCircle } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { formatLocaleDate } from '../i18n';
import { ApiError, apiRequest, generateIdempotencyKey } from '../lib/api';

const PRESET_HUBS = [
  { label: 'MG Road Central Hub', lat: 12.9756, lng: 77.6066 },
  { label: 'Indiranagar 100ft Rd', lat: 12.9784, lng: 77.6408 },
  { label: 'Shivajinagar Shelter', lat: 12.9857, lng: 77.6057 },
  { label: 'Koramangala 4th Block', lat: 12.9352, lng: 77.6245 },
  { label: 'Jayanagar 3rd Block', lat: 12.9299, lng: 77.5824 },
  { label: 'Devanahalli Outer Ring (>25km)', lat: 13.2473, lng: 77.7139 },
];

export function DonationsPanel({ onChanged }: { onChanged?: () => void }) {
  const { user } = useAuth();
  const { i18n } = useTranslation();
  const [donations, setDonations] = useState<any[]>([]);
  const [categories, setCategories] = useState<any[]>([]);
  const [statusFilter, setStatusFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [showForm, setShowForm] = useState<boolean>(() => {
    try {
      return window.sessionStorage.getItem('frq_donor_new_donation_open') === 'true';
    } catch {
      return false;
    }
  });

  const getDefaultDonationForm = () => ({
      food_name: '',
      category_id: 'cat-prepared',
      quantity: '45',
      unit: 'plates',
      preparation_date: new Date().toISOString().slice(0, 16),
      available_from: new Date().toISOString().slice(0, 16),
      expires_at: new Date(Date.now() + 10 * 3600 * 1000).toISOString().slice(0, 16),
      pickup_location: user?.donor_profile?.location || user?.location_name || PRESET_HUBS[0].label,
      landmark: '',
      latitude: user?.donor_profile?.latitude || user?.latitude || 12.9756,
      longitude: user?.donor_profile?.longitude || user?.longitude || 77.6066,
      storage_conditions: 'Hot hold (>60°C)',
      allergens: 'None declared',
      additional_info: '',
    });

  const [form, setForm] = useState(() => {
    const defaults = getDefaultDonationForm();
    try {
      const raw = window.sessionStorage.getItem('frq_donor_new_donation_draft');
      return raw ? { ...defaults, ...JSON.parse(raw) } : defaults;
    } catch {
      return defaults;
    }
  });

  useEffect(() => {
    try {
      window.sessionStorage.setItem('frq_donor_new_donation_open', String(showForm));
      window.sessionStorage.setItem('frq_donor_new_donation_draft', JSON.stringify(form));
    } catch {}
  }, [showForm, form]);

  const loadData = async () => {
    setLoading(true);
    try {
      const [dRes, cRes] = await Promise.all([
        apiRequest<{ donations: any[] }>(`/api/donations${statusFilter ? `?status=${statusFilter}` : ''}`),
        apiRequest<{ categories: any[] }>('/api/categories'),
      ]);
      setDonations(dRes.donations || []);
      setCategories(cRes.categories || []);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load donations.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [statusFilter]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    try {
      await apiRequest('/api/donations', {
        method: 'POST',
        idempotencyKey: generateIdempotencyKey('don'),
        body: {
          ...form,
          quantity: Number(form.quantity),
          latitude: Number(form.latitude),
          longitude: Number(form.longitude),
          preparation_date: new Date(form.preparation_date).toISOString(),
          available_from: new Date(form.available_from).toISOString(),
          expires_at: new Date(form.expires_at).toISOString(),
        },
      });
      setNotice('Donation submitted and added to traceable food inventory.');
      try {
        window.sessionStorage.removeItem('frq_donor_new_donation_draft');
        window.sessionStorage.setItem('frq_donor_new_donation_open', 'false');
      } catch {}
      setShowForm(false);
      setForm((prev: typeof form) => ({ ...prev, food_name: '', landmark: '', additional_info: '' }));
      await loadData();
      onChanged?.();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to submit donation.');
    }
  };

  const handleAction = async (id: string, action: string, reason?: string) => {
    setError('');
    setNotice('');
    try {
      await apiRequest(`/api/donations/${id}`, {
        method: 'PATCH',
        body: { action, reason },
      });
      setNotice(`Donation ${action} completed.`);
      await loadData();
      onChanged?.();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : `Failed to ${action} donation.`);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Donation Management</h2>
          <p className="text-sm text-slate-600 mt-0.5">
            {user?.role === 'donor'
              ? 'Submit surplus food batches, track remaining inventory, and manage pending donations (newest first).'
              : 'Monitor automatically matched donations or recall batches across authorized Donors.'}
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="text-xs font-medium bg-white border border-slate-300 rounded-lg px-3 py-2"
          >
            <option value="">All Statuses</option>
            <option value="pending">Pending</option>
            <option value="approved">Approved</option>
            <option value="partially_allocated">Partially Allocated</option>
            <option value="allocated">Allocated</option>
            <option value="completed">Completed</option>
            <option value="expired">Expired</option>
            <option value="recalled">Recalled</option>
            <option value="cancelled">Cancelled</option>
          </select>
          <button
            type="button"
            onClick={() => {
              const freshForm = getDefaultDonationForm();
              setForm(freshForm);
              try {
                window.sessionStorage.removeItem('frq_donor_new_donation_draft');
              } catch {}
              setError('');
              setNotice('New donation form cleared.');
              loadData();
              onChanged?.();
            }}
            title="Clear form and refresh donations"
            aria-label="Refresh donations"
            className="p-2.5 text-slate-600 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 active:bg-slate-100 transition-colors"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin text-emerald-700' : ''}`} />
          </button>
          {(user?.role === 'donor' || user?.role === 'admin') && (
            <button
              type="button"
              onClick={() => setShowForm((v) => !v)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              New Donation
            </button>
          )}
        </div>
      </div>

      {error && <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs font-medium text-red-700">{error}</div>}
      {notice && <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs font-medium text-emerald-800">{notice}</div>}

      {showForm && (
        <form onSubmit={handleCreate} className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="text-sm font-bold text-slate-900">Create Surplus Food Donation</div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Food Name *</label>
              <input
                type="text"
                required
                value={form.food_name}
                onChange={(e) => setForm({ ...form, food_name: e.target.value })}
                placeholder="e.g., Fresh Vegetable Biryani"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Category *</label>
              <select
                value={form.category_id}
                onChange={(e) => setForm({ ...form, category_id: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              >
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Quantity *</label>
                <input
                  type="number"
                  min="1"
                  step="0.5"
                  required
                  value={form.quantity}
                  onChange={(e) => setForm({ ...form, quantity: e.target.value })}
                  className="w-full px-3 py-2 text-sm font-mono-tabular border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Unit *</label>
                <select
                  value={form.unit}
                  onChange={(e) => setForm({ ...form, unit: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                >
                  <option value="plates">plates</option>
                  <option value="kilograms">kilograms</option>
                  <option value="pieces">pieces</option>
                </select>
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Preparation Date/Time</label>
              <input
                type="datetime-local"
                value={form.preparation_date}
                onChange={(e) => setForm({ ...form, preparation_date: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Available From</label>
              <input
                type="datetime-local"
                value={form.available_from}
                onChange={(e) => setForm({ ...form, available_from: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Expiry Date/Time *</label>
              <input
                type="datetime-local"
                required
                value={form.expires_at}
                onChange={(e) => setForm({ ...form, expires_at: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Pickup Location *</label>
              <input
                type="text"
                required
                value={form.pickup_location}
                onChange={(e) => setForm({ ...form, pickup_location: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Landmark</label>
              <input
                type="text"
                value={form.landmark}
                onChange={(e) => setForm({ ...form, landmark: e.target.value })}
                placeholder="e.g., Near Central Bus Stand Gate 2"
                className="w-full px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Storage Conditions</label>
              <input
                type="text"
                value={form.storage_conditions}
                onChange={(e) => setForm({ ...form, storage_conditions: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Allergens</label>
              <input
                type="text"
                value={form.allergens}
                onChange={(e) => setForm({ ...form, allergens: e.target.value })}
                placeholder="e.g., Dairy, Nuts, Gluten, or None"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 mb-1">Additional Notes</label>
              <input
                type="text"
                value={form.additional_info}
                onChange={(e) => setForm({ ...form, additional_info: e.target.value })}
                placeholder="Packaging notes, loading dock access, etc."
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
          </div>
          <div className="flex items-center gap-3 pt-2">
            <button type="submit" className="px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg">
              Submit Donation
            </button>
            <button type="button" onClick={() => setShowForm(false)} className="px-4 py-2 text-xs font-semibold text-slate-700 border border-slate-300 rounded-lg">
              Cancel
            </button>
          </div>
        </form>
      )}

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <th className="py-3 px-4">Food &amp; Traceability</th>
                <th className="py-3 px-4">Donor &amp; Location</th>
                <th className="py-3 px-4 text-right">Remaining / Total</th>
                <th className="py-3 px-4">Expires</th>
                <th className="py-3 px-4">Safety / Status</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr><td colSpan={6} className="py-8 text-center text-xs text-slate-500">Loading donations...</td></tr>
              ) : donations.length === 0 ? (
                <tr><td colSpan={6} className="py-10 text-center text-xs text-slate-500">No donations found. Create a donation or load a test scenario in Admin Overview.</td></tr>
              ) : (
                donations.map((d) => (
                  <tr key={d.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4">
                      <div className="font-semibold text-slate-900">{d.food_name}</div>
                      <div className="text-xs text-slate-500">
                        {d.category_name} · <span className="font-mono-tabular">{d.traceability_code}</span> · {d.storage_conditions}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600">
                      <div className="font-medium text-slate-800">{d.donor_org || d.donor_name || 'Donor'}</div>
                      <div>{d.pickup_location}</div>
                    </td>
                    <td className="py-3 px-4 text-right font-mono-tabular text-xs font-semibold text-slate-900">
                      {d.remaining_quantity} / {d.quantity} {d.unit}
                    </td>
                    <td className="py-3 px-4 text-xs font-mono-tabular text-slate-600">
                      {formatLocaleDate(d.expires_at, i18n.language)}
                    </td>
                    <td className="py-3 px-4 text-xs">
                      <span className={`font-semibold capitalize ${d.safety_status === 'eligible' ? 'text-emerald-700' : 'text-red-700'}`}>
                        {d.safety_status}
                      </span>
                      <span className="text-slate-300 mx-1.5">·</span>
                      <span className="capitalize text-slate-700">{String(d.status).replace('_', ' ')}</span>
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap space-x-2">

                      {(user?.role === 'admin' || user?.role === 'manager') && d.safety_status === 'eligible' && d.status !== 'cancelled' && (
                        <button
                          type="button"
                          onClick={() => handleAction(d.id, 'recall', 'Safety recall initiated by operations')}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-amber-800 border border-amber-200 hover:bg-amber-50 rounded-md"
                        >
                          <ShieldAlert className="w-3.5 h-3.5" /> Recall
                        </button>
                      )}
                      {d.status === 'pending' && user?.role === 'donor' && (
                        <button
                          type="button"
                          onClick={() => handleAction(d.id, 'cancel')}
                          className="px-2.5 py-1 text-xs font-semibold text-slate-600 border border-slate-300 hover:bg-slate-100 rounded-md"
                        >
                          Cancel
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

export function RequestsPanel({ onChanged }: { onChanged?: () => void }) {
  const { user } = useAuth();
  const { i18n } = useTranslation();
  const [requests, setRequests] = useState<any[]>([]);
  const [categories, setCategories] = useState<any[]>([]);
  const [statusFilter, setStatusFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [showForm, setShowForm] = useState<boolean>(() => {
    try {
      return window.sessionStorage.getItem('frq_recipient_new_request_open') === 'true';
    } catch {
      return false;
    }
  });

  const getDefaultRequestForm = () => ({
      food_name: '',
      category_id: 'cat-prepared',
      required_quantity: '40',
      unit: 'plates',
      required_by: new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 16),
      delivery_location: user?.recipient_profile?.location || user?.location_name || PRESET_HUBS[2].label,
      landmark: '',
      latitude: user?.recipient_profile?.latitude || user?.latitude || 12.9857,
      longitude: user?.recipient_profile?.longitude || user?.longitude || 77.6057,
      urgency: 'high',
      additional_info: '',
    });

  const [form, setForm] = useState(() => {
    const defaults = getDefaultRequestForm();
    try {
      const raw = window.sessionStorage.getItem('frq_recipient_new_request_draft');
      return raw ? { ...defaults, ...JSON.parse(raw) } : defaults;
    } catch {
      return defaults;
    }
  });

  useEffect(() => {
    try {
      window.sessionStorage.setItem('frq_recipient_new_request_open', String(showForm));
      window.sessionStorage.setItem('frq_recipient_new_request_draft', JSON.stringify(form));
    } catch {}
  }, [showForm, form]);

  const loadData = async () => {
    setLoading(true);
    try {
      const [rRes, cRes] = await Promise.all([
        apiRequest<{ requests: any[] }>(`/api/requests${statusFilter ? `?status=${statusFilter}` : ''}`),
        apiRequest<{ categories: any[] }>('/api/categories'),
      ]);
      setRequests(rRes.requests || []);
      setCategories(cRes.categories || []);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load requests.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [statusFilter]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    try {
      const trimmedLandmark = (form.landmark || '').trim();
      const formattedLocation = trimmedLandmark
        ? `${form.delivery_location} (Landmark: ${trimmedLandmark})`
        : form.delivery_location;
      await apiRequest('/api/requests', {
        method: 'POST',
        idempotencyKey: generateIdempotencyKey('req'),
        body: {
          ...form,
          delivery_location: formattedLocation,
          required_quantity: Number(form.required_quantity),
          latitude: Number(form.latitude),
          longitude: Number(form.longitude),
          required_by: new Date(form.required_by).toISOString(),
        },
      });
      setNotice('Food request submitted for smart matching and Quantum Lab allocation.');
      try {
        window.sessionStorage.removeItem('frq_recipient_new_request_draft');
        window.sessionStorage.setItem('frq_recipient_new_request_open', 'false');
      } catch {}
      setShowForm(false);
      setForm((prev: typeof form) => ({ ...prev, food_name: '', additional_info: '' }));
      await loadData();
      onChanged?.();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to create food request.');
    }
  };

  const handleAction = async (id: string, action: string) => {
    setError('');
    setNotice('');
    try {
      await apiRequest(`/api/requests/${id}`, { method: 'PATCH', body: { action } });
      setNotice(`Request ${action} completed.`);
      await loadData();
      onChanged?.();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Request action failed.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Food Request Management</h2>
          <p className="text-sm text-slate-600 mt-0.5">
            {user?.role === 'recipient'
              ? 'Submit prioritized food requests, monitor approval and allocation progress, and cancel eligible pending requests.'
              : 'Monitor recipient food requests and automatic quantum-classical allocations.'}
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="text-xs font-medium bg-white border border-slate-300 rounded-lg px-3 py-2"
          >
            <option value="">All Statuses</option>
            <option value="pending">Pending</option>
            <option value="approved">Approved</option>
            <option value="partially_allocated">Partially Allocated</option>
            <option value="allocated">Allocated</option>
            <option value="completed">Completed</option>
            <option value="rejected">Rejected</option>
            <option value="cancelled">Cancelled</option>
          </select>
          <button
            type="button"
            onClick={() => {
              const freshForm = getDefaultRequestForm();
              setForm(freshForm);
              try {
                window.sessionStorage.removeItem('frq_recipient_new_request_draft');
              } catch {}
              setError('');
              setNotice('New food request form cleared.');
              loadData();
              onChanged?.();
            }}
            title="Clear form and refresh requests"
            aria-label="Refresh requests"
            className="p-2.5 text-slate-600 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 active:bg-slate-100 transition-colors"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin text-emerald-700' : ''}`} />
          </button>
          {(user?.role === 'recipient' || user?.role === 'admin') && (
            <button
              type="button"
              onClick={() => setShowForm((v) => !v)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              New Food Request
            </button>
          )}
        </div>
      </div>

      {error && <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs font-medium text-red-700">{error}</div>}
      {notice && <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs font-medium text-emerald-800">{notice}</div>}

      {showForm && (
        <form onSubmit={handleCreate} className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="text-sm font-bold text-slate-900">Submit Food Request</div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Food Name / Need *</label>
              <input
                type="text"
                required
                value={form.food_name}
                onChange={(e) => setForm({ ...form, food_name: e.target.value })}
                placeholder="e.g., Dinner Meal Plates for Shelter"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Category *</label>
              <select
                value={form.category_id}
                onChange={(e) => setForm({ ...form, category_id: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              >
                {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Required Qty *</label>
                <input
                  type="number"
                  min="1"
                  required
                  value={form.required_quantity}
                  onChange={(e) => setForm({ ...form, required_quantity: e.target.value })}
                  className="w-full px-3 py-2 text-sm font-mono-tabular border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Unit *</label>
                <select
                  value={form.unit}
                  onChange={(e) => setForm({ ...form, unit: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                >
                  <option value="plates">plates</option>
                  <option value="kilograms">kilograms</option>
                  <option value="pieces">pieces</option>
                </select>
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Urgency / Priority *</label>
              <select
                value={form.urgency}
                onChange={(e) => setForm({ ...form, urgency: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              >
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
                <option value="critical">Critical</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Required Delivery Date *</label>
              <input
                type="datetime-local"
                required
                value={form.required_by}
                onChange={(e) => setForm({ ...form, required_by: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Delivery Location *</label>
              <input
                type="text"
                required
                value={form.delivery_location}
                onChange={(e) => setForm({ ...form, delivery_location: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Landmark</label>
              <input
                type="text"
                value={form.landmark}
                onChange={(e) => setForm({ ...form, landmark: e.target.value })}
                placeholder="Enter nearby landmark (e.g., Opposite Metro Station, Near Main Gate)"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 mb-1">Additional Details</label>
              <input
                type="text"
                value={form.additional_info}
                onChange={(e) => setForm({ ...form, additional_info: e.target.value })}
                placeholder="Dietary restrictions, receiving window, beneficiary notes"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
          </div>
          <div className="flex items-center gap-3 pt-2">
            <button type="submit" className="px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg">
              Submit Request
            </button>
            <button type="button" onClick={() => setShowForm(false)} className="px-4 py-2 text-xs font-semibold text-slate-700 border border-slate-300 rounded-lg">
              Cancel
            </button>
          </div>
        </form>
      )}

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <th className="py-3 px-4">Requested Food</th>
                <th className="py-3 px-4">Recipient &amp; Location</th>
                <th className="py-3 px-4 text-right">Fulfilled / Required</th>
                <th className="py-3 px-4">Urgency</th>
                <th className="py-3 px-4">Required By</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr><td colSpan={7} className="py-8 text-center text-xs text-slate-500">Loading requests...</td></tr>
              ) : requests.length === 0 ? (
                <tr><td colSpan={7} className="py-10 text-center text-xs text-slate-500">No food requests submitted yet.</td></tr>
              ) : (
                requests.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4">
                      <div className="font-semibold text-slate-900">{r.food_name}</div>
                      <div className="text-xs text-slate-500">{r.category_name}</div>
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600">
                      <div className="font-medium text-slate-800">{r.recipient_org || r.recipient_name || 'Recipient'}</div>
                      <div>{r.delivery_location}</div>
                    </td>
                    <td className="py-3 px-4 text-right font-mono-tabular text-xs font-semibold text-slate-900">
                      {r.fulfilled_quantity} / {r.required_quantity} {r.unit}
                    </td>
                    <td className="py-3 px-4 text-xs font-semibold capitalize">
                      <span className={r.urgency === 'critical' ? 'text-red-700' : r.urgency === 'high' ? 'text-amber-700' : 'text-slate-700'}>
                        {r.urgency}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-xs font-mono-tabular text-slate-600">
                      {formatLocaleDate(r.required_by, i18n.language)}
                    </td>
                    <td className="py-3 px-4 text-xs capitalize text-slate-700">
                      {String(r.status).replace('_', ' ')}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap space-x-2">
                      {(r.status === 'pending' || r.status === 'approved') && user?.role === 'recipient' && (
                        <button type="button" onClick={() => handleAction(r.id, 'cancel')} className="px-2.5 py-1 text-xs font-semibold text-slate-600 border border-slate-300 hover:bg-slate-100 rounded-md">
                          Cancel
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

export function InventorySafetyPanel() {
  const { i18n } = useTranslation();
  const [data, setData] = useState<{ items: any[]; expiry_alerts: any[]; adjustments: any[] }>({
    items: [],
    expiry_alerts: [],
    adjustments: [],
  });
  const [loading, setLoading] = useState(true);

  const load = async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{ items: any[]; expiry_alerts: any[]; adjustments: any[] }>('/api/inventory');
      setData(res);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold text-slate-900">Food Inventory, Traceability &amp; Expiry Safety</h2>
        <p className="text-sm text-slate-600 mt-0.5">
          Real-time inventory reconciliation across available, reserved, and allocated quantities. Expired or recalled batches are strictly blocked from allocation.
        </p>
      </div>

      {data.expiry_alerts.length > 0 && (
        <div className="p-4 bg-amber-50 border border-amber-200 rounded-xl flex items-start gap-3">
          <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
          <div className="text-xs text-amber-900">
            <div className="font-bold">Expiry Alerts ({data.expiry_alerts.length} batch(es) under 6 hours remaining)</div>
            <div className="mt-1 space-y-0.5">
              {data.expiry_alerts.map((a) => (
                <div key={a.inventory_id}>
                  <span className="font-mono-tabular font-semibold">{a.traceability_code}</span> — {a.food_name} ({a.hours_remaining}h remaining)
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <th className="py-3 px-4">Traceability &amp; Item</th>
                <th className="py-3 px-4">Storage &amp; Allergens</th>
                <th className="py-3 px-4 text-right">Available</th>
                <th className="py-3 px-4 text-right">Allocated</th>
                <th className="py-3 px-4 text-right">Total</th>
                <th className="py-3 px-4">Safety State</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr><td colSpan={6} className="py-8 text-center text-xs text-slate-500">Loading inventory...</td></tr>
              ) : data.items.length === 0 ? (
                <tr><td colSpan={6} className="py-8 text-center text-xs text-slate-500">No inventory batches recorded yet.</td></tr>
              ) : (
                data.items.map((it) => (
                  <tr key={it.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4">
                      <div className="font-semibold text-slate-900">{it.food_name}</div>
                      <div className="text-xs text-slate-500 font-mono-tabular">{it.traceability_code} · {it.category_name}</div>
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600">
                      <div>{it.storage_conditions}</div>
                      <div className="text-slate-400">Allergens: {it.allergens || 'None'}</div>
                    </td>
                    <td className="py-3 px-4 text-right font-mono-tabular text-xs font-semibold text-emerald-700">
                      {it.available_quantity} {it.unit}
                    </td>
                    <td className="py-3 px-4 text-right font-mono-tabular text-xs text-slate-700">
                      {it.allocated_quantity} {it.unit}
                    </td>
                    <td className="py-3 px-4 text-right font-mono-tabular text-xs text-slate-900">
                      {it.total_quantity} {it.unit}
                    </td>
                    <td className="py-3 px-4 text-xs">
                      <span className={`font-semibold capitalize ${it.expiry_state === 'safe' ? 'text-emerald-700' : it.expiry_state === 'expiring_soon' ? 'text-amber-700' : 'text-red-700'}`}>
                        {String(it.expiry_state).replace('_', ' ')}
                      </span>
                      <span className="text-slate-300 mx-1.5">·</span>
                      <span className="font-mono-tabular text-slate-500">{it.hours_to_expiry}h</span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Inventory Adjustment Ledger */}
      <div className="bg-white border border-slate-200 rounded-xl p-5">
        <h3 className="text-sm font-bold text-slate-900 mb-3">Inventory Adjustment History</h3>
        {data.adjustments.length === 0 ? (
          <p className="text-xs text-slate-500">No inventory adjustments recorded yet.</p>
        ) : (
          <div className="divide-y divide-slate-100 text-xs">
            {data.adjustments.slice(0, 12).map((adj) => (
              <div key={adj.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-mono-tabular font-semibold text-slate-800">{adj.traceability_code}</span>
                  <span className="text-slate-400 mx-1.5">·</span>
                  <span className="text-slate-700">{adj.food_name}</span>
                  <span className="text-slate-400 mx-1.5">—</span>
                  <span className="text-slate-600">{adj.reason}</span>
                </div>
                <div className="font-mono-tabular text-slate-500">
                  ΔAvail: {adj.delta_available > 0 ? `+${adj.delta_available}` : adj.delta_available} · {formatLocaleDate(adj.created_at, i18n.language)}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
