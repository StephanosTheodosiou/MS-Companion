using System.Globalization;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Hl7.Fhir.Model;
using Hl7.Fhir.Serialization;
using MSCompanion.Data.Models;
using MSCompanion.Domain.Enums;
using MSCompanion.Domain.Fhir;
using FhirPatient = Hl7.Fhir.Model.Patient;
using PatientEntity = MSCompanion.Data.Models.Patient;

namespace MSCompanion.Api.Services;

public static class VisitReportFhir
{
    public const string MediaType = "application/fhir+json";

    private const string UuidSystem = "urn:ietf:rfc:3986";
    private const string OrdinalValueExtension = "http://hl7.org/fhir/StructureDefinition/ordinalValue";
    private const string ItemControlExtension = "http://hl7.org/fhir/StructureDefinition/questionnaire-itemControl";
    private const string ItemControlSystem = "http://hl7.org/fhir/questionnaire-item-control";
    private const string CategorySystem = "http://terminology.hl7.org/CodeSystem/observation-category";
    private const string SnomedSystem = "http://snomed.info/sct";
    private const string UcumSystem = "http://unitsofmeasure.org";
    private static readonly Laterality[] Hands = [Laterality.Right, Laterality.Left];

    private static readonly CultureInfo Culture = CultureInfo.InvariantCulture;

    private static readonly JsonSerializerOptions StoreJson = new JsonSerializerOptions().ForFhir(ModelInfo.ModelInspector);

    private static readonly JsonSerializerOptions ExportJson =
        new JsonSerializerOptions { NewLine = "\n" }.ForFhir(ModelInfo.ModelInspector).Pretty();

    public static string Build(
        VisitReport report,
        PatientEntity patient,
        IReadOnlyList<CheckIn> checkIns,
        IReadOnlyList<TestSession> testSessions)
    {
        var patientUrl = Urn(patient.Id);
        var bundle = new Bundle
        {
            Id = report.Id.ToString(),
            Identifier = new Identifier(UuidSystem, Urn(report.Id)),
            Type = Bundle.BundleType.Collection,
            Timestamp = report.GeneratedAt,
        };
        Add(bundle, patientUrl, ToPatient(patient));

        var responses = checkIns.OrderBy(c => c.LocalDate).ThenBy(c => c.Id).ToList();
        if (responses.Count > 0)
        {
            Add(bundle, CanonicalFullUrl("CodeSystem", DailyCheckInQuestionnaire.AnswerSystemId), AnswerCodeSystem());
            foreach (var version in responses.Select(c => c.QuestionnaireVersion).Distinct().Order(StringComparer.Ordinal))
            {
                Add(bundle, CanonicalFullUrl("Questionnaire", QuestionnaireId(version)), ToQuestionnaire(version));
            }

            foreach (var checkIn in responses)
            {
                Add(bundle, Urn(checkIn.Id), ToResponse(checkIn, patientUrl));
            }
        }

        var observations = testSessions
            .OrderBy(s => s.StartedAt)
            .ThenBy(s => s.Id)
            .SelectMany(s => ToObservations(s, patientUrl))
            .ToList();
        if (observations.Count > 0)
        {
            Add(bundle, CanonicalFullUrl("CodeSystem", FunctionTestCodes.TestSystemId), TestCodeSystem());
            Add(bundle, CanonicalFullUrl("CodeSystem", FunctionTestCodes.MetricSystemId), MetricCodeSystem());
            foreach (var (fullUrl, observation) in observations)
            {
                Add(bundle, fullUrl, observation);
            }
        }

        return JsonSerializer.Serialize(bundle, StoreJson);
    }

    public static string Export(string storedJson) =>
        JsonSerializer.Serialize(JsonSerializer.Deserialize<Bundle>(storedJson, StoreJson), ExportJson);

