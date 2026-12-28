-- ============================================================
-- Phase 3 (PRODUCT-PLAN.md §7.2): the AI assistant's daily quota.
--
-- Only the ai-assist Edge Function (service role) may call these.
-- take_ai_quota checks and counts in ONE statement, so parallel
-- requests can't share the last free slot. Days are UTC.
-- ============================================================

-- Returns { allowed, used, reason }. reason: null | 'age' | 'limit'.
create function public.take_ai_quota(p_user uuid, p_limit int) returns jsonb
  language plpgsql security definer set search_path = '' as $$
declare
  v_used int;
begin
  -- Google's Gemini API terms: 18 or older. The flag is set at sign-up only.
  if not exists (select 1 from public.profiles where id = p_user and age_confirmed) then
    return jsonb_build_object('allowed', false, 'used', 0, 'reason', 'age');
  end if;
  if p_limit < 1 then
    return jsonb_build_object('allowed', false, 'used', 0, 'reason', 'limit');
  end if;

  insert into public.ai_usage as u (user_id, day, count)
    values (p_user, (now() at time zone 'utc')::date, 1)
    on conflict (user_id, day) do update set count = u.count + 1 where u.count < p_limit
    returning u.count into v_used;

  if v_used is null then          -- the update's WHERE refused: the day's quota is used up
    return jsonb_build_object('allowed', false, 'used', p_limit, 'reason', 'limit');
  end if;
  return jsonb_build_object('allowed', true, 'used', v_used, 'reason', null);
end;
$$;

-- Gives one request back when the AI service failed, so an outage doesn't use up the day.
create function public.refund_ai_quota(p_user uuid) returns void
  language sql security definer set search_path = '' as $$
  update public.ai_usage set count = count - 1
    where user_id = p_user and day = (now() at time zone 'utc')::date and count > 0;
$$;

revoke all on function public.take_ai_quota(uuid, int) from public, anon, authenticated;
revoke all on function public.refund_ai_quota(uuid)    from public, anon, authenticated;
grant execute on function public.take_ai_quota(uuid, int) to service_role;
grant execute on function public.refund_ai_quota(uuid)    to service_role;
