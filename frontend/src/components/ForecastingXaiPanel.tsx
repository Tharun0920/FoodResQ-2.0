import React, { useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Play, RefreshCw } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { ApiError, apiRequest } from '../lib/api';

const MODELS = [
  { id: 'xgboost_regularized', label: 'XGBoost-Style Regularized GBDT' },
  { id: 'gradient_boosting', label: 'Gradient Boosting' },
  { id: 'random_forest', label: 'Random Forest' },
  { id: 'linear_regression', label: 'Ridge Linear Regression' },
  { id: 'seasonal_holt_winters', label: 'Seasonal Time-Series (Holt-Winters)' },
];

export function ForecastingXaiPanel() {
  const { user } = useAuth();
  const [targetType, setTargetType] = useState<'surplus' | 'demand'>('surplus');
  const [modelChoice, setModelChoice] = useState('xgboost_regularized');
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [training, setTraining] = useState(false);
  const [error, setError] = useState('');
  const [selectedForecastIdx, setSelectedForecastIdx] = useState(0);

  const loadSummary = async (target: 'surplus' | 'demand') => {
    setLoading(true);
    setError('');
    try {
      const res = await apiRequest(`/api/forecasting?target_type=${target}`);
      setData(res);
      setSelectedForecastIdx(0);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load forecasting summary.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadSummary(targetType);
  }, [targetType]);

  const handleTrain = async () => {
    setTraining(true);
    setError('');
    try {
      // Execute via background worker queue and poll until complete
      const job = await apiRequest<{ job_id: string }>('/api/forecasting/train', {
        method: 'POST',
        body: { target_type: targetType, model_choice: modelChoice, horizon_days: 7, async: true },
      });
      for (let i = 0; i < 40; i++) {
        await new Promise((r) => setTimeout(r, 400));
        const st = await apiRequest<{ status: string; error_message?: string }>(`/api/jobs/${job.job_id}`);
        if (st.status === 'completed') break;
        if (st.status === 'failed') throw new Error(st.error_message || 'Training worker failed.');
      }
      await loadSummary(targetType);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Training failed.');
    } finally {
      setTraining(false);
    }
  };

  const canTrain = user?.role === 'admin' || user?.role === 'manager';
  const activeDaily = data?.daily_forecasts?.[selectedForecastIdx];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">ML Surplus &amp; Demand Forecasting + Exact SHAP Explainability</h2>
          <p className="text-sm text-slate-600 mt-0.5">
            Chronological 80/20 time-based validation with zero leakage, real MAE/RMSE/R²/MAPE metrics, and exact Shapley Value feature attributions.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            {(['surplus', 'demand'] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setTargetType(t)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md capitalize transition-colors ${
                  targetType === t ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {t} Forecast
              </button>
            ))}
          </div>

          {canTrain && (
            <>
              <select
                value={modelChoice}
                onChange={(e) => setModelChoice(e.target.value)}
                className="text-xs font-medium bg-white border border-slate-300 rounded-lg px-3 py-2"
              >
                {MODELS.map((m) => (
                  <option key={m.id} value={m.id}>{m.label}</option>
                ))}
              </select>
              <button
                type="button"
                disabled={training}
                onClick={handleTrain}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 rounded-lg whitespace-nowrap"
              >
                {training ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
                {training ? 'Training Worker...' : 'Train & Evaluate Model'}
              </button>
            </>
          )}
        </div>
      </div>

      {error && <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs font-medium text-red-700">{error}</div>}

      {loading ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-xs text-slate-500">Loading model evaluations...</div>
      ) : !data?.trained ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-3">
          <div className="text-sm font-semibold text-slate-900">
            No {targetType} forecasting model has been trained yet.
          </div>
          <p className="text-xs text-slate-600 max-w-md mx-auto">
            FoodResQ 2.0 never fabricates prediction metrics. Run the chronological ML training worker to evaluate all 5 models and compute exact SHAP values.
          </p>
          {canTrain && (
            <button
              type="button"
              disabled={training}
              onClick={handleTrain}
              className="px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg"
            >
              {training ? 'Training...' : `Run Initial ${targetType.toUpperCase()} Training`}
            </button>
          )}
        </div>
      ) : (
        <>
          {/* Evaluation KPIs */}
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs text-slate-500">Active Model</div>
              <div className="mt-1 text-sm font-bold text-slate-900 truncate">{data.model_name}</div>
              <div className="text-[11px] font-mono-tabular text-slate-500 mt-0.5">{data.version_tag} · Drift: {data.drift_status}</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs text-slate-500">Validation MAE</div>
              <div className="mt-1 text-2xl font-bold font-mono-tabular text-slate-900">{data.metrics.mae}</div>
              <div className="text-[11px] text-slate-500 mt-0.5">Held-out future window</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs text-slate-500">Validation RMSE</div>
              <div className="mt-1 text-2xl font-bold font-mono-tabular text-slate-900">{data.metrics.rmse}</div>
              <div className="text-[11px] text-slate-500 mt-0.5">Root mean squared error</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs text-slate-500">Validation R²</div>
              <div className="mt-1 text-2xl font-bold font-mono-tabular text-emerald-700">{data.metrics.r2}</div>
              <div className="text-[11px] text-slate-500 mt-0.5">Explained variance</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs text-slate-500">Validation MAPE</div>
              <div className="mt-1 text-2xl font-bold font-mono-tabular text-slate-900">{data.metrics.mape}%</div>
              <div className="text-[11px] text-slate-500 mt-0.5">Mean absolute % error</div>
            </div>
          </div>

          {/* Charts Row: Actual vs Predicted + Global SHAP */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-5">
              <h3 className="text-sm font-bold text-slate-900">Actual vs. Predicted ({targetType} validation window)</h3>
              <p className="text-xs text-slate-500 mb-4">
                Chronological split: Train {data.dataset_version?.train_period?.join(' → ')} · Validation {data.dataset_version?.validation_period?.join(' → ')}
              </p>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={data.actual_vs_predicted || []}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                    <YAxis tick={{ fontSize: 11 }} />
                    <Tooltip />
                    <Legend wrapperStyle={{ fontSize: 12 }} />
                    <Line type="monotone" dataKey="actual" name="Actual Observed" stroke="#0f172a" strokeWidth={2} dot={{ r: 3 }} />
                    <Line type="monotone" dataKey="predicted" name="Model Predicted" stroke="#047857" strokeWidth={2} strokeDasharray="4 4" dot={{ r: 3 }} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5">
              <h3 className="text-sm font-bold text-slate-900">Global SHAP Feature Importance</h3>
              <p className="text-xs text-slate-500 mb-4">Exact mean |Shapley Value| across validation samples</p>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.global_shap || []} layout="vertical" margin={{ left: 20 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis type="number" tick={{ fontSize: 11 }} />
                    <YAxis type="category" dataKey="label" width={135} tick={{ fontSize: 10 }} />
                    <Tooltip />
                    <Bar dataKey="mean_abs_shap" name="Mean |SHAP|" fill="#1d4ed8" radius={[0, 4, 4, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          {/* 5-Model Benchmark Table + Local Prediction SHAP Waterfall */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-5">
              <h3 className="text-sm font-bold text-slate-900 mb-3">5-Model Chronological Comparison</h3>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-2 pr-3">Model</th>
                      <th className="py-2 px-2 text-right">MAE</th>
                      <th className="py-2 px-2 text-right">RMSE</th>
                      <th className="py-2 px-2 text-right">R²</th>
                      <th className="py-2 pl-2 text-right">MAPE</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 font-mono-tabular">
                    {Object.entries(data.all_model_benchmarks || {}).map(([name, m]: [string, any]) => (
                      <tr key={name} className={name === data.model_name ? 'bg-emerald-50/60 font-semibold' : ''}>
                        <td className="py-2 pr-3 font-sans text-slate-900">{name}</td>
                        <td className="py-2 px-2 text-right">{m.mae}</td>
                        <td className="py-2 px-2 text-right">{m.rmse}</td>
                        <td className="py-2 px-2 text-right">{m.r2}</td>
                        <td className="py-2 pl-2 text-right">{m.mape}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {data.dataset_version && (
                <div className="mt-4 pt-3 border-t border-slate-100 text-[11px] text-slate-500">
                  Data Quality Audit: {data.dataset_version.valid_rows}/{data.dataset_version.row_count} valid rows ·
                  Missing dropped: {data.dataset_version.issues?.missing_values_dropped || 0} ·
                  Duplicates removed: {data.dataset_version.issues?.duplicates_removed || 0}
                </div>
              )}
            </div>

            <div className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-5">
              <div className="flex items-center justify-between gap-2 mb-3">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">Local SHAP Prediction Explanation</h3>
                  <p className="text-xs text-slate-500">
                    Exact additive decomposition: base + Σ(SHAP) = forecast
                  </p>
                </div>
                <select
                  value={selectedForecastIdx}
                  onChange={(e) => setSelectedForecastIdx(Number(e.target.value))}
                  className="text-xs border border-slate-300 rounded-md px-2 py-1"
                >
                  {(data.daily_forecasts || []).slice(0, 12).map((f: any, idx: number) => (
                    <option key={f.id || idx} value={idx}>
                      {f.forecast_date} · {f.category_name} · {f.location_zone}
                    </option>
                  ))}
                </select>
              </div>
              {activeDaily?.shap_explanation && (
                <>
                  <div className="text-xs text-slate-600 mb-3 font-mono-tabular">
                    Base Value: <strong>{activeDaily.shap_explanation.base_value}</strong> → Forecast:{' '}
                    <strong className="text-emerald-700">{activeDaily.predicted_quantity}</strong> (95% CI: [{activeDaily.lower_bound}, {activeDaily.upper_bound}])
                  </div>
                  <div className="h-48">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={activeDaily.shap_explanation.contributions || []} layout="vertical" margin={{ left: 20 }}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                        <XAxis type="number" tick={{ fontSize: 11 }} />
                        <YAxis type="category" dataKey="label" width={135} tick={{ fontSize: 10 }} />
                        <Tooltip />
                        <Bar dataKey="shap_value" name="SHAP Contribution">
                          {(activeDaily.shap_explanation.contributions || []).map((entry: any, idx: number) => (
                            <Cell key={idx} fill={entry.shap_value >= 0 ? '#047857' : '#dc2626'} />
                          ))}
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </>
              )}
            </div>
          </div>

          {/* Weekly Aggregated Forecast Table */}
          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <h3 className="text-sm font-bold text-slate-900 mb-3">7-Day Weekly Aggregated {targetType === 'surplus' ? 'Surplus' : 'Demand'} Forecasts</h3>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 pr-4">Location Zone</th>
                    <th className="py-2 px-3">Food Category</th>
                    <th className="py-2 px-3 text-right">Predicted Weekly Qty</th>
                    <th className="py-2 pl-3 text-right">95% Uncertainty Interval</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(data.weekly_forecasts || []).map((w: any, idx: number) => (
                    <tr key={w.id || idx}>
                      <td className="py-2 pr-4 font-medium text-slate-900">{w.location_zone}</td>
                      <td className="py-2 px-3 text-slate-700">{w.category_name}</td>
                      <td className="py-2 px-3 text-right font-mono-tabular font-semibold text-emerald-700">{w.predicted_quantity}</td>
                      <td className="py-2 pl-3 text-right font-mono-tabular text-slate-500">[{w.lower_bound} — {w.upper_bound}]</td>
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
