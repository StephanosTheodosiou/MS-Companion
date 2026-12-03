using MSCompanion.Domain.Enums;

namespace MSCompanion.Data.Models;

public class MedicationStatusChange
{
    public Guid Id { get; set; }

    public Guid MedicationId { get; set; }

    public Medication Medication { get; set; } = null!;

    public MedicationStatus Status { get; set; }

    public DateTimeOffset ChangedAt { get; set; }
}