    private static FhirPatient ToPatient(PatientEntity patient)
    {
        var name = new HumanName { Use = HumanName.NameUse.Official };
        if (!string.IsNullOrWhiteSpace(patient.User.LastName))
        {
            name.Family = patient.User.LastName.Trim();
        }

        if (!string.IsNullOrWhiteSpace(patient.User.FirstName))
        {
            name.Given = [patient.User.FirstName.Trim()];
        }

        var resource = new FhirPatient
        {
            Id = patient.Id.ToString(),
            Identifier = [new Identifier(UuidSystem, Urn(patient.Id))],
            Name = [name],
            BirthDate = patient.DateOfBirth?.ToString("yyyy-MM-dd", Culture),
        };

        var summary = new StringBuilder(Encode(string.Join(' ', name.Given.Append(name.Family).OfType<string>())));
        if (patient.DateOfBirth is { } born)
        {
            summary.Append(", born ").Append(born.ToString("d MMMM yyyy", Culture));
        }

        resource.Text = Html($"<p>{summary}</p>");
        return resource;
    }

    private static CodeSystem AnswerCodeSystem()
    {
        var concepts = Scores()
            .Select(score => new CodeSystem.ConceptDefinitionComponent
            {
                Code = ScoreCode(score),
                Display = DailyCheckInQuestionnaire.AnswerLabel(score),
            })
            .ToList();

        return new CodeSystem
        {
            Id = DailyCheckInQuestionnaire.AnswerSystemId,
            Url = DailyCheckInQuestionnaire.AnswerSystem,
            Version = DailyCheckInQuestionnaire.AnswerSystemVersion,
            Name = "SymptomImpact",
            Title = "Symptom impact",
            Status = PublicationStatus.Active,
            Experimental = false,
            Publisher = FhirCanonical.Publisher,
            Description = "How much a symptom affected the patient on the day of a daily check-in, "
                + $"from {DailyCheckInQuestionnaire.MinScore} (not at all) to {DailyCheckInQuestionnaire.MaxScore} (extremely).",
            CaseSensitive = true,
            Content = CodeSystemContentMode.Complete,
            Count = concepts.Count,
            Concept = concepts,
            Text = Html(
                "<p>Symptom impact</p><ul>"
                + string.Concat(Scores().Select(s => $"<li>{ScoreCode(s)}: {Encode(DailyCheckInQuestionnaire.AnswerLabel(s))}</li>"))
                + "</ul>"),
        };
    }

    private static Questionnaire ToQuestionnaire(string version)
    {
        var items = DailyCheckInQuestionnaire.ItemsByVersion[version];
        var questionnaire = new Questionnaire
        {
            Id = QuestionnaireId(version),
            Url = DailyCheckInQuestionnaire.Url,
            Version = version,
            Name = DailyCheckInQuestionnaire.Name,
            Title = DailyCheckInQuestionnaire.Title,
            Status = PublicationStatus.Active,
            Experimental = false,
            SubjectType = [ResourceType.Patient],
            Publisher = FhirCanonical.Publisher,
            Description = "Daily symptom check-in from the MS Companion app. Each question asks how much a symptom "
                + $"affected the patient today, from {DailyCheckInQuestionnaire.MinScore} (not at all) "
                + $"to {DailyCheckInQuestionnaire.MaxScore} (extremely).",
            Item = items.Select(ToQuestion).Append(NoteQuestion()).ToList(),
        };

        questionnaire.Text = Html(
            $"<p>{Encode(DailyCheckInQuestionnaire.Title)}, version {Encode(version)}</p><ol>"
            + string.Concat(items.Select(i => $"<li>{Encode(DailyCheckInQuestionnaire.Question(i))}</li>"))
            + $"<li>{Encode(DailyCheckInQuestionnaire.NoteText)} (optional)</li></ol><p>Answers: "
            + Encode(string.Join(", ", Scores().Select(s => $"{s} = {DailyCheckInQuestionnaire.AnswerLabel(s)}")))
            + "</p>");
        return questionnaire;
    }

