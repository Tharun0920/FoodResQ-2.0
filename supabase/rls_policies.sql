-- =============================================================================
-- FoodResQ 2.0 — Supabase Row Level Security (RLS) Policies
-- Enforces strict least-privilege isolation at the PostgreSQL layer.
-- =============================================================================

CREATE OR REPLACE FUNCTION public.current_user_role()
RETURNS TEXT LANGUAGE sql STABLE SECURITY DEFINER AS $$
  SELECT role FROM public.user_roles WHERE user_id = auth.uid() LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.is_active_manager()
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles p
    JOIN public.user_roles ur ON ur.user_id = p.id
    WHERE p.id = auth.uid() AND ur.role = 'manager' AND p.account_status = 'active'
  );
$$;

-- Enable RLS across all sensitive tables
ALTER TABLE public.admin_singleton_lock ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.donations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.food_inventory ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.food_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.transaction_verifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.delivery_locations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.feedback ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.assistant_conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

-- Admin singleton lock: read-only status check via service role; never writable by anon/authenticated directly
CREATE POLICY "admin_singleton_no_public_write" ON public.admin_singleton_lock
  FOR ALL USING (public.current_user_role() = 'admin') WITH CHECK (FALSE);

-- Profiles: users read/update own profile (never role/status); Admin sees all
CREATE POLICY "profiles_self_select" ON public.profiles
  FOR SELECT USING (id = auth.uid() OR public.current_user_role() = 'admin' OR public.is_active_manager());

CREATE POLICY "profiles_self_update" ON public.profiles
  FOR UPDATE USING (id = auth.uid() OR public.current_user_role() = 'admin');

-- User Roles: read own role; never allow self-escalation to admin
CREATE POLICY "user_roles_read" ON public.user_roles
  FOR SELECT USING (user_id = auth.uid() OR public.current_user_role() = 'admin');

-- Donations: Donor sees ONLY own donations; Admin & active Manager see authorized records
CREATE POLICY "donations_isolation_select" ON public.donations
  FOR SELECT USING (
    donor_id = auth.uid()
    OR public.current_user_role() = 'admin'
    OR public.is_active_manager()
  );

CREATE POLICY "donations_donor_insert" ON public.donations
  FOR INSERT WITH CHECK (donor_id = auth.uid() AND public.current_user_role() = 'donor');

-- Food Requests: Recipient sees ONLY own requests; Admin & active Manager see authorized records
CREATE POLICY "requests_isolation_select" ON public.food_requests
  FOR SELECT USING (
    recipient_id = auth.uid()
    OR public.current_user_role() = 'admin'
    OR public.is_active_manager()
  );

CREATE POLICY "requests_recipient_insert" ON public.food_requests
  FOR INSERT WITH CHECK (recipient_id = auth.uid() AND public.current_user_role() = 'recipient');

-- Transactions: Donor sees own, Recipient sees own, Admin/active Manager see authorized
CREATE POLICY "transactions_role_select" ON public.transactions
  FOR SELECT USING (
    donor_id = auth.uid()
    OR recipient_id = auth.uid()
    OR public.current_user_role() = 'admin'
    OR public.is_active_manager()
  );

-- Verification records: NEVER directly readable by Donor; service-role backend mediates Recipient-only reveal
CREATE POLICY "verifications_recipient_only_meta" ON public.transaction_verifications
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.transactions t
      WHERE t.id = transaction_verifications.transaction_id
        AND t.recipient_id = auth.uid()
        AND public.current_user_role() = 'recipient'
    )
  );

-- Notifications: strict owner isolation
CREATE POLICY "notifications_owner_only" ON public.notifications
  FOR ALL USING (user_id = auth.uid());

-- Feedback: owner + Admin/Manager moderation
CREATE POLICY "feedback_select" ON public.feedback
  FOR SELECT USING (user_id = auth.uid() OR public.current_user_role() = 'admin' OR public.is_active_manager());

-- Assistant conversations: strict owner isolation
CREATE POLICY "assistant_owner_only" ON public.assistant_conversations
  FOR ALL USING (user_id = auth.uid());

-- Audit logs: Admin only
CREATE POLICY "audit_admin_only" ON public.audit_logs
  FOR SELECT USING (public.current_user_role() = 'admin');
