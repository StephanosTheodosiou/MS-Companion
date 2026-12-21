\set ON_ERROR_STOP on
begin;

create temp table copy_src on commit drop as
select p.id, p.user_id from patient p join users u on u.id = p.user_id where lower(u.email) = lower(:'source');
create temp table copy_dst on commit drop as
select p.id, p.user_id from patient p join users u on u.id = p.user_id where lower(u.email) = lower(:'target');

do $$
declare
  src_count int;
  dst_count int;
  existing int;
begin
  select count(*) into src_count from copy_src;
  select count(*) into dst_count from copy_dst;
  if src_count <> 1 then raise exception 'Source account not found'; end if;
  if dst_count <> 1 then raise exception 'Target account not found. Register it first.'; end if;
  if (select id from copy_src) = (select id from copy_dst) then raise exception 'Source and target are the same account'; end if;
  select (select count(*) from check_in where patient_id = d.id)
       + (select count(*) from medication where patient_id = d.id)
       + (select count(*) from consent_record where patient_id = d.id)
       + (select count(*) from appointment where patient_id = d.id)
       + (select count(*) from test_session where patient_id = d.id)
    into existing from copy_dst d;
  if existing > 0 then raise exception 'Target account already has data. Nothing copied.'; end if;
end
$$;

create temp table copy_map (old uuid primary key, new uuid not null) on commit drop;
insert into copy_map select id, uuidv7() from medication where patient_id = (select id from copy_src);
insert into copy_map select id, uuidv7() from medication_schedule where patient_id = (select id from copy_src);
insert into copy_map select c.id, uuidv7() from medication_status_change c join medication m on m.id = c.medication_id where m.patient_id = (select id from copy_src);
insert into copy_map select id, uuidv7() from medication_intake where patient_id = (select id from copy_src);
insert into copy_map select id, uuidv7() from check_in where patient_id = (select id from copy_src);
insert into copy_map select id, uuidv7() from relapse_log_entry where patient_id = (select id from copy_src);
insert into copy_map select id, uuidv7() from side_effect where patient_id = (select id from copy_src);
insert into copy_map select id, uuidv7() from blood_test_reminder where patient_id = (select id from copy_src);
insert into copy_map select id, uuidv7() from appointment where patient_id = (select id from copy_src);
insert into copy_map select id, uuidv7() from visit_question where patient_id = (select id from copy_src);
insert into copy_map select id, uuidv7() from test_session where patient_id = (select id from copy_src);
insert into copy_map select r.id, uuidv7() from test_result r join test_session s on s.id = r.session_id where s.patient_id = (select id from copy_src);
insert into copy_map select id, uuidv7() from consent_record where patient_id = (select id from copy_src);

update patient d set
  date_of_birth = s.date_of_birth,
  ms_type = s.ms_type,
  diagnosis_year = s.diagnosis_year,
  ms_team_name = s.ms_team_name,
  ms_team_phone = s.ms_team_phone,
  time_zone = s.time_zone,
  created_at = s.created_at,
  updated_at = now(),
  server_updated_at = now()
from patient s
where d.id = (select id from copy_dst) and s.id = (select id from copy_src);

update users d set created_at = s.created_at, updated_at = now()
from users s
where d.id = (select user_id from copy_dst) and s.id = (select user_id from copy_src);

insert into consent_record (id, patient_id, data_type, granted, policy_version, created_at, updated_at, server_updated_at)
select m.new, (select id from copy_dst), c.data_type, c.granted, c.policy_version, c.created_at, c.updated_at, now()
from consent_record c join copy_map m on m.old = c.id;

insert into medication (id, name, dose, instructions, is_disease_modifying, status, start_date, end_date, created_at, updated_at, server_updated_at, patient_id, deleted_at)
select m.new, x.name, x.dose, x.instructions, x.is_disease_modifying, x.status, x.start_date, x.end_date, x.created_at, x.updated_at, now(), (select id from copy_dst), x.deleted_at
from medication x join copy_map m on m.old = x.id;

insert into medication_schedule (id, medication_id, time_of_day, days, reminder_enabled, created_at, updated_at, server_updated_at, patient_id, deleted_at)
select m.new, (select new from copy_map where old = x.medication_id), x.time_of_day, x.days, x.reminder_enabled, x.created_at, x.updated_at, now(), (select id from copy_dst), x.deleted_at
from medication_schedule x join copy_map m on m.old = x.id;

insert into medication_status_change (id, medication_id, status, changed_at)
select m.new, (select new from copy_map where old = x.medication_id), x.status, x.changed_at
from medication_status_change x join copy_map m on m.old = x.id;

