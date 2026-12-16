import { ThemeToggle } from '../components/ThemeToggle';
import React, { useState, useEffect } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { AlertCircle, ArrowLeft, CheckCircle2, Lock, ShieldAlert, UserCheck } from 'lucide-react';
import { Eye, EyeOff } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { ApiError, apiRequest, type AuthUser, type UserRole } from '../lib/api';

const PRESET_LOCATIONS = [
  { label: 'MG Road Central Metro', lat: 12.9756, lng: 77.6066 },
  { label: 'Indiranagar 100ft Rd', lat: 12.9784, lng: 77.6408 },
  { label: 'Shivajinagar Hub', lat: 12.9857, lng: 77.6057 },
  { label: 'Koramangala 4th Block', lat: 12.9352, lng: 77.6245 },
  { label: 'Jayanagar 3rd Block', lat: 12.9299, lng: 77.5824 },
  { label: 'Devanahalli Outer Ring (>25km)', lat: 13.2473, lng: 77.7139 },
];

function AuthShell({ title, subtitle, children }: { title: string; subtitle: string; children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-center py-10 px-4 sm:px-6 lg:px-8">
      <div className="max-w-lg w-full mx-auto">
        <div className="mb-6 flex items-center justify-between">
          <Link to="/" className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-slate-900">
            <ArrowLeft className="w-4 h-4" />
            Back to FoodResQ 2.0
          </Link>
          <div className="flex items-center gap-2.5"><ThemeToggle /><img src="/logo.png" alt="FoodResQ-2.0" className="h-10 w-auto object-contain mix-blend-multiply" /></div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">{title}</h1>
          <p className="mt-1.5 text-sm text-slate-600">{subtitle}</p>
          <div className="mt-6">{children}</div>
        </div>
      </div>
    </div>
  );
}

