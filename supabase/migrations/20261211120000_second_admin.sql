-- ============================================================================
-- second_admin
--   savithakh80@gmail.com is an administrator again, alongside
--   dtiblrurban@gmail.com, and the administrator is named "Savitha kh".
--
--   Two things change and nothing else:
--     1. public.handle_new_user() promotes both institute addresses to the
--        admin role on sign-up, so a re-created login never silently becomes a
--        student.
--     2. The two existing profiles are put right: the second address gets
--        role = admin / status = approved, and both admin rows carry the
--        administrator's name "Savitha kh" (the page prints that name on the
--        certificate, in the settings page and in the admin header).
--
--   No table, column, policy or RPC is touched, and no participant row is
--   read or changed. Safe to re-run.
-- ============================================================================

create or replace function public.handle_new_user()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  /* the institute's administrators — both addresses sign in as admin */
  v_admin_emails constant text[] := array['dtiblrurban@gmail.com', 'savithakh80@gmail.com'];
  v_email text := lower(coalesce(new.email, ''));
  v_name  text := coalesce(
    nullif(new.raw_user_meta_data ->> 'full_name', ''),
    nullif(new.raw_user_meta_data ->> 'name', ''),
    ''
  );
begin
  insert into public.profiles (id, email, official_name, role, status)
  values (
    new.id,
    coalesce(new.email, ''),
    v_name,
    case when v_email = any(v_admin_emails) then 'admin' else 'student' end,
    'approved'
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

-- the second administrator: promoted, approved and named
update public.profiles
   set role = 'admin',
       status = 'approved',
       official_name = 'Savitha kh'
 where lower(email) = 'savithakh80@gmail.com';

-- the first administrator keeps the role, and carries the same printed name
update public.profiles
   set official_name = 'Savitha kh'
 where lower(email) = 'dtiblrurban@gmail.com'
   and role = 'admin';

comment on function public.handle_new_user() is
  'Creates the profile for a new sign-in. The institute addresses dtiblrurban@gmail.com and savithakh80@gmail.com become administrators, everybody else starts as a student.';
