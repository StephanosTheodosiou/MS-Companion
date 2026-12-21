# Demo data

Run from this folder. If `ms_companion_demo` already exists it is replaced.
The commands only affect the `ms_companion_demo`, the development db (`ms_companion`) is not affected.

```
docker cp ms_companion_demo.dmp ms-companion-db:/tmp/
docker exec ms-companion-db dropdb -U postgres --if-exists --force ms_companion_demo
docker exec ms-companion-db createdb -U postgres ms_companion_demo
docker exec ms-companion-db sh -c "pg_restore -U postgres --no-owner -d ms_companion_demo /tmp/ms_companion_demo.dmp"
```

Then point `ConnectionStrings:DefaultConnection` at `ms_companion_demo`.

## Move the dates forward

The dump's data ends on 6 Dec 2026. `shift_demo_dates.sql` moves it so the data ends on `target`, and moves upcoming appointments past `until`.
Run it once, right after a restore. Running it again with the same `target` changes nothing.

```
docker cp shift_demo_dates.sql ms-companion-db:/tmp/
docker exec ms-companion-db psql -U postgres -d ms_companion_demo -v target=2026-12-23 -v until=2027-01-10 -f /tmp/shift_demo_dates.sql
```

- Check-ins, doses, tests, medicines, symptoms, side effects and blood tests: `target` minus the last check-in date, same local time of day.
- Past appointments: the nearest whole number of weeks, so weekdays stay the same.
- Upcoming appointments: whole weeks, so the first one falls after `until`.
- Created/updated timestamps: kept in the past, so later edits and consent changes still win.
- Date of birth is not changed. Saved visit reports from the dump are removed (their stored contents keep the old dates).

## Copy a patient's data into another account

Register the new account first (in the app or with `POST /api/auth/register`), then copy a demo patient's profile, consents and health data into it with new ids.
The copy stops without changes if the new account already has data.

```
docker cp copy_demo_patient.sql ms-companion-db:/tmp/
docker exec ms-companion-db psql -U postgres -d ms_companion_demo -v source=eleni.charalambous@example.com -v target=<new account email> -f /tmp/copy_demo_patient.sql
```

Accounts (password `Kalimera.2026`):

- eleni.charalambous@example.com: relapse in October, daily check-ins, weekly tests, visit report ready
- andreas.georgiou@example.com: paused and stopped medicines, overdue blood test, missed physio
- maria.constantinou@example.com: new user, little data, tests turned off
- kyriakos.ioannou@example.com: low mood, withdrew consent for tests, no symptom logs
- sofia.papadopoulou@example.com: lives in Greece, paused medicine, high pain scores