    private static Questionnaire.ItemComponent ToQuestion(CheckInItem item)
    {
        var question = new Questionnaire.ItemComponent
        {
            LinkId = item.ToString(),
            Text = DailyCheckInQuestionnaire.Question(item),
            Type = Questionnaire.QuestionnaireItemType.Choice,
            Required = true,
            Repeats = false,
            AnswerOption = Scores()
                .Select(score => new Questionnaire.AnswerOptionComponent
                {
                    Value = Answer(score),
                    Extension = [new Extension(OrdinalValueExtension, new FhirDecimal(score))],
                })
                .ToList(),
        };
        question.Extension.Add(new Extension(
            ItemControlExtension,
            new CodeableConcept { Coding = [new Coding(ItemControlSystem, "radio-button", "Radio Button")] }));
        return question;
    }

    private static Questionnaire.ItemComponent NoteQuestion() => new()
    {
        LinkId = DailyCheckInQuestionnaire.NoteLinkId,
        Text = DailyCheckInQuestionnaire.NoteText,
        Type = Questionnaire.QuestionnaireItemType.Text,
        Required = false,
        Repeats = false,
        MaxLength = DailyCheckInQuestionnaire.NoteMaxLength,
    };

    private static QuestionnaireResponse ToResponse(CheckIn checkIn, string patientUrl)
    {
        var response = new QuestionnaireResponse
        {
            Id = checkIn.Id.ToString(),
            Questionnaire = $"{DailyCheckInQuestionnaire.Url}|{checkIn.QuestionnaireVersion}",
            Status = checkIn.UpdatedAt > checkIn.CreatedAt
                ? QuestionnaireResponse.QuestionnaireResponseStatus.Amended
                : QuestionnaireResponse.QuestionnaireResponseStatus.Completed,
            Subject = new ResourceReference(patientUrl),
            AuthoredElement = new FhirDateTime(LocalTime(checkIn.UpdatedAt, checkIn.TimeZone)),
            Author = new ResourceReference(patientUrl),
            Source = new ResourceReference(patientUrl),
        };

        var lines = new StringBuilder();
        foreach (var item in DailyCheckInQuestionnaire.ItemsByVersion[checkIn.QuestionnaireVersion])
        {
            if (checkIn.Answers.FirstOrDefault(a => a.Item == item) is not { } answer)
            {
                continue;
            }

            response.Item.Add(new QuestionnaireResponse.ItemComponent
            {
                LinkId = item.ToString(),
                Text = DailyCheckInQuestionnaire.Question(item),
                Answer = [new QuestionnaireResponse.AnswerComponent { Value = Answer(answer.Score) }],
            });
            lines.Append(CultureInfo.InvariantCulture, $"<li>{Encode(DailyCheckInQuestionnaire.Text(item))}: ")
                .Append(CultureInfo.InvariantCulture, $"{Encode(DailyCheckInQuestionnaire.AnswerLabel(answer.Score))} ({answer.Score})</li>");
        }

        if (!string.IsNullOrWhiteSpace(checkIn.Note))
        {
            response.Item.Add(new QuestionnaireResponse.ItemComponent
            {
                LinkId = DailyCheckInQuestionnaire.NoteLinkId,
                Text = DailyCheckInQuestionnaire.NoteText,
                Answer = [new QuestionnaireResponse.AnswerComponent { Value = new FhirString(checkIn.Note.Trim()) }],
            });
            lines.Append(CultureInfo.InvariantCulture, $"<li>Note: {Encode(checkIn.Note.Trim())}</li>");
        }

        response.Text = Html(
            $"<p>{Encode(DailyCheckInQuestionnaire.Title)} for {checkIn.LocalDate.ToString("d MMMM yyyy", Culture)}</p><ul>{lines}</ul>");
        return response;
    }

    private static IEnumerable<(string FullUrl, Observation Resource)> ToObservations(
        TestSession session,
        string patientUrl)
    {
        if (session.TestType != TestType.FingerTapping)
        {
            if (session.Results.Count > 0)
            {
                yield return (Urn(session.Id), ToObservation(session, session.Id, session.Results, null, patientUrl));
            }

            yield break;
        }

        foreach (var hand in Hands)
        {
            var results = session.Results.Where(r => r.Laterality == hand).ToList();
            if (results.Count == 0)
            {
                continue;
            }

            var id = DerivedId(session.Id, hand.ToString());
            yield return (Urn(id), ToObservation(session, id, results, hand, patientUrl));
        }
    }

