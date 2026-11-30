using MSCompanion.Domain.Enums;

namespace MSCompanion.Domain.Fhir;

public static class FunctionTestCodes
{
    public const string TestSystemId = "function-test";
    public const string TestSystem = FhirCanonical.Base + "/CodeSystem/" + TestSystemId;
    public const string MetricSystemId = "function-test-metric";
    public const string MetricSystem = FhirCanonical.Base + "/CodeSystem/" + MetricSystemId;
    public const string SystemVersion = "1";

    public static IReadOnlyList<TestType> All { get; } = [TestType.FingerTapping, TestType.SymbolDigit, TestType.Walking];

    public static string Code(TestType type) => type switch
    {
        TestType.FingerTapping => "finger-tapping",
        TestType.SymbolDigit => "symbol-digit",
        TestType.Walking => "two-minute-walk",
        _ => throw new ArgumentOutOfRangeException(nameof(type), type, null),
    };

    public static string Display(TestType type) => type switch
    {
        TestType.FingerTapping => "Finger tapping test",
        TestType.SymbolDigit => "Symbol-digit matching test",
        TestType.Walking => "2-minute walk test",
        _ => throw new ArgumentOutOfRangeException(nameof(type), type, null),
    };

    public static string Definition(TestType type) => type switch
    {
        TestType.FingerTapping =>
            "The patient taps a circle on the phone screen with the index finger as fast as possible for 10 seconds, "
            + "first with the right hand, then with the left.",
        TestType.SymbolDigit =>
            "A key pairs 9 abstract symbols with the digits 1 to 9; the patient taps the digit for each symbol shown, "
            + "as fast as possible for 90 seconds. Modelled on the Symbol Digit Modalities Test; the key changes every session.",
        TestType.Walking =>
            "The patient walks as fast as safely possible for 2 minutes with the phone in a pocket; "
            + "steps are detected from the phone's accelerometer.",
        _ => throw new ArgumentOutOfRangeException(nameof(type), type, null),
    };

    public static string UnitDisplay(string ucumUnit) => ucumUnit.Replace("{", "").Replace("}", "");
}
