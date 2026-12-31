-- ============================================================
-- Daily AI limit by plan (PRODUCT-PLAN.md, Phase 6).
-- The function passes both limits; the plan is read here, on the
-- server, so a browser can't claim to be Pro. profiles.plan can only
-- be changed by the service role (see the accounts migration).
-- ============================================================

-- Same result as take_ai_quota, plus the limit that applied.
create function public.take_ai_quota_by_plan(p_user uuid, p_free int, p_pro int) returns jsonb
  language plpgsql security definer set search_path = '' as $$
declare
  v_limit int;
begin
  select case when plan = 'pro' then p_pro else p_free end into v_limit from public.profiles where id = p_user;
  v_limit := coalesce(v_limit, p_free);
  return public.take_ai_quota(p_user, v_limit) || jsonb_build_object('limit', v_limit);
end;
$$;

revoke all on function public.take_ai_quota_by_plan(uuid, int, int) from public, anon, authenticated;
grant execute on function public.take_ai_quota_by_plan(uuid, int, int) to service_role;
