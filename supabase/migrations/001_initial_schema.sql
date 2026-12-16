-- =============================================================================
-- FoodResQ 2.0 — Supabase PostgreSQL Initial Schema Migration (001)
-- UUID primary keys, Foreign Keys, CHECK constraints, Singleton Admin Lock,
-- Atomic Inventory & Verification tables, Audit Logs.
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- Singleton lock enforcing strictly ONE initial Admin at the PostgreSQL layer
CREATE TABLE IF NOT EXISTS public.admin_singleton_lock (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    admin_user_id UUID NOT NULL UNIQUE,
    initialized_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    auth_provider TEXT NOT NULL DEFAULT 'email',
    recovery_events_count INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS public.profiles (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email TEXT NOT NULL UNIQUE,
    full_name TEXT NOT NULL,
    phone TEXT DEFAULT '',
    location_name TEXT NOT NULL DEFAULT '',
    latitude DOUBLE PRECISION,
    longitude DOUBLE PRECISION,
    auth_provider TEXT NOT NULL DEFAULT 'email' CHECK (auth_provider IN ('email', 'google')),
    email_verified BOOLEAN NOT NULL DEFAULT FALSE,
    account_status TEXT NOT NULL DEFAULT 'active' CHECK (account_status IN ('active', 'pending_approval', 'rejected', 'deactivated')),
    is_verified_profile BOOLEAN NOT NULL DEFAULT FALSE,
    deleted_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.user_roles (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL UNIQUE REFERENCES public.profiles(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK (role IN ('admin', 'manager', 'donor', 'recipient')),
    assigned_by TEXT,
    assigned_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.user_preferences (
    user_id UUID PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
    language TEXT NOT NULL DEFAULT 'en',
    timezone TEXT NOT NULL DEFAULT 'auto',
    email_notifications BOOLEAN NOT NULL DEFAULT TRUE,
    voice_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.organizations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL,
    org_type TEXT NOT NULL CHECK (org_type IN ('donor_org', 'recipient_org', 'operations')),
    address TEXT NOT NULL DEFAULT '',
    latitude DOUBLE PRECISION,
    longitude DOUBLE PRECISION,
    verified BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.manager_profiles (
    user_id UUID PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
    manager_name TEXT NOT NULL,
    location TEXT NOT NULL,
    permissions_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    approved_by UUID REFERENCES public.profiles(id),
    approved_at TIMESTAMPTZ,
    rejection_reason TEXT
);

CREATE TABLE IF NOT EXISTS public.donor_profiles (
    user_id UUID PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
    donor_name TEXT NOT NULL,
    organization_name TEXT NOT NULL,
    organization_id UUID REFERENCES public.organizations(id),
    location TEXT NOT NULL,
    latitude DOUBLE PRECISION NOT NULL,
    longitude DOUBLE PRECISION NOT NULL,
    contact_details TEXT DEFAULT '',
    verified BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE TABLE IF NOT EXISTS public.recipient_profiles (
    user_id UUID PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
    recipient_name TEXT NOT NULL,
    organization_name TEXT NOT NULL,
    organization_id UUID REFERENCES public.organizations(id),
    location TEXT NOT NULL,
    latitude DOUBLE PRECISION NOT NULL,
    longitude DOUBLE PRECISION NOT NULL,
    contact_details TEXT DEFAULT '',
    beneficiary_count INTEGER NOT NULL DEFAULT 50 CHECK (beneficiary_count >= 1),
    daily_capacity NUMERIC(12,2) NOT NULL DEFAULT 200 CHECK (daily_capacity > 0),
    verified BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE TABLE IF NOT EXISTS public.account_approvals (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    requested_role TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected')),
    reviewed_by UUID REFERENCES public.profiles(id),
    notes TEXT DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    reviewed_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS public.food_categories (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    default_storage TEXT NOT NULL,
    max_shelf_life_hours INTEGER NOT NULL,
    description TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS public.donations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    donor_id UUID NOT NULL REFERENCES public.profiles(id),
    food_name TEXT NOT NULL,
    category_id TEXT NOT NULL REFERENCES public.food_categories(id),
    quantity NUMERIC(12,2) NOT NULL CHECK (quantity > 0),
    remaining_quantity NUMERIC(12,2) NOT NULL CHECK (remaining_quantity >= 0),
    unit TEXT NOT NULL CHECK (unit IN ('plates', 'kilograms', 'pieces')),
    preparation_date TIMESTAMPTZ NOT NULL,
    available_from TIMESTAMPTZ NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    pickup_location TEXT NOT NULL,
    latitude DOUBLE PRECISION NOT NULL,
    longitude DOUBLE PRECISION NOT NULL,
    storage_conditions TEXT NOT NULL,
    allergens TEXT DEFAULT 'None declared',
    additional_info TEXT DEFAULT '',
    safety_status TEXT NOT NULL DEFAULT 'eligible' CHECK (safety_status IN ('eligible', 'ineligible', 'recalled', 'expired')),
    status TEXT NOT NULL DEFAULT 'pending',
    idempotency_key TEXT UNIQUE,
    deleted_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.food_inventory (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    donation_id UUID NOT NULL UNIQUE REFERENCES public.donations(id) ON DELETE CASCADE,
    category_id TEXT NOT NULL REFERENCES public.food_categories(id),
    food_name TEXT NOT NULL,
    unit TEXT NOT NULL,
    total_quantity NUMERIC(12,2) NOT NULL CHECK (total_quantity > 0),
    available_quantity NUMERIC(12,2) NOT NULL CHECK (available_quantity >= 0),
    reserved_quantity NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (reserved_quantity >= 0),
    allocated_quantity NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (allocated_quantity >= 0),
    expires_at TIMESTAMPTZ NOT NULL,
    storage_conditions TEXT NOT NULL,
    allergens TEXT DEFAULT '',
    safety_eligible BOOLEAN NOT NULL DEFAULT TRUE,
    is_recalled BOOLEAN NOT NULL DEFAULT FALSE,
    recall_reason TEXT DEFAULT '',
    traceability_code TEXT NOT NULL UNIQUE,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.food_requests (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    recipient_id UUID NOT NULL REFERENCES public.profiles(id),
    food_name TEXT NOT NULL,
    category_id TEXT NOT NULL REFERENCES public.food_categories(id),
    required_quantity NUMERIC(12,2) NOT NULL CHECK (required_quantity > 0),
    fulfilled_quantity NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (fulfilled_quantity >= 0),
    unit TEXT NOT NULL CHECK (unit IN ('plates', 'kilograms', 'pieces')),
    required_by TIMESTAMPTZ NOT NULL,
    delivery_location TEXT NOT NULL,
    latitude DOUBLE PRECISION NOT NULL,
    longitude DOUBLE PRECISION NOT NULL,
    urgency TEXT NOT NULL CHECK (urgency IN ('low', 'medium', 'high', 'critical')),
    priority_score DOUBLE PRECISION NOT NULL DEFAULT 0.5,
    additional_info TEXT DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending',
    idempotency_key TEXT UNIQUE,
    deleted_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.surplus_forecasts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    model_version_id UUID NOT NULL,
    forecast_date DATE NOT NULL,
    horizon TEXT NOT NULL CHECK (horizon IN ('daily', 'weekly')),
    category_id TEXT NOT NULL REFERENCES public.food_categories(id),
    location_zone TEXT NOT NULL,
    predicted_quantity NUMERIC(12,2) NOT NULL,
    lower_bound NUMERIC(12,2) NOT NULL,
    upper_bound NUMERIC(12,2) NOT NULL,
    shap_explanation_json JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.demand_forecasts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    model_version_id UUID NOT NULL,
    forecast_date DATE NOT NULL,
    horizon TEXT NOT NULL CHECK (horizon IN ('daily', 'weekly')),
    category_id TEXT NOT NULL REFERENCES public.food_categories(id),
    location_zone TEXT NOT NULL,
    predicted_quantity NUMERIC(12,2) NOT NULL,
    lower_bound NUMERIC(12,2) NOT NULL,
    upper_bound NUMERIC(12,2) NOT NULL,
    shap_explanation_json JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.model_versions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    target_type TEXT NOT NULL CHECK (target_type IN ('surplus', 'demand')),
    model_name TEXT NOT NULL,
    version_tag TEXT NOT NULL,
    params_json JSONB NOT NULL,
    metrics_json JSONB NOT NULL,
    global_shap_json JSONB NOT NULL,
    drift_status TEXT NOT NULL DEFAULT 'nominal',
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.model_metrics (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    model_version_id UUID NOT NULL REFERENCES public.model_versions(id) ON DELETE CASCADE,
    mae DOUBLE PRECISION NOT NULL,
    rmse DOUBLE PRECISION NOT NULL,
    r2 DOUBLE PRECISION NOT NULL,
    mape DOUBLE PRECISION NOT NULL,
    validation_samples INTEGER NOT NULL,
    actual_vs_predicted_json JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.matching_results (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    run_batch_id UUID NOT NULL,
    donation_id UUID NOT NULL REFERENCES public.donations(id),
    request_id UUID NOT NULL REFERENCES public.food_requests(id),
    donor_id UUID NOT NULL REFERENCES public.profiles(id),
    recipient_id UUID NOT NULL REFERENCES public.profiles(id),
    eligible BOOLEAN NOT NULL,
    matching_score DOUBLE PRECISION NOT NULL,
    road_distance_km DOUBLE PRECISION,
    eta_minutes DOUBLE PRECISION,
    routing_provider TEXT NOT NULL,
    explanation_json JSONB NOT NULL,
    rejection_reason TEXT DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.allocation_runs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    initiated_by UUID NOT NULL REFERENCES public.profiles(id),
    method_selected TEXT NOT NULL,
    execution_mode TEXT NOT NULL,
    status TEXT NOT NULL,
    config_json JSONB NOT NULL,
    benchmark_json JSONB NOT NULL,
    explanation_json JSONB NOT NULL,
    fallback_reason TEXT DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    committed_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS public.allocation_items (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    run_id UUID NOT NULL REFERENCES public.allocation_runs(id) ON DELETE CASCADE,
    donation_id UUID NOT NULL REFERENCES public.donations(id),
    request_id UUID NOT NULL REFERENCES public.food_requests(id),
    donor_id UUID NOT NULL REFERENCES public.profiles(id),
    recipient_id UUID NOT NULL REFERENCES public.profiles(id),
    allocated_quantity NUMERIC(12,2) NOT NULL CHECK (allocated_quantity > 0),
    unit TEXT NOT NULL,
    road_distance_km DOUBLE PRECISION NOT NULL CHECK (road_distance_km <= 25.0),
    eta_minutes DOUBLE PRECISION NOT NULL,
    objective_contribution DOUBLE PRECISION NOT NULL,
    explanation_json JSONB NOT NULL,
    committed BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE TABLE IF NOT EXISTS public.optimization_experiments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    run_id UUID NOT NULL REFERENCES public.allocation_runs(id) ON DELETE CASCADE,
    algorithm TEXT NOT NULL,
    execution_class TEXT NOT NULL,
    objective_value DOUBLE PRECISION NOT NULL,
    feasible BOOLEAN NOT NULL,
    runtime_ms DOUBLE PRECISION NOT NULL,
    demand_satisfaction_pct DOUBLE PRECISION NOT NULL,
    unmet_demand DOUBLE PRECISION NOT NULL,
    allocated_quantity DOUBLE PRECISION NOT NULL,
    jains_fairness_index DOUBLE PRECISION NOT NULL,
    qaoa_depth INTEGER DEFAULT 0,
    shots INTEGER DEFAULT 0,
    qubits_used INTEGER DEFAULT 0,
    invalid_candidates_rejected INTEGER DEFAULT 0,
    convergence_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.transactions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    transaction_code TEXT NOT NULL UNIQUE,
    allocation_run_id UUID NOT NULL REFERENCES public.allocation_runs(id),
    allocation_item_id UUID NOT NULL UNIQUE REFERENCES public.allocation_items(id),
    donation_id UUID NOT NULL REFERENCES public.donations(id),
    request_id UUID NOT NULL REFERENCES public.food_requests(id),
    donor_id UUID NOT NULL REFERENCES public.profiles(id),
    recipient_id UUID NOT NULL REFERENCES public.profiles(id),
    food_name TEXT NOT NULL,
    category_name TEXT NOT NULL,
    allocated_quantity NUMERIC(12,2) NOT NULL CHECK (allocated_quantity > 0),
    unit TEXT NOT NULL,
    allocation_method TEXT NOT NULL,
    road_distance_km DOUBLE PRECISION NOT NULL CHECK (road_distance_km <= 25.0),
    eta_minutes DOUBLE PRECISION NOT NULL,
    optimization_summary_json JSONB NOT NULL,
    status TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.transaction_verifications (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    transaction_id UUID NOT NULL UNIQUE REFERENCES public.transactions(id) ON DELETE CASCADE,
    code_hash TEXT NOT NULL,
    code_salt TEXT NOT NULL,
    active_code_fingerprint TEXT NOT NULL,
    recipient_ciphertext TEXT,
    status TEXT NOT NULL CHECK (status IN ('active', 'verified', 'expired', 'locked', 'revoked')),
    attempts INTEGER NOT NULL DEFAULT 0,
    max_attempts INTEGER NOT NULL DEFAULT 5,
    expires_at TIMESTAMPTZ NOT NULL,
    verified_at TIMESTAMPTZ,
    verified_by UUID REFERENCES public.profiles(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.transaction_status_history (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    transaction_id UUID NOT NULL REFERENCES public.transactions(id) ON DELETE CASCADE,
    previous_status TEXT,
    new_status TEXT NOT NULL,
    changed_by UUID REFERENCES public.profiles(id),
    notes TEXT DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.transaction_disputes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    transaction_id UUID NOT NULL REFERENCES public.transactions(id) ON DELETE CASCADE,
    raised_by UUID NOT NULL REFERENCES public.profiles(id),
    reason TEXT NOT NULL,
    details TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'open',
    resolution_notes TEXT DEFAULT '',
    resolved_by UUID REFERENCES public.profiles(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    resolved_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS public.pickup_schedules (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    transaction_id UUID NOT NULL UNIQUE REFERENCES public.transactions(id) ON DELETE CASCADE,
    scheduled_by UUID NOT NULL REFERENCES public.profiles(id),
    scheduled_time TIMESTAMPTZ NOT NULL,
    pickup_window_end TIMESTAMPTZ NOT NULL,
    driver_name TEXT DEFAULT '',
    vehicle_info TEXT DEFAULT '',
    status TEXT NOT NULL DEFAULT 'scheduled',
    notes TEXT DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.delivery_records (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    transaction_id UUID NOT NULL UNIQUE REFERENCES public.transactions(id) ON DELETE CASCADE,
    assigned_by UUID REFERENCES public.profiles(id),
    driver_name TEXT DEFAULT '',
    tracking_mode TEXT NOT NULL DEFAULT 'static_route' CHECK (tracking_mode IN ('static_route', 'live_gps')),
    live_tracking_active BOOLEAN NOT NULL DEFAULT FALSE,
    gps_consent_granted BOOLEAN NOT NULL DEFAULT FALSE,
    delivery_status TEXT NOT NULL DEFAULT 'pending',
    failure_reason TEXT DEFAULT '',
    picked_up_at TIMESTAMPTZ,
    delivered_at TIMESTAMPTZ,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.delivery_routes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    transaction_id UUID NOT NULL UNIQUE REFERENCES public.transactions(id) ON DELETE CASCADE,
    origin_lat DOUBLE PRECISION NOT NULL,
    origin_lng DOUBLE PRECISION NOT NULL,
    dest_lat DOUBLE PRECISION NOT NULL,
    dest_lng DOUBLE PRECISION NOT NULL,
    road_distance_km DOUBLE PRECISION NOT NULL,
    eta_minutes DOUBLE PRECISION NOT NULL,
    routing_provider TEXT NOT NULL,
    geometry_json JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.delivery_locations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    transaction_id UUID NOT NULL REFERENCES public.transactions(id) ON DELETE CASCADE,
    recorded_by UUID NOT NULL REFERENCES public.profiles(id),
    latitude DOUBLE PRECISION NOT NULL,
    longitude DOUBLE PRECISION NOT NULL,
    accuracy_meters DOUBLE PRECISION DEFAULT 10.0,
    speed_kmh DOUBLE PRECISION DEFAULT 0.0,
    recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.notifications (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    category TEXT NOT NULL,
    title TEXT NOT NULL,
    message TEXT NOT NULL,
    related_transaction_id UUID,
    is_read BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.feedback (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    transaction_id UUID NOT NULL REFERENCES public.transactions(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES public.profiles(id),
    user_role TEXT NOT NULL CHECK (user_role IN ('donor', 'recipient')),
    rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
    category TEXT NOT NULL DEFAULT 'overall',
    comment TEXT NOT NULL DEFAULT '',
    moderation_status TEXT NOT NULL DEFAULT 'published',
    moderated_by UUID REFERENCES public.profiles(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (transaction_id, user_role)
);

CREATE TABLE IF NOT EXISTS public.assistant_conversations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.assistant_messages (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    conversation_id UUID NOT NULL REFERENCES public.assistant_conversations(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
    content TEXT NOT NULL,
    provider_used TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.audit_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    actor_id UUID,
    actor_role TEXT DEFAULT 'system',
    action TEXT NOT NULL,
    target_type TEXT NOT NULL,
    target_id TEXT DEFAULT '',
    ip_address TEXT DEFAULT '',
    details_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.user_consents (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    consent_type TEXT NOT NULL,
    granted BOOLEAN NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (user_id, consent_type)
);
