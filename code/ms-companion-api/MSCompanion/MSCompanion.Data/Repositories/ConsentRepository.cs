using Microsoft.EntityFrameworkCore;
using MSCompanion.Data.Interfaces;
using MSCompanion.Data.Models;
using MSCompanion.Domain.Enums;

namespace MSCompanion.Data.Repositories;

public class ConsentRepository(AppDbContext context) : IConsentRepository
{
    public async Task<IReadOnlyList<ConsentRecord>> GetHistoryAsync(Guid patientId, CancellationToken ct = default) =>
        await context.ConsentRecords
            .AsNoTracking()
            .Where(c => c.PatientId == patientId)
            .OrderByDescending(c => c.CreatedAt)
            .ThenByDescending(c => c.Id) // Guid v7 is time-ordered: breaks ties within the same instant
            .ToListAsync(ct);

    public async Task<IReadOnlyDictionary<ConsentDataType, ConsentRecord>> GetCurrentAsync(
        Guid patientId,
        CancellationToken ct = default)
    {
        // A patient has a handful of consent rows at most, so pick the newest per type in memory.
        var history = await GetHistoryAsync(patientId, ct);
        return history
            .GroupBy(c => c.DataType)
            .ToDictionary(g => g.Key, g => g.First());
    }

    public async Task AddRangeAsync(IEnumerable<ConsentRecord> records, CancellationToken ct = default)
    {
        context.ConsentRecords.AddRange(records);
        await context.SaveChangesAsync(ct);
    }

    public async Task MarkCoveredDataDeletedAsync(
        Guid patientId,
        IReadOnlyCollection<ConsentDataType> withdrawn,
        DateTimeOffset now,
        CancellationToken ct = default)
    {
        var rows = new List<PatientOwnedEntity>();

        if (withdrawn.Contains(ConsentDataType.Medication))
        {
            rows.AddRange(await Live<Medication>(patientId, ct));
            rows.AddRange(await Live<MedicationSchedule>(patientId, ct));
            rows.AddRange(await Live<MedicationIntake>(patientId, ct));
            rows.AddRange(await Live<SideEffect>(patientId, ct));
            rows.AddRange(await Live<BloodTestReminder>(patientId, ct));
        }

        if (withdrawn.Contains(ConsentDataType.SymptomCheckins))
        {
            rows.AddRange(await Live<CheckIn>(patientId, ct));
            rows.AddRange(await Live<RelapseLogEntry>(patientId, ct));
            rows.AddRange(await Live<Appointment>(patientId, ct));
            rows.AddRange(await Live<VisitQuestion>(patientId, ct));
        }

        if (withdrawn.Contains(ConsentDataType.FunctionTests))
        {
            rows.AddRange(await Live<TestSession>(patientId, ct));
        }

        if (withdrawn.Any(ReportedTypes.Contains))
        {
            rows.AddRange(await Live<VisitReport>(patientId, ct));
        }

        foreach (var row in rows)
        {
            row.DeletedAt = now;
            row.UpdatedAt = now;
        }
    }

    private static readonly ConsentDataType[] ReportedTypes =
    [
        ConsentDataType.Medication,
        ConsentDataType.SymptomCheckins,
        ConsentDataType.FunctionTests,
    ];

    private async Task<List<T>> Live<T>(Guid patientId, CancellationToken ct)
        where T : PatientOwnedEntity =>
        await context.Set<T>().Where(e => e.PatientId == patientId).ToListAsync(ct);
}
