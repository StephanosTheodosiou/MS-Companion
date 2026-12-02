using System.Text.Json;
using MSCompanion.Data.Models;
using MSCompanion.Domain.Enums;

namespace MSCompanion.Api.Dto;

public sealed class PatientDataExport
{
    public const string FormatName = "ms-companion-patient-data";

    public const int CurrentFormatVersion = 1;

    public required string Format { get; init; }

    public required int FormatVersion { get; init; }

    public required DateTimeOffset ExportedAt { get; init; }

    public required string About { get; init; }

    public required ExportAccount Account { get; init; }

    public required PatientDto Profile { get; init; }

    public required List<ConsentRecordDto> Consents { get; init; }

    public required List<ExportSignIn> SignIns { get; init; }

    public required List<CheckInSyncDto> CheckIns { get; init; }

    public required List<MedicationSyncDto> Medications { get; init; }

    public required List<MedicationScheduleSyncDto> MedicationSchedules { get; init; }

    public required List<MedicationIntakeSyncDto> MedicationIntakes { get; init; }

    public required List<RelapseLogEntrySyncDto> RelapseLogEntries { get; init; }

    public required List<AppointmentSyncDto> Appointments { get; init; }

    public required List<VisitQuestionSyncDto> VisitQuestions { get; init; }

    public required List<SideEffectSyncDto> SideEffects { get; init; }

    public required List<BloodTestSyncDto> BloodTests { get; init; }

    public required List<TestSessionSyncDto> TestSessions { get; init; }

    public required List<ExportVisitReport> VisitReports { get; init; }
}

public sealed class ExportAccount
{
    public required string Email { get; init; }

    public required string FirstName { get; init; }

    public required string LastName { get; init; }

    public required UserRole Role { get; init; }

    public required bool IsActive { get; init; }

    public required DateTimeOffset CreatedAt { get; init; }

    public static ExportAccount FromEntity(User user) => new()
    {
        Email = user.Email,
        FirstName = user.FirstName,
        LastName = user.LastName,
        Role = user.Role,
        IsActive = user.IsActive,
        CreatedAt = new DateTimeOffset(DateTime.SpecifyKind(user.CreatedAt, DateTimeKind.Utc)),
    };
}

public sealed class ExportSignIn
{
    public required DateTimeOffset SignedInAt { get; init; }

    public required DateTimeOffset ExpiresAt { get; init; }

    public DateTimeOffset? LastRefreshedAt { get; init; }

    public DateTimeOffset? SignedOutAt { get; init; }

    public required bool RememberMe { get; init; }

    public static ExportSignIn FromEntity(UserSession session) => new()
    {
        SignedInAt = session.CreatedAt,
        ExpiresAt = session.ExpiresAt,
        LastRefreshedAt = session.LastRefreshedAt,
        SignedOutAt = session.RevokedAt,
        RememberMe = session.RememberMe,
    };
}

public sealed class ExportVisitReport
{
    public required Guid Id { get; init; }

    public Guid? AppointmentId { get; init; }

    public required DateOnly PeriodStart { get; init; }

    public required DateOnly PeriodEnd { get; init; }

    public required DateTimeOffset GeneratedAt { get; init; }

    public DateTimeOffset? DeletedAt { get; init; }

    public required JsonElement Summary { get; init; }

    public JsonElement? FhirBundle { get; init; }
}

public sealed record PatientExportFile(string FileName, byte[] Content);
