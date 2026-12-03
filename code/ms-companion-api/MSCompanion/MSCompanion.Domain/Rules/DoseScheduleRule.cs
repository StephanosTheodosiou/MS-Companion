using MSCompanion.Domain.Enums;

namespace MSCompanion.Domain.Rules;

public readonly record struct InactivePeriod(DateTimeOffset From, DateTimeOffset? Until)
{
    public bool Contains(DateTimeOffset instant) => instant >= From && (Until is null || instant < Until);
}

public static class DoseScheduleRule
{
    public static IReadOnlyList<DateTimeOffset> DueTimes(
        TimeOnly timeOfDay,
        Weekdays days,
        TimeZoneInfo timeZone,
        DateTimeOffset scheduleCreatedAt,
        DateTimeOffset? scheduleDeletedAt,
        DateOnly? medicationStart,
        DateOnly? medicationEnd,
        IReadOnlyList<InactivePeriod> inactive,
        DateOnly periodStart,
        DateOnly periodEnd,
        DateTimeOffset now)
    {
        var today = DateOnly.FromDateTime(TimeZoneInfo.ConvertTime(now, timeZone).DateTime);
        var lastDay = periodEnd < today ? periodEnd : today.AddDays(-1);
        var due = new List<DateTimeOffset>();

        for (var day = periodStart; day <= lastDay; day = day.AddDays(1))
        {
            if (day < medicationStart || day > medicationEnd || !days.HasFlag(ToWeekday(day.DayOfWeek)))
            {
                continue;
            }

            var instant = ToUtc(day.ToDateTime(timeOfDay), timeZone);
            if (instant < scheduleCreatedAt
                || instant >= scheduleDeletedAt
                || instant > now
                || inactive.Any(p => p.Contains(instant)))
            {
                continue;
            }

            due.Add(instant);
        }

        return due;
    }

    public static IReadOnlyList<InactivePeriod> InactivePeriods(
        IEnumerable<(MedicationStatus Status, DateTimeOffset ChangedAt)> history,
        MedicationStatus currentStatus,
        DateTimeOffset currentSince)
    {
        var changes = history.OrderBy(c => c.ChangedAt).ToList();
        if (changes.Count == 0)
        {
            changes.Add((currentStatus, currentSince));
        }

        var periods = new List<InactivePeriod>();
        DateTimeOffset? inactiveFrom = null;

        foreach (var (status, changedAt) in changes)
        {
            if (status != MedicationStatus.Active)
            {
                inactiveFrom ??= changedAt;
            }
            else if (inactiveFrom is { } from)
            {
                periods.Add(new InactivePeriod(from, changedAt));
                inactiveFrom = null;
            }
        }

        if (inactiveFrom is { } openFrom)
        {
            periods.Add(new InactivePeriod(openFrom, null));
        }

        return periods;
    }

    private static DateTimeOffset ToUtc(DateTime local, TimeZoneInfo timeZone)
    {
        TimeSpan offset;
        if (timeZone.IsInvalidTime(local))
        {
            offset = timeZone.GetUtcOffset(local.AddHours(-3));
        }
        else if (timeZone.IsAmbiguousTime(local))
        {
            offset = timeZone.GetAmbiguousTimeOffsets(local).Max();
        }
        else
        {
            offset = timeZone.GetUtcOffset(local);
        }

        return new DateTimeOffset(local, offset).ToUniversalTime();
    }

    private static Weekdays ToWeekday(DayOfWeek day) => day switch
    {
        DayOfWeek.Monday => Weekdays.Monday,
        DayOfWeek.Tuesday => Weekdays.Tuesday,
        DayOfWeek.Wednesday => Weekdays.Wednesday,
        DayOfWeek.Thursday => Weekdays.Thursday,
        DayOfWeek.Friday => Weekdays.Friday,
        DayOfWeek.Saturday => Weekdays.Saturday,
        _ => Weekdays.Sunday,
    };
}
