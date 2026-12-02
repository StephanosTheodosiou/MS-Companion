using MSCompanion.Data.Models;

namespace MSCompanion.Data.Interfaces;

public sealed record PatientDataSet(
    Patient Patient,
    IReadOnlyList<UserSession> Sessions,
    IReadOnlyList<ConsentRecord> Consents,
    IReadOnlyList<CheckIn> CheckIns,
    IReadOnlyList<Medication> Medications,
    IReadOnlyList<MedicationSchedule> MedicationSchedules,
    IReadOnlyList<MedicationIntake> MedicationIntakes,
    IReadOnlyList<RelapseLogEntry> RelapseLog,
    IReadOnlyList<Appointment> Appointments,
    IReadOnlyList<VisitQuestion> VisitQuestions,
    IReadOnlyList<SideEffect> SideEffects,
    IReadOnlyList<BloodTestReminder> BloodTests,
    IReadOnlyList<TestSession> TestSessions,
    IReadOnlyList<VisitReport> VisitReports);

public interface IDataExportRepository
{
    Task<PatientDataSet?> LoadAsync(Guid userId, CancellationToken ct = default);
}
