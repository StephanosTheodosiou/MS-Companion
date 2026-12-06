using System.Globalization;

namespace MSCompanion.Api.Services;

public enum SyncType
{
    CheckIns,
    Medications,
    MedicationSchedules,
    MedicationIntakes,
    RelapseLogEntries,
    Appointments,
    VisitQuestions,
    SideEffects,
    BloodTests,
    TestSessions,
}

public readonly struct SyncCursorSet
{
    private const string Prefix = "v2.";
    private const string SincePrefix = "v3.";
    private const string Empty = "-";
    private static readonly int Count = Enum.GetValues<SyncType>().Length;

    private readonly SyncCursor?[]? positions;

    private SyncCursorSet(SyncCursor?[] positions, DateTimeOffset? since)
    {
        this.positions = positions;
        Since = since;
    }

    public DateTimeOffset? Since { get; }

    public bool IsEmpty => positions is null;

    public SyncCursor? this[SyncType type] => positions?[(int)type];

    public static SyncCursorSet From(IReadOnlyDictionary<SyncType, SyncCursor?> cursors, DateTimeOffset? since = null)
    {
        var positions = new SyncCursor?[Count];
        foreach (var (type, cursor) in cursors)
        {
            positions[(int)type] = cursor;
        }

        return new SyncCursorSet(positions, since);
    }

    public override string ToString()
    {
        var self = this;
        var list = string.Join('.', Enum.GetValues<SyncType>().Select(t => self[t]?.ToString() ?? Empty));
        return Since is { } since
            ? $"{SincePrefix}{since.UtcTicks.ToString(CultureInfo.InvariantCulture)}.{list}"
            : Prefix + list;
    }

    public static bool TryParse(string? value, out SyncCursorSet cursors)
    {
        cursors = default;
        if (value is null)
        {
            return false;
        }

        var positions = new SyncCursor?[Count];

        DateTimeOffset? since = null;
        string list;
        if (value.StartsWith(SincePrefix, StringComparison.Ordinal))
        {
            var rest = value[SincePrefix.Length..];
            var dot = rest.IndexOf('.');
            if (dot < 0
                || !long.TryParse(rest[..dot], NumberStyles.None, CultureInfo.InvariantCulture, out var ticks)
                || ticks < DateTimeOffset.MinValue.UtcTicks
                || ticks > DateTimeOffset.MaxValue.UtcTicks)
            {
                return false;
            }

            since = new DateTimeOffset(ticks, TimeSpan.Zero);
            list = rest[(dot + 1)..];
        }
        else if (value.StartsWith(Prefix, StringComparison.Ordinal))
        {
            list = value[Prefix.Length..];
        }
        else
        {
            if (!SyncCursor.TryParse(value, out var checkIns))
            {
                return false;
            }

            positions[(int)SyncType.CheckIns] = checkIns;
            cursors = new SyncCursorSet(positions, null);
            return true;
        }

        var parts = list.Split('.');
        if (parts.Length > Count)
        {
            return false;
        }

        for (var i = 0; i < parts.Length; i++)
        {
            if (parts[i] == Empty)
            {
                continue;
            }

            if (!SyncCursor.TryParse(parts[i], out var cursor))
            {
                return false;
            }

            positions[i] = cursor;
        }

        cursors = new SyncCursorSet(positions, since);
        return true;
    }
}