    private static Observation ToObservation(
        TestSession session,
        Guid id,
        IEnumerable<TestResult> results,
        Laterality? hand,
        string patientUrl)
    {
        var definitions = TestMetrics.All.Where(m => m.TestType == session.TestType).ToList();
        var ordered = results
            .Where(r => definitions.Any(d => d.Code == r.MetricCode))
            .OrderBy(r => definitions.FindIndex(d => d.Code == r.MetricCode))
            .ToList();
        var display = FunctionTestCodes.Display(session.TestType);
        var activity = session.TestType == TestType.Walking;
        var observation = new Observation
        {
            Id = id.ToString(),
            Identifier = [new Identifier(UuidSystem, Urn(id))],
            Status = ObservationStatus.Final,
            Category =
            [
                new CodeableConcept
                {
                    Coding = [new Coding(CategorySystem, activity ? "activity" : "exam", activity ? "Activity" : "Exam")],
                },
            ],
            Code = new CodeableConcept
            {
                Coding = [new Coding(FunctionTestCodes.TestSystem, FunctionTestCodes.Code(session.TestType), display)],
                Text = display,
            },
            Subject = new ResourceReference(patientUrl),
            Performer = [new ResourceReference(patientUrl)],
            Effective = new Period(
                new FhirDateTime(LocalTime(session.StartedAt, session.TimeZone)),
                new FhirDateTime(LocalTime(session.EndedAt, session.TimeZone))),
            Device = new ResourceReference
            {
                Display = $"{session.DeviceModel ?? "Phone"}, MS Companion app {session.AppVersion}",
            },
            Component = ordered.Select(r => ToComponent(r, definitions)).ToList(),
        };

        if (hand is { } side)
        {
            observation.BodySite = HandSite(side);
        }

        var day = LocalTime(session.StartedAt, session.TimeZone).ToString("d MMMM yyyy", Culture);
        var title = hand is { } h ? $"{display}, {h.ToString().ToLowerInvariant()} hand" : display;
        var lines = string.Concat(ordered.Select(r =>
        {
            var definition = definitions.First(d => d.Code == r.MetricCode);
            return $"<li>{Encode(definition.Display)}: {r.Value.ToString("0.##", Culture)} "
                + $"{Encode(FunctionTestCodes.UnitDisplay(definition.UcumUnit))}</li>";
        }));
        observation.Text = Html($"<p>{Encode(title)} on {day}</p><ul>{lines}</ul>");
        return observation;
    }

    private static Observation.ComponentComponent ToComponent(
        TestResult result,
        IReadOnlyList<TestMetricDefinition> definitions)
    {
        var definition = definitions.First(d => d.Code == result.MetricCode);
        return new Observation.ComponentComponent
        {
            Code = new CodeableConcept
            {
                Coding = [new Coding(FunctionTestCodes.MetricSystem, definition.Code, definition.Display)],
            },
            Value = new Quantity
            {
                Value = result.Value,
                Unit = FunctionTestCodes.UnitDisplay(definition.UcumUnit),
                System = UcumSystem,
                Code = definition.UcumUnit,
            },
        };
    }

    private static CodeableConcept HandSite(Laterality hand) => hand == Laterality.Right
        ? new CodeableConcept { Coding = [new Coding(SnomedSystem, "78791008", "Structure of right hand")], Text = "Right hand" }
        : new CodeableConcept { Coding = [new Coding(SnomedSystem, "85151006", "Structure of left hand")], Text = "Left hand" };

