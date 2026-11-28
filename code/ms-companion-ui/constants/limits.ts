// The longest text the API accepts for each field (the column sizes in the API's
// MSCompanion.Data/Configurations). Text fields stop at these lengths, so nothing typed
// on the phone can be rejected later when it is sent to the server.
export const TEXT_LIMITS = {
  checkInNote: 1000, // check_in.note
  symptomDescription: 500, // relapse_log_entry.symptom_description
  sideEffectDescription: 500, // side_effect.description
  medicationName: 200, // medication.name
  medicationDose: 100, // medication.dose
  bloodTestName: 150, // blood_test_reminder.test_name
  appointmentWith: 150, // appointment.clinician_name
  appointmentPlace: 200, // appointment.location
  appointmentNotes: 1000, // appointment.note
  question: 1000, // visit_question.text
  msTeamName: 150, // patient.ms_team_name
  msTeamPhone: 30, // patient.ms_team_phone
} as const;
