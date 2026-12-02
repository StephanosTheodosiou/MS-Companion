using System.Globalization;
using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.Extensions.Options;
using MSCompanion.Api.Dto;
using MSCompanion.Api.Interfaces;
using MSCompanion.Api.Options;
using MSCompanion.Data.Interfaces;
using MSCompanion.Data.Models;

namespace MSCompanion.Api.Services;

public sealed class DataExportService(
    IDataExportRepository data,
    IOptions<PurgeOptions> purge,
    TimeProvider clock) : IDataExportService
{
    private static readonly JsonSerializerOptions ExportJson = new(JsonSerializerDefaults.Web)
    {
        WriteIndented = true,
        NewLine = "\n",
        Converters = { new JsonStringEnumConverter(allowIntegerValues: false) },
    };

    public async Task<ServiceResult<PatientExportFile>> ExportAsync(Guid userId, CancellationToken ct = default)
    {
        if (await data.LoadAsync(userId, ct) is not { } set)
        {
            return ServiceError.PatientNotFound;
        }

        var now = clock.GetUtcNow();
        var export = new PatientDataExport
        {
            Format = PatientDataExport.FormatName,
            FormatVersion = PatientDataExport.CurrentFormatVersion,
            ExportedAt = now,
            About = About(purge.Value.RetentionDays),
            Account = ExportAccount.FromEntity(set.Patient.User),
            Profile = PatientDto.FromEntity(set.Patient),
            Consents = set.Consents.Select(ConsentRecordDto.FromEntity).ToList(),
            SignIns = set.Sessions.Select(ExportSignIn.FromEntity).ToList(),
            CheckIns = set.CheckIns.Select(CheckInSyncDto.FromEntity).ToList(),
            Medications = set.Medications.Select(MedicationSyncDto.FromEntity).ToList(),
            MedicationSchedules = set.MedicationSchedules.Select(MedicationScheduleSyncDto.FromEntity).ToList(),
            MedicationIntakes = set.MedicationIntakes.Select(MedicationIntakeSyncDto.FromEntity).ToList(),
            RelapseLogEntries = set.RelapseLog.Select(RelapseLogEntrySyncDto.FromEntity).ToList(),
            Appointments = set.Appointments.Select(AppointmentSyncDto.FromEntity).ToList(),
            VisitQuestions = set.VisitQuestions.Select(VisitQuestionSyncDto.FromEntity).ToList(),
            SideEffects = set.SideEffects.Select(SideEffectSyncDto.FromEntity).ToList(),
            BloodTests = set.BloodTests.Select(BloodTestSyncDto.FromEntity).ToList(),
            TestSessions = set.TestSessions.Select(s => TestSessionSyncDto.FromEntity(s, includeRawData: true)).ToList(),
            VisitReports = set.VisitReports.Select(ToExport).ToList(),
        };

        var fileName = $"ms-companion-data-{LocalDate(now, set.Patient.TimeZone).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture)}.json";
        return new PatientExportFile(fileName, JsonSerializer.SerializeToUtf8Bytes(export, ExportJson));
    }

    private static string About(int retentionDays) =>
        "Everything MS Companion stores about you, as of exportedAt. "
        + "The health lists use the same format as the app's sync API. "
        + $"Items with a deletedAt date were deleted in the app and are erased for good {retentionDays} days after that date. "
        + "Your password and sign-in tokens are not included: the server only keeps one-way hashes of them.";

    private static ExportVisitReport ToExport(VisitReport report) => new()
    {
        Id = report.Id,
        AppointmentId = report.AppointmentId,
        PeriodStart = report.PeriodStart,
        PeriodEnd = report.PeriodEnd,
        GeneratedAt = report.GeneratedAt,
        DeletedAt = report.DeletedAt,
        Summary = Parse(report.SummaryJson),
        FhirBundle = report.FhirBundleJson is null ? null : Parse(VisitReportFhir.Export(report.FhirBundleJson)),
    };

    private static JsonElement Parse(string json)
    {
        using var document = JsonDocument.Parse(json);
        return document.RootElement.Clone();
    }

    private static DateOnly LocalDate(DateTimeOffset instant, string timeZone)
    {
        var zone = TimeZoneInfo.TryFindSystemTimeZoneById(timeZone, out var found) ? found : TimeZoneInfo.Utc;
        return DateOnly.FromDateTime(TimeZoneInfo.ConvertTime(instant, zone).DateTime);
    }
}