export function LoginPage() {
  const { setSession, authStatus } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [showLoginPassword, setShowLoginPassword] = useState(false);
  const [error, setError] = useState('');
  const [oauthNotice, setOauthNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
setBusy(true);
    try {
      const res = await apiRequest<{ token: string; user: AuthUser; redirect_to: string }>('/api/auth/login', {
        method: 'POST',
        body: { email, password },
      });
      setSession(res.token, res.user);
      navigate(res.redirect_to, { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to sign in.');
    } finally {
      setBusy(false);
    }
  };

  const handleOAuthClick = (provider: 'google') => {
    const cfg = authStatus?.oauth_providers?.[provider]?.configured;
    if (!cfg) {
      setOauthNotice(
        `Google Sign-In requires ${provider.toUpperCase()}_CLIENT_ID and OAuth callback credentials in the deployment environment. Use Email & Password below or configure OAuth in .env.`,
      );
    } else {
      setOauthNotice('Redirecting to configured Google OAuth provider...');
      window.location.href = '/api/auth/google?mode=login';
    }
  };

  return (
    <AuthShell
      title="Sign in to FoodResQ 2.0"
      subtitle="Role-based access for Admin, Manager, Donor, and Recipient dashboards."
    >
      {authStatus && !authStatus.admin_initialized && (
        <div className="mb-5 p-3.5 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-900 flex items-start gap-2.5">
          <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
          <div>
            <strong>First-Time Setup Required:</strong> No initial Platform Admin has been initialized yet.{' '}
            <Link to="/register?role=admin" className="underline font-semibold">
              Initialize the single Admin account now
            </Link>
            .
          </div>
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1.5">Email Address</label>
          <input
            type="email"
            required
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@organization.org"
            className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
          />
        </div>
        <div>
          <div className="flex items-center justify-between mb-1.5">
            <label className="text-xs font-semibold text-slate-700">Password</label>
            <Link to="/forgot-password" className="text-xs font-medium text-emerald-700 hover:underline">
              Forgot password?
            </Link>
          </div>
          <div className="relative">
              <input
            type={showLoginPassword ? 'text' : 'password'}
            required
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Enter your password"
            className="pr-10 w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
          />
              <button
                type="button"
                onClick={() => setShowLoginPassword((prev) => !prev)}
                aria-label={showLoginPassword ? 'Hide password' : 'Show password'}
                className="absolute inset-y-0 right-0 px-3 flex items-center text-slate-500 hover:text-slate-800"
              >
                {showLoginPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
        </div>

        {error && (
          <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs font-medium text-red-700 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <button
          type="submit"
          disabled={busy}
          className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 rounded-lg transition-colors"
        >
          {busy ? 'Signing in...' : 'Sign In'}
        </button>
      </form>

      <div className="mt-5 pt-5 border-t border-slate-200">
        <div className="text-xs text-slate-500 text-center mb-3">Or continue with configured identity provider</div>
        <div className="grid grid-cols-1 gap-3">
          <button
            type="button"
            onClick={() => handleOAuthClick('google')}
            className="w-full py-2.5 px-4 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors"
          >Login with Google</button>
        </div>
        {oauthNotice && <p className="mt-3 text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg p-2.5">{oauthNotice}</p>}
      </div>

      <p className="mt-6 text-center text-xs text-slate-600">
        New to FoodResQ 2.0?{' '}
        <Link to="/register" className="font-semibold text-emerald-700 hover:underline">
          Create an account
        </Link>
      </p>
    </AuthShell>
  );
}

export function RegisterPage() {
  const { setSession, authStatus, refreshAuthStatus } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const readRegDraft = (r: UserRole) => {
    try {
      const raw = window.sessionStorage.getItem(`frq_register_draft_${r}`);
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  };

  const resolvedInitialRole = (() => {
    const queryRole = searchParams.get('role') as UserRole | null;
    if (queryRole && ['donor', 'recipient', 'manager', 'admin'].includes(queryRole)) return queryRole;
    try {
      const saved = window.sessionStorage.getItem('frq_register_active_role') as UserRole | null;
      if (saved && ['donor', 'recipient', 'manager', 'admin'].includes(saved)) return saved;
    } catch {}
    return authStatus && !authStatus.admin_initialized ? 'admin' : 'donor';
  })();

  const initialDraft = readRegDraft(resolvedInitialRole);

  const [role, setRole] = useState<UserRole>(resolvedInitialRole);
  const [fullName, setFullName] = useState<string>(initialDraft.fullName ?? '');
  const [organizationName, setOrganizationName] = useState<string>(initialDraft.organizationName ?? '');
  const [location, setLocation] = useState<string>(initialDraft.location ?? PRESET_LOCATIONS[0].label);
  const [landmark, setLandmark] = useState<string>(initialDraft.landmark ?? '');
  const [latitude, setLatitude] = useState<number>(initialDraft.latitude ?? PRESET_LOCATIONS[0].lat);
  const [longitude, setLongitude] = useState<number>(initialDraft.longitude ?? PRESET_LOCATIONS[0].lng);
  const [phone, setPhone] = useState<string>(initialDraft.phone ?? '');
  const [beneficiaryCount, setBeneficiaryCount] = useState<string>(initialDraft.beneficiaryCount ?? '80');
  const [dailyCapacity, setDailyCapacity] = useState<string>(initialDraft.dailyCapacity ?? '180');
  const [email, setEmail] = useState<string>(initialDraft.email ?? '');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [error, setError] = useState('');
  const [oauthNotice, setOauthNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const adminLocked = Boolean(authStatus?.admin_initialized);

  useEffect(() => {
    try {
      window.sessionStorage.setItem('frq_register_active_role', role);
      window.sessionStorage.setItem(
        `frq_register_draft_${role}`,
        JSON.stringify({
          fullName,
          organizationName,
          location,
          landmark,
          latitude,
          longitude,
          beneficiaryCount,
          dailyCapacity,
          phone,
          email,
        }),
      );
    } catch {}
  }, [role, fullName, organizationName, location, landmark, latitude, longitude, beneficiaryCount, dailyCapacity, phone, email]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (password !== confirmPassword) {
      setError('Password and Confirm Password do not match. Please enter the exact same password in both fields.');
      return;
    }
    setBusy(true);
    try {
      if (role === 'admin') {
        const res = await apiRequest<{ token: string; user: AuthUser; redirect_to: string }>('/api/auth/admin/initialize', {
          method: 'POST',
          body: {
            email,
            password,
            full_name: fullName || 'Platform Administrator',
            location: landmark.trim() ? `${location.trim()} (Landmark: ${landmark.trim()})` : location.trim(),
            landmark: landmark.trim(),
            auth_provider: 'email',
          },
        });
        await refreshAuthStatus();
        try {
          window.sessionStorage.removeItem(`frq_register_draft_${role}`);
          window.sessionStorage.removeItem('frq_register_active_role');
        } catch {}
        setSession(res.token, res.user);
        navigate(res.redirect_to, { replace: true });
      } else {
        const res = await apiRequest<{ token: string; user: AuthUser; redirect_to: string }>('/api/auth/register', {
          method: 'POST',
          body: {
            role,
            email,
            password,
            full_name: fullName,
            organization_name: organizationName,
            location: landmark.trim() ? `${location.trim()} (Landmark: ${landmark.trim()})` : location.trim(),
            landmark: landmark.trim(),
            latitude: Number(latitude),
            longitude: Number(longitude),
            phone,
            beneficiary_count: Number(beneficiaryCount) || 50,
            daily_capacity: Number(dailyCapacity) || 200,
            auth_provider: 'email',
          },
        });
        try {
          window.sessionStorage.removeItem(`frq_register_draft_${role}`);
          window.sessionStorage.removeItem('frq_register_active_role');
        } catch {}
        setSession(res.token, res.user);
        navigate(res.redirect_to, { replace: true });
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Registration failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell
      title="Create a FoodResQ 2.0 Account"
      subtitle="Select your role below. Admin initialization is single-use; Manager accounts require Admin approval."
    >
      {/* Role Selector */}
      <div className="grid grid-cols-4 gap-1 p-1 bg-slate-100 rounded-lg mb-5">
        {(['donor', 'recipient', 'manager', 'admin'] as UserRole[]).map((r) => (
          <button
            key={r}
            type="button"
            onClick={() => {
              if (r === role) return;
              try {
                window.sessionStorage.setItem(
                  `frq_register_draft_${role}`,
                  JSON.stringify({
                    fullName,
                    organizationName,
                    location,
                    latitude,
                    longitude,
                    beneficiaryCount,
                    dailyCapacity,
                    phone,
                    email,
                  }),
                );
                const rawNext = window.sessionStorage.getItem(`frq_register_draft_${r}`);
                const next = rawNext ? JSON.parse(rawNext) : {};
                setFullName(next.fullName || '');
                setOrganizationName(next.organizationName || '');
                setLocation(next.location || '');
                setLatitude(next.latitude ?? 12.9716);
                setLongitude(next.longitude ?? 77.5946);
                setBeneficiaryCount(next.beneficiaryCount || '50');
                setDailyCapacity(next.dailyCapacity || '180');
                setPhone(next.phone || '');
                setEmail(next.email || '');
                setPassword('');
                setConfirmPassword('');
              } catch {
                setFullName('');
                setOrganizationName('');
                setLocation('');
                setPhone('');
                setEmail('');
                setPassword('');
                setConfirmPassword('');
              }
              setRole(r);
              setError('');
            }}
            className={`py-2 px-2 text-xs font-semibold rounded-md transition-colors capitalize whitespace-nowrap ${
              role === r ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {r}
          </button>
        ))}
      </div>

      {role === 'admin' && adminLocked ? (
        <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg text-sm text-slate-700 space-y-2">
          <div className="flex items-center gap-2 font-semibold text-slate-900">
            <Lock className="w-4 h-4 text-slate-700" />
            Public Admin Registration Permanently Disabled
          </div>
          <p className="text-xs text-slate-600 leading-relaxed">
            The single initial Platform Admin account has already been initialized and locked atomically in the database.
            Additional Admin accounts cannot be created through public registration.
          </p>
          <div className="pt-2 flex gap-3 text-xs">
            <Link to="/login" className="font-semibold text-emerald-700 hover:underline">
              Sign in as Admin
            </Link>
            <span className="text-slate-300">·</span>
            <button type="button" onClick={() => setRole('manager')} className="font-semibold text-slate-700 hover:underline">
              Register as Manager instead
            </button>
          </div>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-4">
          {role === 'admin' && (
            <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-900">
              <strong>One-Time Initial Admin Setup:</strong> Once initialized, public Admin registration is permanently closed.
            </div>
          )}
          {role === 'manager' && (
            <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-900">
              Manager accounts start in <strong>Pending Approval</strong> status until reviewed and configured by the Platform Admin.
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              {role === 'admin' ? 'Admin Full Name' : role === 'manager' ? 'Manager Name *' : role === 'donor' ? 'Donor Name *' : 'Recipient Name *'}
            </label>
            <input
              type="text"
              required
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder={role === 'donor' ? 'e.g., Arjun Mehta' : role === 'recipient' ? 'e.g., Lakshmi Devi' : 'Full name'}
              className="w-full px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
            />
          </div>

          {(role === 'donor' || role === 'recipient') && (
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                {role === 'donor' ? 'Organization / Shop / Hotel Name *' : 'Organization Name *'}
              </label>
              <input
                type="text"
                required
                value={organizationName}
                onChange={(e) => setOrganizationName(e.target.value)}
                placeholder={role === 'donor' ? 'e.g., Grand Horizon Hotel Kitchen' : 'e.g., Hope Community Shelter'}
                className="w-full px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                {role === 'manager' ? 'Manager Location *' : 'Location *'}
              </label>
              <input
                type="text"
                required
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                placeholder="Street / District / City"
                className="w-full px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Landmark</label>
              <input
                type="text"
                value={landmark}
                onChange={(e) => setLandmark(e.target.value)}
                placeholder="e.g., Near Central Metro Gate 2"
                className="w-full px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </div>
          </div>

          {(role === 'donor' || role === 'recipient') && (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Latitude</label>
                <input
                  type="number"
                  step="0.0001"
                  value={latitude}
                  onChange={(e) => setLatitude(Number(e.target.value))}
                  className="w-full px-3 py-2 text-sm font-mono-tabular bg-white border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Longitude</label>
                <input
                  type="number"
                  step="0.0001"
                  value={longitude}
                  onChange={(e) => setLongitude(Number(e.target.value))}
                  className="w-full px-3 py-2 text-sm font-mono-tabular bg-white border border-slate-300 rounded-lg"
                />
              </div>
            </div>
          )}

          {role === 'recipient' && (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Beneficiaries Served</label>
                <input
                  type="number"
                  min="1"
                  value={beneficiaryCount}
                  onChange={(e) => setBeneficiaryCount(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono-tabular bg-white border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Daily Capacity (units)</label>
                <input
                  type="number"
                  min="1"
                  value={dailyCapacity}
                  onChange={(e) => setDailyCapacity(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono-tabular bg-white border border-slate-300 rounded-lg"
                />
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Email Address *</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="account@org.org"
                className="w-full px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                {role === 'admin' ? 'Contact Phone' : 'Contact Phone *'}
              </label>
              <input
                type="tel"
                required={role !== 'admin'}
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+91-9876543210"
                className="w-full px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </div>
          </div>

          <div className="space-y-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Password * <span className="font-normal text-slate-500">(min 8 chars, upper, lower, number, symbol)</span>
              </label>
              <div className="relative">
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="StrongPassword@2026!"
                  className="w-full px-3.5 py-2 pr-10 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute inset-y-0 right-0 px-3 flex items-center text-slate-500 hover:text-slate-800"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Confirm Password *
              </label>
              <div className="relative">
                <input
                  type={showConfirmPassword ? 'text' : 'password'}
                  required
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Re-enter your password"
                  className={`w-full px-3.5 py-2 pr-10 text-sm bg-white border rounded-lg focus:outline-none focus:ring-2 ${
                    confirmPassword && password !== confirmPassword
                      ? 'border-red-400 focus:ring-red-500'
                      : 'border-slate-300 focus:ring-emerald-600'
                  }`}
                />
                <button
                  type="button"
                  onClick={() => setShowConfirmPassword((prev) => !prev)}
                  aria-label={showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'}
                  className="absolute inset-y-0 right-0 px-3 flex items-center text-slate-500 hover:text-slate-800"
                >
                  {showConfirmPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
              {confirmPassword && password !== confirmPassword && (
                <p className="mt-1 text-[11px] font-medium text-red-600">
                  Passwords do not match.
                </p>
              )}
            </div>
          </div>

          {error && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs font-medium text-red-700 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={busy}
            className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 rounded-lg transition-colors flex items-center justify-center gap-2"
          >
            <UserCheck className="w-4 h-4" />
            {busy ? 'Creating Account...' : role === 'admin' ? 'Initialize Single Platform Admin' : `Register as ${role.charAt(0).toUpperCase() + role.slice(1)}`}
          </button>

          <div className="mt-5 pt-4 border-t border-slate-100 space-y-3">
            <div className="relative flex justify-center text-xs">
              <span className="px-2 bg-white text-slate-500">Or continue with configured identity provider</span>
            </div>
            <button
              type="button"
              onClick={() => {
                const params = new URLSearchParams({
                  mode: role === 'admin' ? 'admin_init' : role,
                  location: location.trim(),
                  organization_name: organizationName.trim(),
                });
                window.location.href = `/api/auth/google?${params.toString()}`;
              }}
              className="w-full py-2.5 px-4 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors"
            >
              Sign Up with Google
            </button>
          </div>
          
          {oauthNotice && <p className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg p-2.5">{oauthNotice}</p>}
        </form>
      )}

      <p className="mt-5 text-center text-xs text-slate-600">
        Already have an account?{' '}
        <Link to="/login" className="font-semibold text-emerald-700 hover:underline">
          Sign in
        </Link>
      </p>
    </AuthShell>
  );
}

export function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [result, setResult] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const res = await apiRequest<{ message: string }>('/api/auth/forgot-password', {
        method: 'POST',
        body: { email },
      });
      setResult(res.message);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to initiate password reset.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell
      title="Forgot Password"
      subtitle="Enter your registered email to initiate a time-limited, single-use reset flow."
    >
      {result ? (
        <div className="space-y-4">
          <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-lg text-sm text-emerald-900 flex items-start gap-2.5">
            <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
            <span>{result}</span>
          </div>
          <div className="flex items-center justify-between text-xs">
            <Link to="/reset-password" className="font-semibold text-emerald-700 hover:underline">
              Have a reset token? Proceed to Reset Password
            </Link>
            <Link to="/login" className="font-medium text-slate-600 hover:underline">
              Return to Login
            </Link>
          </div>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">Registered Email</label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@organization.org"
              className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
            />
          </div>
          {error && <p className="text-xs font-medium text-red-600">{error}</p>}
          <button
            type="submit"
            disabled={busy}
            className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg"
          >
            {busy ? 'Sending Reset Request...' : 'Request Password Reset'}
          </button>
          <p className="text-xs text-slate-500">
            Accounts created via Google Sign-In must recover credentials directly through Google.
          </p>
        </form>
      )}
    </AuthShell>
  );
}

export function ResetPasswordPage() {
  const [searchParams] = useSearchParams();
  const [token, setToken] = useState(searchParams.get('token') || '');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      await apiRequest('/api/auth/reset-password', {
        method: 'POST',
        body: { token, new_password: newPassword, confirm_password: confirmPassword },
      });
      setDone(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Password reset failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell
      title="Reset Password"
      subtitle="Enter your single-use reset token and choose a strong new password."
    >
      {done ? (
        <div className="space-y-4">
          <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-lg text-sm text-emerald-900">
            Your password has been securely updated and prior sessions have been invalidated.
          </div>
          <Link to="/login" className="block text-center py-2.5 px-4 text-sm font-semibold text-white bg-emerald-700 rounded-lg">
            Sign In with New Password
          </Link>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">Reset Token</label>
            <input
              type="text"
              required
              value={token}
              onChange={(e) => setToken(e.target.value)}
              placeholder="Paste token from reset link"
              className="w-full px-3.5 py-2.5 text-sm font-mono-tabular bg-white border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">New Password</label>
            <div className="relative">
              <input
                type={showNewPassword ? 'text' : 'password'}
                required
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Min 8 chars, upper, lower, number, symbol"
                className="w-full px-3.5 py-2.5 pr-10 text-sm bg-white border border-slate-300 rounded-lg"
              />
              <button
                type="button"
                onClick={() => setShowNewPassword((v) => !v)}
                aria-label={showNewPassword ? 'Hide new password' : 'Show new password'}
                className="absolute inset-y-0 right-0 flex items-center px-3 text-slate-500 hover:text-slate-700"
              >
                {showNewPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">Confirm New Password</label>
            <div className="relative">
              <input
                type={showConfirmPassword ? 'text' : 'password'}
                required
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Re-enter new password"
                className="w-full px-3.5 py-2.5 pr-10 text-sm bg-white border border-slate-300 rounded-lg"
              />
              <button
                type="button"
                onClick={() => setShowConfirmPassword((v) => !v)}
                aria-label={showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'}
                className="absolute inset-y-0 right-0 flex items-center px-3 text-slate-500 hover:text-slate-700"
              >
                {showConfirmPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>
          {error && <p className="text-xs font-medium text-red-600">{error}</p>}
          <button
            type="submit"
            disabled={busy}
            className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg"
          >
            {busy ? 'Updating Password...' : 'Update Password'}
          </button>
        </form>
      )}
    </AuthShell>
  );
}
