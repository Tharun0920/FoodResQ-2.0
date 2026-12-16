import React, { useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { AlertCircle, CheckCircle2, Cpu, GitCompare, Play, RefreshCw, ShieldCheck } from 'lucide-react';
import { ApiError, apiRequest, generateIdempotencyKey } from '../lib/api';

export function SmartMatchingPanel() {
  const [result, setResult] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [simFail, setSimFail] = useState(false);
  const [error, setError] = useState('');

  const runMatch = async (simulateFailure = false) => {
    setBusy(true);
    setError('');
    try {
      const res = await apiRequest('/api/matching/run', {
        method: 'POST',
        body: { simulate_routing_failure: simulateFailure },
      });
      setResult(res);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Matching failed.');
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    runMatch(false);
  }, []);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Smart Donor–Recipient Matching (≤ 25 km Road Rule)</h2>
          <p className="text-sm text-slate-600 mt-0.5">
            Evaluates food safety, shelf life, category compatibility, inventory, capacity, urgency, and actual road-route distance.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={simFail}
              onChange={(e) => setSimFail(e.target.checked)}
              className="rounded border-slate-300"
            />
            Test Route Provider Failure
          </label>
          <button
            type="button"
            disabled={busy}
            onClick={() => runMatch(simFail)}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg"
          >
            <GitCompare className="w-3.5 h-3.5" />
            {busy ? 'Evaluating Routes...' : 'Run Smart Matching'}
          </button>
        </div>
      </div>

      {error && <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">{error}</div>}

      {result && (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs text-slate-500">Pairs Evaluated</div>
              <div className="mt-1 text-2xl font-bold font-mono-tabular text-slate-900">{result.total_pairs_evaluated}</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs text-slate-500">Eligible Matches (≤ {result.max_road_distance_km} km)</div>
              <div className="mt-1 text-2xl font-bold font-mono-tabular text-emerald-700">{result.eligible_count}</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs text-slate-500">Rejected (Ineligible / &gt;25 km / Route Error)</div>
              <div className="mt-1 text-2xl font-bold font-mono-tabular text-red-700">{result.rejected_count}</div>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 text-sm font-bold text-slate-900">
              Eligible Matches ({result.eligible_count})
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                    <th className="py-2.5 px-4">Donor → Recipient</th>
                    <th className="py-2.5 px-3">Food &amp; Compatibility</th>
                    <th className="py-2.5 px-3 text-right">Road Distance / ETA</th>
                    <th className="py-2.5 px-3 text-right">Match Score</th>
                    <th className="py-2.5 px-4">Matching Explanation</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {result.eligible_pairs.length === 0 ? (
                    <tr><td colSpan={5} className="py-6 text-center text-slate-500">No eligible pairs found under active safety and 25 km road constraints.</td></tr>
                  ) : (
                    result.eligible_pairs.map((p: any, i: number) => (
                      <tr key={i}>
                        <td className="py-2.5 px-4">
                          <div className="font-semibold text-slate-900">{p.donor_org || p.donor_name}</div>
                          <div className="text-slate-500">→ {p.recipient_org || p.recipient_name}</div>
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="font-medium text-slate-900">{p.food_name}</div>
                          <div className="text-slate-500">{p.category_name} · {p.urgency} urgency · {p.hours_to_expiry}h shelf life</div>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono-tabular">
                          <div className="font-semibold text-emerald-700">{p.road_distance_km} km</div>
                          <div className="text-slate-500">{p.eta_minutes} min ({p.routing_provider})</div>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono-tabular font-bold text-slate-900">
                          {p.matching_score}/100
                        </td>
                        <td className="py-2.5 px-4 text-slate-600 max-w-xs">{p.explanation?.summary}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {result.rejected_pairs.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <h3 className="text-sm font-bold text-slate-900 mb-3">Audited Rejection Reasons ({result.rejected_pairs.length})</h3>
              <div className="divide-y divide-slate-100 text-xs">
                {result.rejected_pairs.slice(0, 12).map((p: any, i: number) => (
                  <div key={i} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="font-semibold text-slate-900">{p.food_name}</span> ({p.donor_org || 'Donor'} → {p.recipient_org || 'Recipient'})
                      {p.road_distance_km != null && <span className="font-mono-tabular text-slate-500 ml-2">[{p.road_distance_km} km road]</span>}
                    </div>
                    <div className="text-red-700 font-medium">{p.rejection_reason}</div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

export function QuantumLabPanel({ onCommitted }: { onCommitted?: () => void }) {
  const [runs, setRuns] = useState<any[]>([]);
  const [activeRun, setActiveRun] = useState<any>(null);
  const [running, setRunning] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [cfg, setCfg] = useState({
    preferred_method: 'hybrid_quantum_classical',
    qaoa_depth: 2,
    shots: 512,
    max_qubits: 10,
    urgency: 0.4,
    fairness: 0.3,
    distance: 0.2,
    expiry: 0.1,
    force_quantum_timeout: false,
  });

  const loadRuns = async () => {
    try {
      const res = await apiRequest<{ runs: any[] }>('/api/quantum/runs');
      setRuns(res.runs || []);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    loadRuns();
  }, []);

  const handleRunQuantumLab = async () => {
    setRunning(true);
    setError('');
    setNotice('');
    try {
      const job = await apiRequest<{ job_id: string }>('/api/quantum/run', {
        method: 'POST',
        idempotencyKey: generateIdempotencyKey('qlab'),
        body: {
          preferred_method: cfg.preferred_method,
          qaoa_depth: Number(cfg.qaoa_depth),
          shots: Number(cfg.shots),
          max_qubits: Number(cfg.max_qubits),
          weights: {
            urgency: Number(cfg.urgency),
            fairness: Number(cfg.fairness),
            distance: Number(cfg.distance),
            expiry: Number(cfg.expiry),
          },
          force_quantum_timeout: cfg.force_quantum_timeout,
          async: true,
        },
      });
      for (let i = 0; i < 60; i++) {
        await new Promise((r) => setTimeout(r, 350));
        const st = await apiRequest<{ status: string; result?: any; error_message?: string }>(`/api/jobs/${job.job_id}`);
        if (st.status === 'completed') {
          setActiveRun(st.result);
          break;
        }
        if (st.status === 'failed') {
          throw new Error(st.error_message || 'Quantum Lab worker failed.');
        }
      }
      await loadRuns();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Quantum Lab execution failed.');
    } finally {
      setRunning(false);
    }
  };

  const handleCommit = async (runId: string) => {
    setCommitting(true);
    setError('');
    setNotice('');
    try {
      const res = await apiRequest<{ transactions: any[] }>(`/api/quantum/runs/${runId}/commit`, {
        method: 'POST',
      });
      setNotice(
        `Allocation committed atomically! Created ${res.transactions.length} transaction(s) (${res.transactions.map((t) => t.transaction_code).join(', ')}) and triggered the secure 4-digit Recipient verification service.`,
      );
      setActiveRun((prev: any) => (prev && prev.run_id === runId ? { ...prev, status: 'committed' } : prev));
      await loadRuns();
      onCommitted?.();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Commit failed.');
    } finally {
      setCommitting(false);
    }
  };

  const qaoaExp = activeRun?.experiments?.find((e: any) => e.algorithm === 'quantum_qaoa' || e.algorithm === 'hybrid_quantum_classical');

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Quantum Lab — Central Hybrid Quantum-Classical Allocation Engine</h2>
          <p className="text-sm text-slate-600 mt-0.5">
            Benchmarks Classical Greedy, Linear Programming, and Mixed Integer Programming against QUBO/QAOA statevector simulation under identical hard constraints.
          </p>
        </div>
        <button
          type="button"
          disabled={running}
          onClick={handleRunQuantumLab}
          className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-lg whitespace-nowrap"
        >
          {running ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
          {running ? 'Running QAOA & Classical Worker...' : 'Run Quantum Lab Benchmark'}
        </button>
      </div>

      {/* Configuration Controls */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3 text-xs">
        <div className="col-span-2">
          <label className="block font-semibold text-slate-700 mb-1">Allocation Selector</label>
          <select
            value={cfg.preferred_method}
            onChange={(e) => setCfg({ ...cfg, preferred_method: e.target.value })}
            className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white"
          >
            <option value="hybrid_quantum_classical">Hybrid Quantum-Classical</option>
            <option value="quantum_qaoa">Quantum QAOA (Statevector Sim)</option>
            <option value="classical_mip">Classical MIP Baseline</option>
            <option value="classical_lp">Classical LP Baseline</option>
            <option value="classical_greedy">Classical Greedy Baseline</option>
          </select>
        </div>
        <div>
          <label className="block font-semibold text-slate-700 mb-1">QAOA Depth (p)</label>
          <input type="number" min={1} max={4} value={cfg.qaoa_depth} onChange={(e) => setCfg({ ...cfg, qaoa_depth: Number(e.target.value) })} className="w-full px-2.5 py-2 font-mono-tabular border border-slate-300 rounded-lg" />
        </div>
        <div>
          <label className="block font-semibold text-slate-700 mb-1">Shots</label>
          <input type="number" min={64} max={2048} step={64} value={cfg.shots} onChange={(e) => setCfg({ ...cfg, shots: Number(e.target.value) })} className="w-full px-2.5 py-2 font-mono-tabular border border-slate-300 rounded-lg" />
        </div>
        <div>
          <label className="block font-semibold text-slate-700 mb-1">Max Qubits</label>
          <input type="number" min={2} max={12} value={cfg.max_qubits} onChange={(e) => setCfg({ ...cfg, max_qubits: Number(e.target.value) })} className="w-full px-2.5 py-2 font-mono-tabular border border-slate-300 rounded-lg" />
        </div>
        <div>
          <label className="block font-semibold text-slate-700 mb-1">Fairness Weight</label>
          <input type="number" min={0} max={1} step={0.05} value={cfg.fairness} onChange={(e) => setCfg({ ...cfg, fairness: Number(e.target.value) })} className="w-full px-2.5 py-2 font-mono-tabular border border-slate-300 rounded-lg" />
        </div>
        <div className="flex items-end">
          <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-700 pb-2 cursor-pointer">
            <input type="checkbox" checked={cfg.force_quantum_timeout} onChange={(e) => setCfg({ ...cfg, force_quantum_timeout: e.target.checked })} />
            Test Fallback
          </label>
        </div>
      </div>

      {error && (
        <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {notice && (
        <div className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-lg text-xs font-medium text-emerald-900 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-700" />
          <span>{notice}</span>
        </div>
      )}

      {activeRun && (
        <div className="space-y-6">
          {/* Honest Scientific Disclosure + Commit Banner */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
            <div className="max-w-3xl space-y-1">
              <div className="text-xs font-semibold text-blue-700">
                Selected Method: {activeRun.selected_method} · Execution Class: {activeRun.execution_mode}
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">{activeRun.scientific_disclosure}</p>
              {activeRun.fallback_reason && (
                <p className="text-xs font-semibold text-amber-800">
                  Audited Fallback Recorded: {activeRun.fallback_reason} (explicitly classified as classical_fallback, never as quantum).
                </p>
              )}
            </div>
            {activeRun.selected_solution?.allocations?.length > 0 && activeRun.status !== 'committed' && (
              <button
                type="button"
                disabled={committing}
                onClick={() => handleCommit(activeRun.run_id)}
                className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 rounded-lg whitespace-nowrap"
              >
                <ShieldCheck className="w-4 h-4" />
                {committing ? 'Committing Atomically...' : 'Commit Allocation & Generate 4-Digit OTPs'}
              </button>
            )}
          </div>

          {/* Benchmark Comparison Table */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 text-sm font-bold text-slate-900">
              Classical vs. Quantum Simulation vs. Hybrid Benchmark (Identical Problem &amp; Hard Constraints)
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                    <th className="py-2.5 px-4">Algorithm</th>
                    <th className="py-2.5 px-3">Execution Class</th>
                    <th className="py-2.5 px-3 text-right">Objective</th>
                    <th className="py-2.5 px-3 text-right">Feasible</th>
                    <th className="py-2.5 px-3 text-right">Allocated / Unmet</th>
                    <th className="py-2.5 px-3 text-right">Satisfaction</th>
                    <th className="py-2.5 px-3 text-right">Jain&apos;s Fairness</th>
                    <th className="py-2.5 px-3 text-right">Qubits / Depth / Shots</th>
                    <th className="py-2.5 px-3 text-right">Rejected Invalid</th>
                    <th className="py-2.5 px-4 text-right">Runtime (ms)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-mono-tabular">
                  {(activeRun.experiments || []).map((e: any) => (
                    <tr key={e.algorithm} className={e.algorithm === activeRun.selected_method ? 'bg-blue-50/50 font-semibold' : ''}>
                      <td className="py-2.5 px-4 font-sans text-slate-900">{e.algorithm}</td>
                      <td className="py-2.5 px-3 font-sans text-slate-600">{e.execution_class}</td>
                      <td className="py-2.5 px-3 text-right text-slate-900">{e.objective_value}</td>
                      <td className="py-2.5 px-3 text-right">{e.feasible ? 'Valid' : 'Invalid'}</td>
                      <td className="py-2.5 px-3 text-right">{e.allocated_quantity} / {e.unmet_demand}</td>
                      <td className="py-2.5 px-3 text-right">{e.demand_satisfaction_pct}%</td>
                      <td className="py-2.5 px-3 text-right text-emerald-700">{e.jains_fairness_index}</td>
                      <td className="py-2.5 px-3 text-right">{e.qubits_used || '—'} / {e.qaoa_depth || '—'} / {e.shots || '—'}</td>
                      <td className="py-2.5 px-3 text-right text-amber-700">{e.invalid_candidates_rejected || 0}</td>
                      <td className="py-2.5 px-4 text-right">{e.runtime_ms}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Charts: Objective & Fairness Comparison + QAOA Energy Convergence */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-5">
              <h3 className="text-sm font-bold text-slate-900 mb-3">Objective Score &amp; Demand Satisfaction</h3>
              <div className="h-60">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={activeRun.experiments || []}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="algorithm" tick={{ fontSize: 10 }} />
                    <YAxis tick={{ fontSize: 11 }} />
                    <Tooltip />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Bar dataKey="objective_value" name="Objective Score" fill="#1d4ed8" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="demand_satisfaction_pct" name="Satisfaction (%)" fill="#047857" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-5">
              <h3 className="text-sm font-bold text-slate-900 mb-1">QAOA Classical Parameter Convergence</h3>
              <p className="text-xs text-slate-500 mb-3">Expected QUBO Hamiltonian Energy ⟨H_C(γ, β)⟩ across optimizer iterations</p>
              <div className="h-56">
                {qaoaExp?.convergence?.length > 0 ? (
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={qaoaExp.convergence}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                      <XAxis dataKey="iteration" tick={{ fontSize: 11 }} />
                      <YAxis tick={{ fontSize: 11 }} />
                      <Tooltip />
                      <Line type="monotone" dataKey="expected_energy" name="Expected Energy" stroke="#1d4ed8" strokeWidth={2} dot={{ r: 3 }} />
                    </LineChart>
                  </ResponsiveContainer>
                ) : (
                  <div className="h-full flex items-center justify-center text-xs text-slate-500">
                    No QAOA convergence trace (classical fallback or zero qubits).
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Proposed Allocation Items + Optimization Explanation (Objective & Constraint Decomposition) */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-5">
              <h3 className="text-sm font-bold text-slate-900 mb-3">
                Validated Allocation Plan ({activeRun.selected_solution?.allocations?.length || 0} pair(s))
              </h3>
              {activeRun.selected_solution?.allocations?.length === 0 ? (
                <p className="text-xs text-slate-500">No feasible allocations available for current supply and demand.</p>
              ) : (
                <div className="divide-y divide-slate-100 text-xs">
                  {activeRun.selected_solution.allocations.map((a: any, idx: number) => (
                    <div key={idx} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="font-semibold text-slate-900">
                          {a.food_name} — <span className="font-mono-tabular">{a.allocated_quantity} {a.unit}</span>
                        </div>
                        <div className="text-slate-500">
                          {a.donor_org || a.donor_name} → {a.recipient_org || a.recipient_name} · {a.road_distance_km} km ({a.eta_minutes} min)
                        </div>
                      </div>
                      <div className="font-mono-tabular text-emerald-700 font-semibold">
                        Obj +{a.objective_contribution}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-3 text-xs">
              <div className="flex items-center gap-2 font-bold text-slate-900 text-sm">
                <Cpu className="w-4 h-4 text-blue-700" />
                Optimization Explanation (Objective &amp; Constraints)
              </div>
              <div className="text-slate-600">{activeRun.optimization_explanation?.explanation_method}</div>
              <div className="grid grid-cols-2 gap-2 font-mono-tabular bg-slate-50 p-3 rounded-lg border border-slate-100">
                <div>Urgency: +{activeRun.selected_solution?.objective_breakdown?.urgency_contribution}</div>
                <div>Fairness: +{activeRun.selected_solution?.objective_breakdown?.fairness_contribution}</div>
                <div>Expiry: +{activeRun.selected_solution?.objective_breakdown?.expiry_priority_contribution}</div>
                <div className="text-red-700">Distance: {activeRun.selected_solution?.objective_breakdown?.distance_penalty}</div>
              </div>
              {activeRun.optimization_explanation?.unallocated_items?.length > 0 && (
                <div>
                  <div className="font-semibold text-slate-800 mb-1">Unallocated / Rejected Item Explanations</div>
                  <div className="space-y-1 text-slate-600">
                    {activeRun.optimization_explanation.unallocated_items.slice(0, 5).map((u: any, i: number) => (
                      <div key={i}>
                        <strong className="capitalize">{u.item_type}</strong> ({u.name}): {u.reason}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Experiment History */}
      <div className="bg-white border border-slate-200 rounded-xl p-5">
        <h3 className="text-sm font-bold text-slate-900 mb-3">Quantum Lab Experiment History ({runs.length})</h3>
        {runs.length === 0 ? (
          <p className="text-xs text-slate-500">No Quantum Lab runs recorded yet. Click &quot;Run Quantum Lab Benchmark&quot; above.</p>
        ) : (
          <div className="divide-y divide-slate-100 text-xs">
            {runs.map((r) => (
              <div key={r.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-mono-tabular font-semibold text-slate-900">{r.id.slice(0, 8)}</span>
                  <span className="text-slate-400 mx-1.5">·</span>
                  <span className="font-medium text-slate-800">{r.method_selected}</span>
                  <span className="text-slate-400 mx-1.5">·</span>
                  <span className="text-slate-600">{r.execution_mode}</span>
                  <span className="text-slate-400 mx-1.5">·</span>
                  <span className={r.status === 'committed' ? 'text-emerald-700 font-semibold' : 'text-amber-700 font-semibold'}>
                    {r.status}
                  </span>
                </div>
                <div className="flex items-center gap-3">
                  <span className="font-mono-tabular text-slate-500">{r.items?.length || 0} item(s)</span>
                  {r.status !== 'committed' && r.items?.length > 0 && (
                    <button
                      type="button"
                      onClick={() => handleCommit(r.id)}
                      className="px-2.5 py-1 text-xs font-semibold text-emerald-700 border border-emerald-200 rounded-md hover:bg-emerald-50"
                    >
                      Commit Run
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