insert into medication_intake (id, medication_id, schedule_id, scheduled_for, status, taken_at, note, created_at, updated_at, server_updated_at, patient_id, deleted_at)
select m.new, (select new from copy_map where old = x.medication_id), (select new from copy_map where old = x.schedule_id), x.scheduled_for, x.status, x.taken_at, x.note, x.created_at, x.updated_at, now(), (select id from copy_dst), x.deleted_at
from medication_intake x join copy_map m on m.old = x.id;

insert into check_in (id, local_date, time_zone, questionnaire_version, note, created_at, updated_at, server_updated_at, patient_id, deleted_at)
select m.new, x.local_date, x.time_zone, x.questionnaire_version, x.note, x.created_at, x.updated_at, now(), (select id from copy_dst), x.deleted_at
from check_in x join copy_map m on m.old = x.id;

insert into check_in_answer (check_in_id, item, score)
select m.new, a.item, a.score
from check_in_answer a join copy_map m on m.old = a.check_in_id;

insert into relapse_log_entry (id, symptom_description, body_area, onset_date, lasted_over24hours, had_fever, heat_exposure, guidance_shown, contacted_ms_team, resolved_on, note, created_at, updated_at, server_updated_at, patient_id, deleted_at)
select m.new, x.symptom_description, x.body_area, x.onset_date, x.lasted_over24hours, x.had_fever, x.heat_exposure, x.guidance_shown, x.contacted_ms_team, x.resolved_on, x.note, x.created_at, x.updated_at, now(), (select id from copy_dst), x.deleted_at
from relapse_log_entry x join copy_map m on m.old = x.id;

insert into side_effect (id, medication_id, description, severity, started_on, ended_on, note, created_at, updated_at, server_updated_at, patient_id, deleted_at)
select m.new, (select new from copy_map where old = x.medication_id), x.description, x.severity, x.started_on, x.ended_on, x.note, x.created_at, x.updated_at, now(), (select id from copy_dst), x.deleted_at
from side_effect x join copy_map m on m.old = x.id;

insert into blood_test_reminder (id, test_name, medication_id, due_date, repeat_every_weeks, completed_on, reminder_enabled, created_at, updated_at, server_updated_at, patient_id, deleted_at)
select m.new, x.test_name, (select new from copy_map where old = x.medication_id), x.due_date, x.repeat_every_weeks, x.completed_on, x.reminder_enabled, x.created_at, x.updated_at, now(), (select id from copy_dst), x.deleted_at
from blood_test_reminder x join copy_map m on m.old = x.id;

insert into appointment (id, starts_at, type, clinician_name, location, note, created_at, updated_at, server_updated_at, patient_id, deleted_at, ends_at, status)
select m.new, x.starts_at, x.type, x.clinician_name, x.location, x.note, x.created_at, x.updated_at, now(), (select id from copy_dst), x.deleted_at, x.ends_at, x.status
from appointment x join copy_map m on m.old = x.id;

insert into visit_question (id, appointment_id, text, asked, answer_note, created_at, updated_at, server_updated_at, patient_id, deleted_at)
select m.new, (select new from copy_map where old = x.appointment_id), x.text, x.asked, x.answer_note, x.created_at, x.updated_at, now(), (select id from copy_dst), x.deleted_at
from visit_question x join copy_map m on m.old = x.id;

insert into test_session (id, test_type, status, is_practice, started_at, ended_at, time_zone, app_version, device_model, created_at, updated_at, server_updated_at, patient_id, deleted_at)
select m.new, x.test_type, x.status, x.is_practice, x.started_at, x.ended_at, x.time_zone, x.app_version, x.device_model, x.created_at, x.updated_at, now(), (select id from copy_dst), x.deleted_at
from test_session x join copy_map m on m.old = x.id;

insert into test_result (id, session_id, test_type, metric_code, laterality, value)
select m.new, (select new from copy_map where old = x.session_id), x.test_type, x.metric_code, x.laterality, x.value
from test_result x join copy_map m on m.old = x.id;

insert into test_raw_data (session_id, format_version, payload)
select (select new from copy_map where old = x.session_id), x.format_version, x.payload
from test_raw_data x where x.session_id in (select id from test_session where patient_id = (select id from copy_src));

select (select count(*) from check_in where patient_id = d.id) as check_ins,
       (select count(*) from medication_intake where patient_id = d.id) as doses,
       (select count(*) from test_session where patient_id = d.id) as tests,
       (select count(*) from appointment where patient_id = d.id) as appointments,
       (select count(*) from consent_record where patient_id = d.id) as consents
from copy_dst d;

commit;
