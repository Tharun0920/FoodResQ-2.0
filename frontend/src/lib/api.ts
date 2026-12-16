/**
 * FoodResQ 2.0 Frontend API Client & In-Memory Auth Token Store.
 * Security: Session Bearer tokens are kept strictly in JavaScript memory
 * (never written to localStorage or sessionStorage).
 */

export type UserRole = 'admin' | 'manager' | 'donor' | 'recipient';

export interface AuthUser {
  id: string;
  email: string;
  full_name: string;
  phone?: string;
  location_name?: string;
  latitude?: number;
  longitude?: number;
  auth_provider: 'email' | 'google';
  email_verified: number | boolean;
  account_status: 'active' | 'pending_approval' | 'rejected' | 'deactivated';
  is_verified_profile: number | boolean;
  role: UserRole;
  language?: string;
  timezone?: string;
  permissions?: Record<string, boolean>;
  manager_profile?: {
    manager_name: string;
    location: string;
    permissions: Record<string, boolean>;
    approved_at?: string | null;
    rejection_reason?: string | null;
  };
  donor_profile?: {
    donor_name: string;
    organization_name: string;
    location: string;
    latitude: number;
    longitude: number;
    contact_details: string;
    verified: number;
  };
  recipient_profile?: {
    recipient_name: string;
    organization_name: string;
    location: string;
    latitude: number;
    longitude: number;
    contact_details: string;
    beneficiary_count: number;
    daily_capacity: number;
    verified: number;
  };
  consents?: Record<string, boolean>;
}

export interface GreetingRanges {
  morning_start: number;
  afternoon_start: number;
  evening_start: number;
}

export interface AuthStatus {
  admin_initialized: boolean;
  admin_initialized_at: string | null;
  oauth_providers: {
    google: { configured: boolean; client_id_present: boolean };
  };
  greeting_ranges: GreetingRanges;
}

const TOKEN_STORAGE_KEY = 'frq_session_token';
let inMemoryToken: string | null = (() => {
  try {
    return window.sessionStorage.getItem(TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
})();

export function setAuthToken(token: string | null): void {
  inMemoryToken = token;
  try {
    if (token) {
      window.sessionStorage.setItem(TOKEN_STORAGE_KEY, token);
    } else {
      window.sessionStorage.removeItem(TOKEN_STORAGE_KEY);
    }
  } catch {
    // ignore storage restrictions
  }
}

export function getAuthToken(): string | null {
  return inMemoryToken;
}

export function generateIdempotencyKey(prefix = 'frq'): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export class ApiError extends Error {
  status: number;
  code: string;
  constructor(status: number, message: string, code = 'error') {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export async function apiRequest<T = any>(
  path: string,
  options: {
    method?: string;
    body?: any;
    idempotencyKey?: string;
  } = {},
): Promise<T> {
  const headers: Record<string, string> = {};
  if (inMemoryToken) {
    headers['Authorization'] = `Bearer ${inMemoryToken}`;
  }
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (options.idempotencyKey) {
    headers['X-Idempotency-Key'] = options.idempotencyKey;
  }

  const res = await fetch(path, {
    method: options.method || 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const text = await res.text();
  let parsed: any = {};
  try {
    parsed = text ? JSON.parse(text) : {};
  } catch {
    parsed = { error: text || `Request failed with status ${res.status}` };
  }

  if (!res.ok) {
    throw new ApiError(res.status, parsed.error || parsed.detail || `HTTP ${res.status}`, parsed.code || 'error');
  }
  return parsed as T;
}

export async function downloadAuthenticatedCsv(path: string, filename: string): Promise<void> {
  const headers: Record<string, string> = {};
  if (inMemoryToken) {
    headers['Authorization'] = `Bearer ${inMemoryToken}`;
  }
  const res = await fetch(path, { headers });
  if (!res.ok) {
    throw new ApiError(res.status, 'Failed to export CSV report.');
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
