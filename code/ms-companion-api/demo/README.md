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

Accounts (password `Kalimera.2026`):

- eleni.charalambous@example.com: relapse in October, daily check-ins, weekly tests, visit report ready
- andreas.georgiou@example.com: paused and stopped medicines, overdue blood test, missed physio
- maria.constantinou@example.com: new user, little data, tests turned off
- kyriakos.ioannou@example.com: low mood, withdrew consent for tests, no symptom logs
- sofia.papadopoulou@example.com: lives in Greece, paused medicine, high pain scores
