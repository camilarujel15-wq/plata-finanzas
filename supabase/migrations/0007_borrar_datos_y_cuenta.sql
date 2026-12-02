-- Plata 1.6: borrar todos los datos del usuario (y opcionalmente su cuenta) en una sola operación.
-- SECURITY DEFINER + auth.uid(): cada persona solo puede borrar lo suyo.

create or replace function public.delete_my_data()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare uid uuid := auth.uid();
begin
  if uid is null then
    raise exception 'no autenticado';
  end if;
  -- Orden que respeta las claves foráneas (los movimientos antes que las cuentas).
  delete from budget_alerts      where user_id = uid;
  delete from goal_contributions where user_id = uid;
  delete from category_rules     where user_id = uid;
  delete from transactions       where user_id = uid;
  delete from recurring_rules    where user_id = uid;
  delete from budgets            where user_id = uid;
  delete from goals              where user_id = uid;
  delete from imports            where user_id = uid;
  delete from categories         where user_id = uid;
  update accounts set linked_account_id = null where user_id = uid;
  delete from accounts           where user_id = uid;
end $$;

create or replace function public.delete_my_account()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare uid uuid := auth.uid();
begin
  if uid is null then
    raise exception 'no autenticado';
  end if;
  perform public.delete_my_data();
  delete from profiles where user_id = uid;
  delete from auth.users where id = uid;
end $$;

revoke all on function public.delete_my_data() from public;
revoke all on function public.delete_my_account() from public;
grant execute on function public.delete_my_data() to authenticated;
grant execute on function public.delete_my_account() to authenticated;
