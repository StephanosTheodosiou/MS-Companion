using Microsoft.EntityFrameworkCore;
using MSCompanion.Data.Interfaces;
using MSCompanion.Data.Models;

namespace MSCompanion.Data.Repositories;

public class DataExportRepository(AppDbContext context) : IDataExportRepository
{
    public async Task<PatientDataSet?> LoadAsync(Guid userId, CancellationToken ct = default)
    {
        var patient = await context.Patients
            .AsNoTracking()
            .Include(p => p.User)
            .FirstOrDefaultAsync(p => p.UserId == userId, ct);
        if (patient is null)
        {
            return null;
        }

        var patientId = patient.Id;

        return new PatientDataSet(
            patient,
            await context.UserSessions
                .AsNoTracking()
                .Where(s => s.UserId == userId)
                .OrderBy(s => s.CreatedAt)
                .ToListAsync(ct),
            await context.ConsentRecords
                .AsNoTracking()
                .Where(c => c.PatientId == patientId)
                .OrderBy(c => c.CreatedAt)
                .ThenBy(c => c.Id)
                .ToListAsync(ct),
            await Owned<CheckIn>()
                .Include(c => c.Answers)
                .OrderBy(c => c.LocalDate)
                .ThenBy(c => c.Id)
                .ToListAsync(ct),
            await Owned<Medication>().OrderBy(m => m.CreatedAt).ThenBy(m => m.Id).ToListAsync(ct),
            await Owned<MedicationSchedule>().OrderBy(s => s.CreatedAt).ThenBy(s => s.Id).ToListAsync(ct),
            await Owned<MedicationIntake>().OrderBy(i => i.CreatedAt).ThenBy(i => i.Id).ToListAsync(ct),
            await Owned<RelapseLogEntry>().OrderBy(r => r.OnsetDate).ThenBy(r => r.Id).ToListAsync(ct),
            await Owned<Appointment>().OrderBy(a => a.StartsAt).ThenBy(a => a.Id).ToListAsync(ct),
            await Owned<VisitQuestion>().OrderBy(q => q.CreatedAt).ThenBy(q => q.Id).ToListAsync(ct),
            await Owned<SideEffect>().OrderBy(s => s.StartedOn).ThenBy(s => s.Id).ToListAsync(ct),
            await Owned<BloodTestReminder>().OrderBy(b => b.DueDate).ThenBy(b => b.Id).ToListAsync(ct),
            await Owned<TestSession>()
                .Include(s => s.Results)
                .Include(s => s.RawData)
                .AsSplitQuery()
                .OrderBy(s => s.StartedAt)
                .ThenBy(s => s.Id)
                .ToListAsync(ct),
            await Owned<VisitReport>().OrderBy(r => r.GeneratedAt).ThenBy(r => r.Id).ToListAsync(ct));

        IQueryable<T> Owned<T>()
            where T : PatientOwnedEntity =>
            context.Set<T>()
                .IgnoreQueryFilters()
                .AsNoTracking()
                .Where(e => e.PatientId == patientId);
    }
}
