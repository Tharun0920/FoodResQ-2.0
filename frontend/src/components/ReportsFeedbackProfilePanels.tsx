import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { jsPDF } from 'jspdf';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  Download,
  FileText,
  KeyRound,
  RefreshCw,
  ShieldCheck,
  Star,
  UserCheck,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { SUPPORTED_LANGUAGES, formatLocaleDate, formatLocaleNumber } from '../i18n';
import { ApiError, apiRequest, downloadAuthenticatedCsv } from '../lib/api';

// ============================================================================
// 1. ANALYTICS, REPORTS & EXPORTS (Admin & Manager)
// ============================================================================

export function ReportsPanel() {
  const { i18n } = useTranslation();
  const [period, setPeriod] = useState<'daily' | 'weekly' | 'monthly'>('weekly');
  const [data, setData] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState('');

  const loadReports = async (selectedPeriod = period) => {
    setLoading(true);
    setError('');
    try {
      const res = await apiRequest(`/api/reports?period=${encodeURIComponent(selectedPeriod)}`);
      setData(res);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load reports.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadReports(period);
  }, [period]);

  const handleExportCsv = async () => {
    setExporting(true);
    setError('');
    try {
      await downloadAuthenticatedCsv(
        '/api/reports/export.csv',
        `foodresq_report_${period}_${new Date().toISOString().slice(0, 10)}.csv`,
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'CSV export failed.');
    } finally {
      setExporting(false);
    }
  };

  const handleExportPdf = () => {
    if (!data) return;
    const doc = new jsPDF({ unit: 'pt', format: 'a4' });
    let y = 48;

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(14);
    doc.text('FoodResQ 2.0 — Operational & Optimization Report', 40, y);
    y += 18;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(80, 90, 100);
    doc.text(`Period: ${period.toUpperCase()}  |  Generated: ${data.generated_at}`, 40, y);
    y += 24;

    doc.setTextColor(15, 23, 42);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.text('1. Food Category Distribution', 40, y);
    y += 16;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    (data.by_category || []).forEach((row: any) => {
      if (y > 760) {
        doc.addPage();
        y = 48;
      }
      doc.text(`${row.category}: ${row.donations_count} donation(s) — ${row.donated_qty} units`, 48, y);
      y += 14;
    });

    y += 12;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.text('2. Optimization Benchmark Comparison (Classical vs Quantum Simulation)', 40, y);
    y += 16;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    if ((data.optimization_comparison || []).length === 0) {
      doc.text('No optimization benchmark runs recorded yet.', 48, y);
      y += 14;
    } else {
      (data.optimization_comparison || []).forEach((row: any) => {
        if (y > 760) {
          doc.addPage();
          y = 48;
        }
        doc.text(
          `${row.algorithm} (${row.execution_class}) | Runs: ${row.runs} | Avg Obj: ${row.avg_objective} | Fairness: ${row.avg_fairness} | Avg Runtime: ${row.avg_runtime_ms} ms`,
          48,
          y,
        );
        y += 14;
      });
    }

    y += 12;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.text('3. Feedback & Satisfaction Summary', 40, y);
    y += 16;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.text(
      `Total Verified Submissions: ${data.feedback_summary?.count ?? 0} | Average Rating: ${data.feedback_summary?.average_rating ?? 0} / 5.0`,
      48,
      y,
    );

    doc.save(`foodresq_report_${period}_${new Date().toISOString().slice(0, 10)}.pdf`);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Analytics, Reports &amp; Exports</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Every chart and table is computed directly from persisted relational database records — zero fabricated figures.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-slate-300 bg-white overflow-hidden">
            {(['daily', 'weekly', 'monthly'] as const).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setPeriod(p)}
                className={`px-3 py-1.5 text-xs font-semibold capitalize ${
                  period === p ? 'bg-emerald-700 text-white' : 'text-slate-700 hover:bg-slate-50'
                }`}
              >
                {p}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={handleExportCsv}
            disabled={exporting}
            className="px-3 py-2 text-xs font-semibold border border-slate-300 bg-white rounded-lg text-slate-800 hover:bg-slate-50 flex items-center gap-1.5 disabled:opacity-60"
          >
            <Download className="w-3.5 h-3.5" />
            Export CSV
          </button>
          <button
            type="button"
            onClick={handleExportPdf}
            disabled={!data}
            className="px-3 py-2 text-xs font-semibold bg-emerald-700 text-white rounded-lg hover:bg-emerald-800 flex items-center gap-1.5 disabled:opacity-60"
          >
            <FileText className="w-3.5 h-3.5" />
            Export PDF
          </button>
          <button
            type="button"
            onClick={() => loadReports(period)}
            className="p-2 border border-slate-300 bg-white rounded-lg text-slate-600 hover:bg-slate-50"
            aria-label="Refresh reports"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3 text-xs text-red-800 bg-red-50 border border-red-200 rounded-lg">{error}</div>
      )}

      {loading ? (
        <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
          Compiling real-time operational analytics...
        </div>
      ) : !data ? null : (
        <>
          {data.is_empty_dataset && (
            <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 text-xs text-amber-900">
              No operational donations or transactions have been recorded yet. Charts will populate automatically once donations, allocations, and Quantum Lab runs are persisted (or after the Admin loads the optional evaluation scenario pack).
            </div>
          )}

          {/* Top Row Charts */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <h3 className="text-sm font-bold text-slate-900">Donated Volume by Food Category</h3>
              <p className="text-xs text-slate-500 mb-4">Aggregate recorded quantity across all active categories</p>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.by_category || []} margin={{ top: 8, right: 12, left: 0, bottom: 24 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="category" tick={{ fontSize: 10, fill: '#475569' }} angle={-18} textAnchor="end" interval={0} />
                    <YAxis tick={{ fontSize: 11, fill: '#475569' }} />
                    <Tooltip />
                    <Bar dataKey="donated_qty" name="Donated Qty" fill="#047857" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <h3 className="text-sm font-bold text-slate-900">Daily Redistribution Trend</h3>
              <p className="text-xs text-slate-500 mb-4">Committed transaction volume over recorded operating days</p>
              {data.daily_trend?.length > 0 ? (
                <div className="h-64">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={data.daily_trend} margin={{ top: 8, right: 12, left: 0, bottom: 8 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                      <XAxis dataKey="day" tick={{ fontSize: 10, fill: '#475569' }} />
                      <YAxis tick={{ fontSize: 11, fill: '#475569' }} />
                      <Tooltip />
                      <Line type="monotone" dataKey="allocated_qty" name="Allocated Qty" stroke="#0f766e" strokeWidth={2} dot={{ r: 3 }} />
                      <Line type="monotone" dataKey="transactions" name="Transactions" stroke="#b45309" strokeWidth={2} dot={{ r: 3 }} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              ) : (
                <div className="h-64 flex items-center justify-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-lg">
                  No committed transactions recorded yet.
                </div>
              )}
            </div>
          </div>

          {/* Optimization Comparison Table */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-slate-900">Classical vs. Quantum Simulation Benchmark History</h3>
                <p className="text-xs text-slate-500">Aggregated across recorded Quantum Lab allocation runs</p>
              </div>
              <span className="text-xs font-mono-tabular text-slate-500">
                Feedback Avg: {data.feedback_summary?.average_rating ?? 0} / 5 ({data.feedback_summary?.count ?? 0})
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 uppercase tracking-wider text-[11px]">
                  <tr>
                    <th className="px-4 py-3">Algorithm</th>
                    <th className="px-4 py-3">Execution Class</th>
                    <th className="px-4 py-3 text-right">Runs</th>
                    <th className="px-4 py-3 text-right">Avg Objective</th>
                    <th className="px-4 py-3 text-right">Avg Jain&apos;s Fairness</th>
                    <th className="px-4 py-3 text-right">Demand Sat. %</th>
                    <th className="px-4 py-3 text-right">Avg Runtime (ms)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(data.optimization_comparison || []).length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-6 text-center text-slate-500">
                        Run an optimization in Quantum Lab to populate comparative benchmark averages.
                      </td>
                    </tr>
                  ) : (
                    data.optimization_comparison.map((row: any, idx: number) => (
                      <tr key={`${row.algorithm}-${idx}`} className="hover:bg-slate-50/60">
                        <td className="px-4 py-3 font-semibold text-slate-900">{row.algorithm}</td>
                        <td className="px-4 py-3 text-slate-600 font-mono-tabular">{row.execution_class}</td>
                        <td className="px-4 py-3 text-right font-mono-tabular">{row.runs}</td>
                        <td className="px-4 py-3 text-right font-mono-tabular font-semibold text-emerald-800">{row.avg_objective}</td>
                        <td className="px-4 py-3 text-right font-mono-tabular">{row.avg_fairness}</td>
                        <td className="px-4 py-3 text-right font-mono-tabular">{row.avg_satisfaction_pct}%</td>
                        <td className="px-4 py-3 text-right font-mono-tabular">{row.avg_runtime_ms}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Donor, Recipient & Location Breakdown */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <h3 className="text-sm font-bold text-slate-900 mb-3">Donor Contribution Report</h3>
              <div className="divide-y divide-slate-100 text-xs">
                {(data.by_donor || []).length === 0 ? (
                  <p className="text-slate-500 py-4">No registered donors yet.</p>
                ) : (
                  data.by_donor.map((d: any, i: number) => (
                    <div key={i} className="py-2.5 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-900 truncate">{d.organization_name || d.donor_name}</div>
                        <div className="text-slate-500 truncate">{d.donor_name} · {d.donations_count} donation(s)</div>
                      </div>
                      <span className="font-mono-tabular font-semibold text-emerald-800 shrink-0">
                        {formatLocaleNumber(d.donated_qty, i18n.language)}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <h3 className="text-sm font-bold text-slate-900 mb-3">Recipient Fulfillment Report</h3>
              <div className="divide-y divide-slate-100 text-xs">
                {(data.by_recipient || []).length === 0 ? (
                  <p className="text-slate-500 py-4">No registered recipients yet.</p>
                ) : (
                  data.by_recipient.map((r: any, i: number) => (
                    <div key={i} className="py-2.5 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-900 truncate">{r.organization_name || r.recipient_name}</div>
                        <div className="text-slate-500 truncate">{r.recipient_name} · {r.received_count} delivery(s)</div>
                      </div>
                      <span className="font-mono-tabular font-semibold text-teal-800 shrink-0">
                        {formatLocaleNumber(r.received_qty, i18n.language)}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <h3 className="text-sm font-bold text-slate-900 mb-3">Location Hub Volume</h3>
              <div className="divide-y divide-slate-100 text-xs">
                {(data.by_location || []).length === 0 ? (
                  <p className="text-slate-500 py-4">No location records yet.</p>
                ) : (
                  data.by_location.map((loc: any, i: number) => (
                    <div key={i} className="py-2.5 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-900 truncate">{loc.location}</div>
                        <div className="text-slate-500">{loc.donations_count} donation(s)</div>
                      </div>
                      <span className="font-mono-tabular font-semibold text-slate-800 shrink-0">
                        {formatLocaleNumber(loc.donated_qty, i18n.language)}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

// ============================================================================
// 2. FEEDBACK SYSTEM (Role-Aware Submission + Admin/Manager Moderation)
// ============================================================================

export function FeedbackPanel() {
  const { user } = useAuth();
  const { i18n } = useTranslation();
  const isSubmitter = user?.role === 'donor' || user?.role === 'recipient';
  const isModerator = user?.role === 'admin' || user?.role === 'manager';

  const [fbData, setFbData] = useState<{
    items: any[];
    average_rating: number;
    total_count: number;
    distribution: Record<string, number>;
  }>({ items: [], average_rating: 0, total_count: 0, distribution: { '1': 0, '2': 0, '3': 0, '4': 0, '5': 0 } });
  const [transactions, setTransactions] = useState<any[]>([]);
  const [selectedTxId, setSelectedTxId] = useState('');
  const [rating, setRating] = useState(5);
  const [category, setCategory] = useState('handover_experience');
  const [comment, setComment] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const loadData = async () => {
    setError('');
    try {
      const res = await apiRequest('/api/feedback');
      setFbData(res);
      if (isSubmitter) {
        const txRes = await apiRequest<{ transactions: any[] }>('/api/transactions');
        setTransactions(txRes.transactions || []);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load feedback.');
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!comment.trim()) {
      setError('Please type your feedback message before submitting.');
      return;
    }
    setSubmitting(true);
    setError('');
    setNotice('');
    try {
      await apiRequest('/api/feedback', {
        method: 'POST',
        body: { transaction_id: selectedTxId || null, rating, category, comment: comment.trim() },
      });
      setComment('');
      setNotice('Feedback recorded successfully.');
      await loadData();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not submit feedback.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleModerate = async (feedbackId: string, status: string) => {
    setError('');
    try {
      await apiRequest(`/api/feedback/${feedbackId}/moderate`, {
        method: 'POST',
        body: { status },
      });
      setNotice(`Feedback marked as ${status}.`);
      await loadData();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Moderation failed.');
    }
  };

  const distChart = [5, 4, 3, 2, 1].map((s) => ({
    stars: `${s} Star`,
    count: fbData.distribution?.[String(s)] || 0,
  }));

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold text-slate-900">Feedback &amp; Service Quality</h2>
        <p className="text-xs text-slate-500 mt-0.5">
          Transaction-linked 1–5 star ratings with duplicate prevention per transaction and role.
        </p>
      </div>

      {error && <div className="p-3 text-xs text-red-800 bg-red-50 border border-red-200 rounded-lg">{error}</div>}
      {notice && <div className="p-3 text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg">{notice}</div>}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Summary & Distribution */}
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Rating Summary</div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-3xl font-bold font-mono-tabular text-slate-900">{fbData.average_rating.toFixed(2)}</span>
            <span className="text-xs text-slate-500">/ 5.00 ({fbData.total_count} review(s))</span>
          </div>
          <div className="h-44 mt-4">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={distChart} layout="vertical" margin={{ top: 4, right: 12, left: 4, bottom: 4 }}>
                <XAxis type="number" allowDecimals={false} tick={{ fontSize: 10 }} />
                <YAxis type="category" dataKey="stars" width={48} tick={{ fontSize: 11 }} />
                <Tooltip />
                <Bar dataKey="count" fill="#047857" radius={[0, 4, 4, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Submit Feedback (Donor & Recipient) */}
        {isSubmitter && (
          <form onSubmit={handleSubmit} className="lg:col-span-2 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <h3 className="text-sm font-bold text-slate-900">Write &amp; Submit Feedback</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Related Transaction (Optional)</label>
                <select
                  value={selectedTxId}
                  onChange={(e) => setSelectedTxId(e.target.value)}
                  className="w-full text-xs border border-slate-300 rounded-lg px-3 py-2 bg-white"
                >
                  <option value="">General Platform Feedback (No specific transaction)</option>
                  {transactions.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.transaction_code} — {t.food_name} ({t.status})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Category</label>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  className="w-full text-xs border border-slate-300 rounded-lg px-3 py-2 bg-white"
                >
                  <option value="overall">Overall Platform Experience</option>
                  <option value="handover_experience">Handover &amp; Verification</option>
                  <option value="food_quality">Food Quality &amp; Safety</option>
                  <option value="timeliness">Pickup / Delivery Timeliness</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Star Rating</label>
              <div className="flex items-center gap-1.5">
                {[1, 2, 3, 4, 5].map((star) => (
                  <button
                    key={star}
                    type="button"
                    onClick={() => setRating(star)}
                    className={`p-1.5 rounded-lg border ${
                      star <= rating
                        ? 'bg-amber-50 border-amber-300 text-amber-600'
                        : 'bg-white border-slate-200 text-slate-400'
                    }`}
                    aria-label={`Rate ${star} star${star > 1 ? 's' : ''}`}
                  >
                    <Star className="w-4 h-4 fill-current" />
                  </button>
                ))}
                <span className="text-xs font-mono-tabular text-slate-600 ml-2">{rating} / 5</span>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Your Feedback *</label>
              <textarea
                rows={4}
                required
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                placeholder="Type your feedback or review about FoodResQ, food quality, pickup/delivery experience, or suggestions..."
                className="w-full text-xs border border-slate-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 text-xs font-semibold bg-emerald-700 text-white rounded-lg hover:bg-emerald-800 disabled:opacity-60"
            >
              {submitting ? 'Submitting...' : 'Submit Feedback'}
            </button>
          </form>
        )}

        {/* Newest-First Feedback List */}
        <div className={`${isSubmitter ? 'lg:col-span-3' : 'lg:col-span-2'} bg-white border border-slate-200 rounded-xl overflow-hidden`}>
          <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900">Submitted Feedback (Newest First)</h3>
            <span className="text-xs text-slate-500">{fbData.items.length} record(s)</span>
          </div>
          {fbData.items.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">No feedback records yet.</div>
          ) : (
            <div className="divide-y divide-slate-100">
              {fbData.items.map((item) => (
                <div key={item.id} className="p-4 flex flex-wrap items-start justify-between gap-3 text-xs">
                  <div className="space-y-1 max-w-2xl">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono-tabular font-bold text-slate-900">{item.transaction_code}</span>
                      <span className="text-slate-400">·</span>
                      <span className="font-semibold text-slate-800">{item.food_name}</span>
                      <span className="text-slate-400">·</span>
                      <span className="font-mono-tabular font-semibold text-amber-700">{item.rating}/5 ★</span>
                      <span className="text-slate-400">·</span>
                      <span className="capitalize text-slate-600">{item.user_role} ({item.user_name})</span>
                      <span className="text-slate-400">·</span>
                      <span className="capitalize font-medium text-slate-600">{item.moderation_status}</span>
                    </div>
                    <p className="text-slate-700 leading-relaxed">{item.comment || 'No written comment provided.'}</p>
                    <div className="text-[11px] text-slate-400">
                      {item.category} · {formatLocaleDate(item.created_at, i18n.language)}
                    </div>
                  </div>
                  {isModerator && (
                    <div className="flex items-center gap-1.5">
                      {(['reviewed', 'flagged', 'hidden', 'published'] as const).map((st) => (
                        <button
                          key={st}
                          type="button"
                          onClick={() => handleModerate(item.id, st)}
                          className={`px-2 py-1 text-[11px] rounded border capitalize ${
                            item.moderation_status === st
                              ? 'bg-emerald-700 text-white border-emerald-700'
                              : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                          }`}
                        >
                          {st}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ============================================================================
// 3. PROFILE, PASSWORD CHANGE & PRIVACY CONSENTS
// ============================================================================

export function ProfileSettingsPanel() {
  const { user, refreshProfile, changeLanguage } = useAuth();
  const { i18n } = useTranslation();

  const [fullName, setFullName] = useState(user?.full_name || '');
  const [phone, setPhone] = useState(user?.phone || '');
  const [locationName, setLocationName] = useState(user?.location_name || '');
  const [latitude, setLatitude] = useState(String(user?.latitude ?? 12.9716));
  const [longitude, setLongitude] = useState(String(user?.longitude ?? 77.5946));
  const [orgName, setOrgName] = useState(
    user?.donor_profile?.organization_name || user?.recipient_profile?.organization_name || '',
  );
  const [beneficiaries, setBeneficiaries] = useState(String(user?.recipient_profile?.beneficiary_count ?? 50));
  const [dailyCap, setDailyCap] = useState(String(user?.recipient_profile?.daily_capacity ?? 100));

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  const [savingProfile, setSavingProfile] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!user) return;
    setFullName(user.full_name || '');
    setPhone(user.phone || '');
    setLocationName(user.location_name || '');
    setLatitude(String(user.latitude ?? 12.9716));
    setLongitude(String(user.longitude ?? 77.5946));
    setOrgName(user.donor_profile?.organization_name || user.recipient_profile?.organization_name || '');
    setBeneficiaries(String(user.recipient_profile?.beneficiary_count ?? 50));
    setDailyCap(String(user.recipient_profile?.daily_capacity ?? 100));
  }, [user]);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    setError('');
    setMessage('');
    try {
      await apiRequest('/api/profiles/me', {
        method: 'PUT',
        body: {
          full_name: fullName,
          phone,
          location_name: locationName,
          latitude: Number(latitude),
          longitude: Number(longitude),
          organization_name: orgName,
          beneficiary_count: Number(beneficiaries),
          daily_capacity: Number(dailyCap),
        },
      });
      await refreshProfile();
      setMessage('Profile updated and saved.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to update profile.');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPassword !== confirmPassword) {
      setError('New password and confirmation do not match.');
      return;
    }
    setSavingPassword(true);
    setError('');
    setMessage('');
    try {
      await apiRequest('/api/auth/change-password', {
        method: 'POST',
        body: { current_password: currentPassword, new_password: newPassword },
      });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setMessage('Password updated securely. Other sessions have been invalidated.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to change password.');
    } finally {
      setSavingPassword(false);
    }
  };

  const handleToggleConsent = async (consentType: string, granted: boolean) => {
    setError('');
    setMessage('');
    try {
      await apiRequest('/api/profiles/consents', {
        method: 'POST',
        body: { consent_type: consentType, granted },
      });
      await refreshProfile();
      setMessage(`Consent preference '${consentType}' updated.`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to update consent.');
    }
  };

  const consents = user?.consents || {};

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold text-slate-900">Profile, Account Security &amp; Privacy Consents</h2>
        <p className="text-xs text-slate-500 mt-0.5">
          Manage your organization details, language preference, password security, and explicit GPS/voice permissions.
        </p>
      </div>

      {error && <div className="p-3 text-xs text-red-800 bg-red-50 border border-red-200 rounded-lg">{error}</div>}
      {message && <div className="p-3 text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg">{message}</div>}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Profile Form */}
        <form onSubmit={handleSaveProfile} className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <UserCheck className="w-4 h-4 text-emerald-700" />
              Account Profile
            </h3>
            <span className="text-xs text-slate-600 capitalize">
              {user?.role} · {user?.account_status} · {user?.is_verified_profile ? 'Verified' : 'Unverified'}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Full Name</label>
              <input
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                className="w-full border border-slate-300 rounded-lg px-3 py-2"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Email (Read-Only)</label>
              <input
                type="email"
                readOnly
                value={user?.email || ''}
                className="w-full border border-slate-200 bg-slate-50 text-slate-500 rounded-lg px-3 py-2"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Contact Phone</label>
              <input
                type="text"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="w-full border border-slate-300 rounded-lg px-3 py-2"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Primary Location</label>
              <input
                type="text"
                value={locationName}
                onChange={(e) => setLocationName(e.target.value)}
                className="w-full border border-slate-300 rounded-lg px-3 py-2"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Latitude</label>
              <input
                type="number"
                step="0.0001"
                value={latitude}
                onChange={(e) => setLatitude(e.target.value)}
                className="w-full border border-slate-300 rounded-lg px-3 py-2 font-mono-tabular"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Longitude</label>
              <input
                type="number"
                step="0.0001"
                value={longitude}
                onChange={(e) => setLongitude(e.target.value)}
                className="w-full border border-slate-300 rounded-lg px-3 py-2 font-mono-tabular"
              />
            </div>

            {(user?.role === 'donor' || user?.role === 'recipient') && (
              <div className="sm:col-span-2">
                <label className="block font-semibold text-slate-700 mb-1">Organization / Kitchen / Shelter Name</label>
                <input
                  type="text"
                  value={orgName}
                  onChange={(e) => setOrgName(e.target.value)}
                  className="w-full border border-slate-300 rounded-lg px-3 py-2"
                />
              </div>
            )}

            {user?.role === 'recipient' && (
              <>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Beneficiary Count</label>
                  <input
                    type="number"
                    min={1}
                    value={beneficiaries}
                    onChange={(e) => setBeneficiaries(e.target.value)}
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Daily Capacity</label>
                  <input
                    type="number"
                    min={1}
                    value={dailyCap}
                    onChange={(e) => setDailyCap(e.target.value)}
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 font-mono-tabular"
                  />
                </div>
              </>
            )}
          </div>

          <div className="pt-2 flex items-center justify-between gap-3">
            <div className="text-xs">
              <label className="font-semibold text-slate-700 mr-2">Interface Language:</label>
              <select
                value={i18n.language}
                onChange={(e) => changeLanguage(e.target.value)}
                className="border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white"
              >
                {SUPPORTED_LANGUAGES.map((l) => (
                  <option key={l.code} value={l.code}>{l.label}</option>
                ))}
              </select>
            </div>
            <button
              type="submit"
              disabled={savingProfile}
              className="px-4 py-2 text-xs font-semibold bg-emerald-700 text-white rounded-lg hover:bg-emerald-800 disabled:opacity-60"
            >
              {savingProfile ? 'Saving...' : 'Save Profile'}
            </button>
          </div>
        </form>

        {/* Change Password & Privacy Consents */}
        <div className="space-y-6">
          <form onSubmit={handleChangePassword} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3 text-xs">
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-emerald-700" />
              Change Password
            </h3>
            <p className="text-slate-500">
              Minimum 8 characters with uppercase, lowercase, number, and symbol. Changing password revokes other active sessions.
            </p>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Current Password</label>
              <input
                type="password"
                required
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                className="w-full border border-slate-300 rounded-lg px-3 py-2"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">New Password</label>
                <input
                  type="password"
                  required
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="w-full border border-slate-300 rounded-lg px-3 py-2"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Confirm New Password</label>
                <input
                  type="password"
                  required
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  className="w-full border border-slate-300 rounded-lg px-3 py-2"
                />
              </div>
            </div>
            <button
              type="submit"
              disabled={savingPassword}
              className="px-4 py-2 font-semibold bg-slate-900 text-white rounded-lg hover:bg-slate-800 disabled:opacity-60"
            >
              {savingPassword ? 'Updating...' : 'Update Password'}
            </button>
          </form>

          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3 text-xs">
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-700" />
              Explicit Privacy &amp; Device Consents
            </h3>
            {[
              {
                key: 'gps_tracking',
                label: 'Real Device GPS Tracking',
                desc: 'Share live browser geolocation only during active deliveries. Stops automatically on completion or cancellation.',
              },
              {
                key: 'microphone_voice',
                label: 'Browser Microphone for Voice Assistant',
                desc: 'Only activates when you explicitly click Start Listening in the Voice Assistant.',
              },
              {
                key: 'email_notifications',
                label: 'Operational Email Alerts',
                desc: 'Receive pickup reminders and security alerts (4-digit OTP codes are never sent over email or notifications).',
              },
            ].map((c) => {
              const checked = Boolean(consents[c.key]);
              return (
                <label key={c.key} className="flex items-start justify-between gap-3 py-2 border-t border-slate-100 cursor-pointer">
                  <div>
                    <div className="font-semibold text-slate-800">{c.label}</div>
                    <div className="text-slate-500 mt-0.5">{c.desc}</div>
                  </div>
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={(e) => handleToggleConsent(c.key, e.target.checked)}
                    className="mt-1 h-4 w-4 accent-emerald-700 rounded"
                  />
                </label>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