    private static CodeSystem TestCodeSystem()
    {
        var concepts = FunctionTestCodes.All
            .Select(t => new CodeSystem.ConceptDefinitionComponent
            {
                Code = FunctionTestCodes.Code(t),
                Display = FunctionTestCodes.Display(t),
                Definition = FunctionTestCodes.Definition(t),
            })
            .ToList();
        return new CodeSystem
        {
            Id = FunctionTestCodes.TestSystemId,
            Url = FunctionTestCodes.TestSystem,
            Version = FunctionTestCodes.SystemVersion,
            Name = "FunctionTest",
            Title = "Function tests",
            Status = PublicationStatus.Active,
            Experimental = false,
            Publisher = FhirCanonical.Publisher,
            Description = "Short tests the patient does on the phone in the MS Companion app. "
                + "They track change over time and are not diagnostic.",
            CaseSensitive = true,
            Content = CodeSystemContentMode.Complete,
            Count = concepts.Count,
            Concept = concepts,
            Text = Html(
                "<p>Function tests</p><ul>"
                + string.Concat(concepts.Select(c => $"<li>{c.Code}: {Encode(c.Display ?? c.Code ?? string.Empty)}</li>"))
                + "</ul>"),
        };
    }

    private static CodeSystem MetricCodeSystem()
    {
        var concepts = TestMetrics.All
            .Select(m => new CodeSystem.ConceptDefinitionComponent
            {
                Code = m.Code,
                Display = m.Display,
                Definition = $"{m.Display}, in {FunctionTestCodes.UnitDisplay(m.UcumUnit)} (UCUM {m.UcumUnit}).",
            })
            .ToList();
        return new CodeSystem
        {
            Id = FunctionTestCodes.MetricSystemId,
            Url = FunctionTestCodes.MetricSystem,
            Version = FunctionTestCodes.SystemVersion,
            Name = "FunctionTestMetric",
            Title = "Function test results",
            Status = PublicationStatus.Active,
            Experimental = false,
            Publisher = FhirCanonical.Publisher,
            Description = "The values measured by the MS Companion function tests.",
            CaseSensitive = true,
            Content = CodeSystemContentMode.Complete,
            Count = concepts.Count,
            Concept = concepts,
            Text = Html(
                "<p>Function test results</p><ul>"
                + string.Concat(concepts.Select(c => $"<li>{c.Code}: {Encode(c.Display ?? c.Code ?? string.Empty)}</li>"))
                + "</ul>"),
        };
    }

    private static Guid DerivedId(Guid id, string suffix)
    {
        var bytes = SHA256.HashData(Encoding.UTF8.GetBytes($"{id}:{suffix}"))[..16];
        bytes[7] = (byte)((bytes[7] & 0x0F) | 0x80);
        bytes[8] = (byte)((bytes[8] & 0x3F) | 0x80);
        return new Guid(bytes);
    }

    private static void Add(Bundle bundle, string fullUrl, Resource resource) =>
        bundle.Entry.Add(new Bundle.EntryComponent { FullUrl = fullUrl, Resource = resource });

    private static Coding Answer(short score) =>
        new(DailyCheckInQuestionnaire.AnswerSystem, ScoreCode(score), DailyCheckInQuestionnaire.AnswerLabel(score));

    private static IEnumerable<short> Scores()
    {
        for (var score = DailyCheckInQuestionnaire.MinScore; score <= DailyCheckInQuestionnaire.MaxScore; score++)
        {
            yield return score;
        }
    }

    private static string ScoreCode(short score) => score.ToString(Culture);

    private static string QuestionnaireId(string version) => $"{DailyCheckInQuestionnaire.Id}-v{version}";

    private static string CanonicalFullUrl(string type, string id) => $"{FhirCanonical.Base}/{type}/{id}";

    private static string Urn(Guid id) => $"urn:uuid:{id}";

    private static DateTimeOffset LocalTime(DateTimeOffset instant, string timeZone)
    {
        var zone = TimeZoneInfo.TryFindSystemTimeZoneById(timeZone, out var found) ? found : TimeZoneInfo.Utc;
        var local = TimeZoneInfo.ConvertTime(instant, zone);
        return local.AddTicks(-(local.Ticks % TimeSpan.TicksPerSecond));
    }

    private static Narrative Html(string xhtml) => new()
    {
        Status = Hl7.Fhir.Model.Narrative.NarrativeStatus.Generated,
        Div = $"<div xmlns=\"http://www.w3.org/1999/xhtml\">{xhtml}</div>",
    };

    private static string Encode(string text) => WebUtility.HtmlEncode(text);
}
