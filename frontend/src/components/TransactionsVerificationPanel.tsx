import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertCircle, CheckCircle2, Eye, KeyRound, RefreshCw, ShieldAlert, Truck } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { formatLocaleDate } from '../i18n';
import { ApiError, apiRequest } from '../lib/api';

export function TransactionsVerificationPanel() {
  const { user } = useAuth();
  const { i18n } = useTranslation();
  const [txs, setTxs] = useState<any[]>([]);
  const [disputes, setDisputes] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Recipient-only revealed codes (keyed by tx.id, held strictly in component state)
  const [revealedCodes, setRevealedCodes] = useState<Record<string, { code: string | null; expires_at?: string; message?: string }>>({});
  // Donor handover input per tx.id
  const [donorCodeInputs, setDonorCodeInputs] = useState<Record<string, string>>({});
  // Pickup scheduling modal/inline inputs
  const [pickupDriver, setPickupDriver] = useState('');
  const [pickupVehicle, setPickupVehicle] = useState('');
  const [activePickupTx, setActivePickupTx] = useState<string | null>(null);
  // Dispute form
  const [disputeTx, setDisputeTx] = useState<string | null>(null);
  const [disputeReason, setDisputeReason] = useState('');

  const load = async () => {
    setLoading(true);
    try {
      const [tRes, dRes] = await Promise.all([
        apiRequest<{ transactions: any[] }>('/api/transactions'),
        apiRequest<{ disputes: any[] }>('/api/disputes'),
      ]);
      setTxs(tRes.transactions || []);
      setDisputes(dRes.disputes || []);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load transactions.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const handleRevealCode = async (txId: string) => {
    setError('');
    try {
      const res = await apiRequest<{ code: string | null; expires_at: string; message?: string }>(
        `/api/verifications/${txId}/recipient-code`,
      );
      setRevealedCodes((prev) => ({ ...prev, [txId]: res }));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to retrieve verification code.');
    }
  };

  const handleDonorVerify = async (txId: string) => {
    setError('');
    setNotice('');
    const code = (donorCodeInputs[txId] || '').trim();
    if (!/^\d{4}$/.test(code)) {
      setError('Enter the exact 4-digit numeric code provided verbally by the Recipient.');
      return;
    }
    try {
      const res = await apiRequest<{ transaction_code: string; status: string }>(
        `/api/verifications/${txId}/verify`,
        { method: 'POST', body: { code } },
      );
      setNotice(`Handover verified! Transaction ${res.transaction_code} is now ${res.status}.`);
      setDonorCodeInputs((prev) => ({ ...prev, [txId]: '' }));
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Verification failed.');
      await load();
    }
  };

  const handleTransition = async (txId: string, status: string, notes = '') => {
    setError('');
    setNotice('');
    try {
      const res = await apiRequest<{ status: string; inventory_restored?: boolean }>(
        `/api/transactions/${txId}/status`,
        { method: 'POST', body: { status, notes } },
      );
      setNotice(
        `Transaction updated to ${res.status}.` +
          (status === 'Cancelled'
            ? res.inventory_restored
              ? ' Unpicked eligible inventory was safely restored.'
              : ' Inventory was NOT blindly restored (food already picked up or ineligible).'
            : ''),
      );
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Status update failed.');
    }
  };

  const handleSchedulePickup = async (txId: string, missed = false) => {
    setError('');
    setNotice('');
    try {
      await apiRequest(`/api/delivery/${txId}/pickup`, {
        method: 'POST',
        body: {
          driver_name: pickupDriver || 'Assigned Courier',
          vehicle_info: pickupVehicle || 'Cold-Chain Van',
          mark_missed_pickup: missed,
          notes: missed ? 'Missed pickup logged by operations' : 'Pickup confirmed',
        },
      });
      setNotice(missed ? 'Missed pickup logged and notified.' : 'Pickup scheduled and driver assigned.');
      setActivePickupTx(null);
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Pickup update failed.');
    }
  };

  const handleRegenerateCode = async (txId: string) => {
    setError('');
    setNotice('');
    try {
      await apiRequest(`/api/verifications/${txId}/regenerate`, { method: 'POST', body: {} });
      setNotice('New 4-digit verification code generated (visible solely to the assigned Recipient).');
      setRevealedCodes((prev) => {
        const next = { ...prev };
        delete next[txId];
        return next;
      });
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Code regeneration failed.');
    }
  };

  const handleRaiseDispute = async (txId: string) => {
    if (!disputeReason.trim()) return;
    setError('');
    try {
      await apiRequest(`/api/transactions/${txId}/disputes`, {
        method: 'POST',
        body: { reason: disputeReason, details: 'Submitted from transaction dashboard' },
      });
      setNotice('Dispute logged and transaction placed under review.');
      setDisputeTx(null);
      setDisputeReason('');
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to submit dispute.');
    }
  };

  const handleResolveDispute = async (disputeId: string, status: string) => {
    setError('');
    try {
      await apiRequest(`/api/disputes/${disputeId}/resolve`, {
        method: 'POST',
        body: { status, resolution_notes: `Marked ${status} by ${user?.role}` },
      });
      setNotice(`Dispute marked ${status}.`);
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to resolve dispute.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Transactions &amp; Four-Digit Handover Verification</h2>
          <p className="text-sm text-slate-600 mt-0.5">
            {user?.role === 'recipient'
              ? 'Only you can view your private 4-digit handover code. Share it verbally with the Donor at physical food delivery.'
              : user?.role === 'donor'
                ? 'You never see the Recipient’s code beforehand. Enter the 4-digit code given by the Recipient at handover.'
                : 'Monitor committed transactions, pickup scheduling, delivery progress, smart rollbacks, and disputes.'}
          </p>
        </div>
        <button
          type="button"
          onClick={load}
          className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
        >
          <RefreshCw className="w-3.5 h-3.5" /> Refresh
        </button>
      </div>

      {error && (
        <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs font-medium text-red-700 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {notice && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs font-medium text-emerald-800 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {loading ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-xs text-slate-500">
          Loading authorized transactions...
        </div>
      ) : txs.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-600">
          No committed transactions yet. Transactions and 4-digit verification codes are generated strictly after a validated Quantum Lab allocation is committed.
        </div>
      ) : (
        <div className="space-y-4">
          {txs.map((tx) => {
            const revealed = revealedCodes[tx.id];
            const isTerminal = ['Completed', 'Cancelled', 'Rejected', 'Expired'].includes(tx.status);

            return (
              <div key={tx.id} className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                      <span className="font-mono-tabular font-bold text-slate-900 text-sm">{tx.transaction_code}</span>
                      <span>·</span>
                      <span className="font-semibold text-emerald-700">{tx.status}</span>
                      <span>·</span>
                      <span>Method: {tx.allocation_method}</span>
                      <span>·</span>
                      <span className="font-mono-tabular">{tx.road_distance_km} km road ({tx.eta_minutes} min ETA)</span>
                    </div>
                    <h3 className="mt-1 text-base font-bold text-slate-900">
                      {tx.food_name} — <span className="font-mono-tabular">{tx.allocated_quantity} {tx.unit}</span>
                    </h3>
                    <div className="mt-1 text-xs text-slate-600">
                      Donor: <strong>{tx.donor_org || tx.donor_name}</strong> ({tx.donor_location}) → Recipient:{' '}
                      <strong>{tx.recipient_org || tx.recipient_name}</strong> ({tx.recipient_location})
                    </div>
                  </div>

                  <div className="text-right text-xs text-slate-500">
                    <div>Verification: <strong className="text-slate-800 capitalize">{tx.verification_status || 'pending'}</strong></div>
                    <div>Delivery: <strong className="text-slate-800 capitalize">{String(tx.delivery_status || 'pending').replace('_', ' ')}</strong> ({tx.tracking_mode})</div>
                    <div className="mt-0.5 font-mono-tabular">{formatLocaleDate(tx.created_at, i18n.language)}</div>
                  </div>
                </div>

                {/* Role-Specific 4-Digit Verification Boundary */}
                {!isTerminal && user?.role === 'recipient' && (
                  <div className="p-4 bg-emerald-50/70 border border-emerald-200 rounded-lg flex flex-wrap items-center justify-between gap-4">
                    <div>
                      <div className="text-xs font-bold text-emerald-900 flex items-center gap-1.5">
                        <KeyRound className="w-4 h-4" />
                        Private Recipient Handover Verification Code
                      </div>
                      <p className="text-xs text-emerald-800 mt-0.5">
                        Visible exclusively to you. Provide this 4-digit code to the Donor only during physical food handover.
                      </p>
                    </div>
                    <div className="flex items-center gap-3">
                      {revealed?.code ? (
                        <div className="text-right">
                          <div data-testid="recipient-otp-code" className="text-2xl font-extrabold font-mono-tabular tracking-[0.25em] text-slate-900 bg-white px-4 py-1.5 rounded-lg border border-emerald-300">
                            {revealed.code}
                          </div>
                          <div className="text-[11px] text-emerald-800 mt-1">
                            Single-use · Expires {formatLocaleDate(revealed.expires_at, i18n.language)}
                          </div>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => handleRevealCode(tx.id)}
                          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          Reveal My 4-Digit Code
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {!isTerminal && user?.role === 'donor' && (
                  <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg flex flex-wrap items-center justify-between gap-4">
                    <div>
                      <div className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                        <KeyRound className="w-4 h-4 text-emerald-700" />
                        Donor Handover Verification Entry
                      </div>
                      <p className="text-xs text-slate-600 mt-0.5">
                        Ask the Recipient for their 4-digit code at physical handover. Attempts used:{' '}
                        <span className="font-mono-tabular font-semibold">{tx.verification_attempts || 0}/{tx.verification_max_attempts || 5}</span>.
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        inputMode="numeric"
                        maxLength={4}
                        value={donorCodeInputs[tx.id] || ''}
                        onChange={(e) => setDonorCodeInputs((prev) => ({ ...prev, [tx.id]: e.target.value.replace(/\D/g, '').slice(0, 4) }))}
                        placeholder="4-digit code"
                        className="w-32 px-3 py-2 text-sm font-mono-tabular tracking-widest text-center bg-white border border-slate-300 rounded-lg"
                      />
                      <button
                        type="button"
                        onClick={() => handleDonorVerify(tx.id)}
                        className="px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg whitespace-nowrap"
                      >
                        Verify Handover
                      </button>
                    </div>
                  </div>
                )}

                {/* Operational Controls */}
                <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
                  <div className="flex flex-wrap items-center gap-2">
                    {!isTerminal && (user?.role === 'admin' || user?.role === 'manager' || user?.role === 'donor') && (
                      <>
                        <button
                          type="button"
                          onClick={() => setActivePickupTx(activePickupTx === tx.id ? null : tx.id)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
                        >
                          <Truck className="w-3.5 h-3.5" /> Schedule Pickup
                        </button>
                        <button
                          type="button"
                          onClick={() => handleTransition(tx.id, 'Picked Up', 'Food picked up from donor')}
                          className="px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
                        >
                          Mark Picked Up
                        </button>
                        <button
                          type="button"
                          onClick={() => handleTransition(tx.id, 'In Transit', 'Courier en route to recipient')}
                          className="px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
                        >
                          Mark In Transit
                        </button>
                        <button
                          type="button"
                          onClick={() => handleTransition(tx.id, 'Delivered', 'Arrived at recipient site; ready for OTP check')}
                          className="px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
                        >
                          Mark Delivered
                        </button>
                      </>
                    )}
                    {!isTerminal && (user?.role === 'admin' || user?.role === 'manager') && (
                      <>
                        <button
                          type="button"
                          onClick={() => handleSchedulePickup(tx.id, true)}
                          className="px-3 py-1.5 text-xs font-semibold text-amber-800 border border-amber-200 hover:bg-amber-50 rounded-lg"
                        >
                          Log Missed Pickup
                        </button>
                        <button
                          type="button"
                          onClick={() => handleTransition(tx.id, 'Delivery Failed', 'Delivery failed due to transit issue')}
                          className="px-3 py-1.5 text-xs font-semibold text-red-700 border border-red-200 hover:bg-red-50 rounded-lg"
                        >
                          Mark Delivery Failed
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRegenerateCode(tx.id)}
                          className="px-3 py-1.5 text-xs font-semibold text-blue-700 border border-blue-200 hover:bg-blue-50 rounded-lg"
                        >
                          Regenerate OTP
                        </button>
                        <button
                          type="button"
                          onClick={() => handleTransition(tx.id, 'Cancelled', 'Cancelled with smart inventory reconciliation')}
                          className="px-3 py-1.5 text-xs font-semibold text-slate-600 border border-slate-300 hover:bg-slate-100 rounded-lg"
                        >
                          Cancel &amp; Rollback
                        </button>
                      </>
                    )}
                    {!isTerminal && (
                      <button
                        type="button"
                        onClick={() => setDisputeTx(disputeTx === tx.id ? null : tx.id)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-amber-800 hover:bg-amber-50 rounded-lg"
                      >
                        <ShieldAlert className="w-3.5 h-3.5" /> Raise Dispute
                      </button>
                    )}
                  </div>
                </div>

                {activePickupTx === tx.id && (
                  <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg flex flex-wrap items-end gap-3">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">Driver Name</label>
                      <input type="text" value={pickupDriver} onChange={(e) => setPickupDriver(e.target.value)} placeholder="e.g., Kiran Kumar" className="px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-md" />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">Vehicle Info</label>
                      <input type="text" value={pickupVehicle} onChange={(e) => setPickupVehicle(e.target.value)} placeholder="e.g., KA-01-EV-2211" className="px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-md" />
                    </div>
                    <button type="button" onClick={() => handleSchedulePickup(tx.id, false)} className="px-3.5 py-1.5 text-xs font-semibold text-white bg-emerald-700 rounded-md">
                      Confirm Schedule
                    </button>
                  </div>
                )}

                {disputeTx === tx.id && (
                  <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-lg flex flex-wrap items-center gap-2">
                    <input
                      type="text"
                      value={disputeReason}
                      onChange={(e) => setDisputeReason(e.target.value)}
                      placeholder="Describe dispute reason (e.g., quantity mismatch, missed window)"
                      className="flex-1 min-w-[220px] px-3 py-1.5 text-xs bg-white border border-amber-300 rounded-md"
                    />
                    <button type="button" onClick={() => handleRaiseDispute(tx.id)} className="px-3.5 py-1.5 text-xs font-semibold text-white bg-amber-700 rounded-md">
                      Submit Dispute
                    </button>
                  </div>
                )}

                {/* Status History Trail */}
                {tx.status_history?.length > 0 && (
                  <div className="pt-2 border-t border-slate-100 text-[11px] text-slate-500 flex flex-wrap gap-x-4 gap-y-1">
                    {tx.status_history.map((h: any, idx: number) => (
                      <span key={idx}>
                        <strong className="text-slate-700">{h.new_status}</strong> ({formatLocaleDate(h.created_at, i18n.language)})
                      </span>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Disputes Management Section */}
      {disputes.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <h3 className="text-sm font-bold text-slate-900 mb-3">Transaction Disputes ({disputes.length})</h3>
          <div className="divide-y divide-slate-100 text-xs">
            {disputes.map((d) => (
              <div key={d.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <span className="font-mono-tabular font-bold text-slate-900">{d.transaction_code}</span>
                  <span className="text-slate-400 mx-1.5">·</span>
                  <span className="font-semibold text-amber-800 capitalize">{d.status}</span>
                  <div className="text-slate-700 mt-0.5">{d.reason} — raised by {d.raised_by_name}</div>
                </div>
                {user?.role === 'admin' && d.status === 'open' && (
                  <div className="flex items-center gap-2">
                    <button type="button" onClick={() => handleResolveDispute(d.id, 'resolved')} className="px-3 py-1 font-semibold text-emerald-700 border border-emerald-200 rounded-md hover:bg-emerald-50">
                      Resolve
                    </button>
                    <button type="button" onClick={() => handleResolveDispute(d.id, 'dismissed')} className="px-3 py-1 font-semibold text-slate-600 border border-slate-300 rounded-md hover:bg-slate-50">
                      Dismiss
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
