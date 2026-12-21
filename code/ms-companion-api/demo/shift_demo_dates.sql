\set ON_ERROR_STOP on
\pset tuples_only on
select set_config('demo.target', :'target', false), set_config('demo.until', :'until', false);
\pset tuples_only off

begin;
set local timezone = 'Europe/Nicosia';

do $$
declare
  target date := current_setting('demo.target')::date;
  until_date date := current_setting('demo.until')::date;
  anchor date;
  shift_days int;
  record_days int;
  past_days int;
  future_days int;
  first_future timestamptz;
  latest_record timestamptz;
  ev interval;
  bk interval;
  past_appt interval;
  future_appt interval;
  far interval := interval '1000 years';
  removed_reports int;
begin
  select max(local_date) into anchor from check_in;
  shift_days := target - anchor;
  if shift_days <= 0 then
    raise notice 'Demo data already ends on % (target %). Nothing changed.', anchor, target;
    return;
  end if;

  select max(t) into latest_record from (
    select max(greatest(created_at, updated_at)) as t from check_in
    union all select max(greatest(created_at, updated_at)) from consent_record
    union all select max(greatest(created_at, updated_at)) from medication_intake
    union all select max(greatest(created_at, updated_at)) from appointment
    union all select max(greatest(created_at, updated_at)) from blood_test_reminder
    union all select max(greatest(created_at, updated_at)) from relapse_log_entry
    union all select max(greatest(created_at, updated_at)) from side_effect
    union all select max(greatest(created_at, updated_at)) from test_session
    union all select max(greatest(created_at, updated_at)) from visit_question
    union all select max(greatest(created_at, updated_at)) from patient
    union all select max(greatest(created_at, updated_at)) from users
    union all select max(created_at) from medication
  ) s;
  record_days := least(shift_days, greatest(0, floor(extract(epoch from now() - latest_record) / 86400)::int));

  past_days := round(shift_days / 7.0)::int * 7;
  select min(starts_at) into first_future
  from appointment
  where status = 'Booked' and starts_at >= (anchor + 1)::timestamptz;
  future_days := greatest(past_days, coalesce(ceil(((until_date + 1) - first_future::date) / 7.0)::int * 7, 0));

  ev := make_interval(days => shift_days);
  bk := make_interval(days => record_days);
  past_appt := make_interval(days => past_days);
  future_appt := make_interval(days => future_days);

  update appointment set
    starts_at = starts_at + case when status = 'Booked' and starts_at >= (anchor + 1)::timestamptz then future_appt else past_appt end,
    ends_at = ends_at + case when status = 'Booked' and starts_at >= (anchor + 1)::timestamptz then future_appt else past_appt end,
    created_at = created_at + bk,
    updated_at = updated_at + bk,
    deleted_at = deleted_at + ev,
    server_updated_at = now();

  update check_in set local_date = local_date + 1000000;
  update check_in set
    local_date = local_date - 1000000 + shift_days,
    created_at = created_at + bk,
    updated_at = updated_at + bk,
    deleted_at = deleted_at + ev,
    server_updated_at = now();

  update medication_intake set scheduled_for = scheduled_for + far;
  update medication_intake set
    scheduled_for = scheduled_for - far + ev,
    taken_at = taken_at + ev,
    created_at = created_at + bk,
    updated_at = updated_at + bk,
    deleted_at = deleted_at + ev,
    server_updated_at = now();

  update medication set
    start_date = start_date + shift_days,
    end_date = end_date + shift_days,
    created_at = created_at + bk,
    updated_at = updated_at + ev,
    deleted_at = deleted_at + ev,
    server_updated_at = now();

  update medication_schedule set
    created_at = created_at + ev,
    updated_at = updated_at + ev,
    deleted_at = deleted_at + ev,
    server_updated_at = now();

  update medication_status_change set changed_at = changed_at + ev;

  update relapse_log_entry set
    onset_date = onset_date + shift_days,
    resolved_on = resolved_on + shift_days,
    created_at = created_at + bk,
    updated_at = updated_at + bk,
    deleted_at = deleted_at + ev,
    server_updated_at = now();

  update side_effect set
    started_on = started_on + shift_days,
    ended_on = ended_on + shift_days,
    created_at = created_at + bk,
    updated_at = updated_at + bk,
    deleted_at = deleted_at + ev,
    server_updated_at = now();

  update blood_test_reminder set
    due_date = due_date + shift_days,
    completed_on = completed_on + shift_days,
    created_at = created_at + bk,
    updated_at = updated_at + bk,
    deleted_at = deleted_at + ev,
    server_updated_at = now();

  update test_session set
    started_at = started_at + ev,
    ended_at = ended_at + ev,
    created_at = created_at + bk,
    updated_at = updated_at + bk,
    deleted_at = deleted_at + ev,
    server_updated_at = now();

  update visit_question set
    created_at = created_at + bk,
    updated_at = updated_at + bk,
    deleted_at = deleted_at + ev,
    server_updated_at = now();

  update consent_record set
    created_at = created_at + bk,
    updated_at = updated_at + bk,
    server_updated_at = now();

  update patient set
    created_at = created_at + bk,
    updated_at = updated_at + bk,
    server_updated_at = now();

  update users set
    created_at = created_at + bk,
    updated_at = updated_at + bk;

  delete from visit_report where generated_at < (anchor + 1)::timestamptz;
  get diagnostics removed_reports = row_count;

  raise notice 'Shifted demo data from % to % (+% days). Past appointments +% days, upcoming appointments +% days, record timestamps +% days. Removed % saved visit reports.',
    anchor, target, shift_days, past_days, future_days, record_days, removed_reports;
end
$$;

commit;
