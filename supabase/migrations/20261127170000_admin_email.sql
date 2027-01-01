-- ============================================================================
-- admin_email
--   The institute administrator is now dtiblrurban@gmail.com (previously
--   savithakh80@gmail.com).
--
--   The sign-up trigger promotes exactly one address to the admin role, so the
--   change is made in one place: public.handle_new_user(). The previous address
--   becomes an ordinary account. Nothing else is touched — same trigger, same
--   columns, same policies, no data deleted.
--
--   The previous administrator is stepped down only once a profile for the new
--   address exists, so the portal can never be left without an administrator
--   (the new address gets the admin role automatically on its first sign-in).
-- ============================================================================
create or replace function public.handle_new_user()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_admin_email constant text := 'dtiblrurban@gmail.com';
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
    case when v_email = v_admin_email then 'admin' else 'student' end,
    'approved'
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

-- the new address is promoted as soon as its profile exists (a profile that
-- was created before this migration was demoted to student by the old trigger)
update public.profiles
   set role = 'admin',
       status = 'approved'
 where lower(email) = 'dtiblrurban@gmail.com'
   and (role <> 'admin' or status <> 'approved');

-- the previous administrator steps down, but only once the new one is in place
update public.profiles
   set role = 'student'
 where lower(email) = 'savithakh80@gmail.com'
   and role = 'admin'
   and exists (
     select 1 from public.profiles p where lower(p.email) = 'dtiblrurban@gmail.com'
   );
