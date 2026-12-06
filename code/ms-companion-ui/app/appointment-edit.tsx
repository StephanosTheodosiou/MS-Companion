import React, { useEffect, useState } from 'react';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useSaveGuard } from '@/hooks/use-save-guard';
import { AppText } from '@/components/ui/app-text';
import { Button } from '@/components/ui/app-button';
import { ChoiceCards } from '@/components/ui/choice-cards';
import { PickerRow } from '@/components/ui/picker-row';
import { Row } from '@/components/ui/row';
import { Screen } from '@/components/layout/screen';
import { Section } from '@/components/layout/section';
import { TextField } from '@/components/ui/app-text-field';
import { TopBar } from '@/components/layout/top-bar';
import { APPOINTMENT_TYPES } from '@/constants/appointment';
import { useColors } from '@/hooks/use-colors';
import { AppointmentType } from '@/types/health';
import { deleteAppointment, getAppointment, saveAppointment } from '@/utils/storage';
import { todayKey } from '@/utils/date';
import { nowStamp } from '@/utils/appointment';
import { newId } from '@/utils/id';
import { TEXT_LIMITS } from '@/constants/limits';
import { Alert } from '@/utils/alert';

/** "2026-11-17" -> local Date at midday (avoids time-zone edge cases). */
function keyToDate(key: string): Date {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d, 12);
}

function timeToDate(time: string): Date {
  const [h, min] = time.split(':').map(Number);
  const d = new Date();
  d.setHours(h, min, 0, 0);
  return d;
}

function dateToTime(d: Date): string {
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

// E7: record an appointment the clinic has booked, for today or later.
export default function AppointmentEditScreen() {
  const colors = useColors();
  const router = useRouter();
  const { saving, guard } = useSaveGuard();
  const params = useLocalSearchParams<{ id?: string }>();
  const editingId = params.id;
  const [date, setDate] = useState<string | null>(null);
  const [time, setTime] = useState<string | null>(null);
  const [endTime, setEndTime] = useState<string | null>(null);
  const [type, setType] = useState<AppointmentType | null>(null);
  const [withWhom, setWithWhom] = useState('');
  const [place, setPlace] = useState('');
  const [notes, setNotes] = useState('');
  const [dateError, setDateError] = useState<string | null>(null);
  const [timeError, setTimeError] = useState<string | null>(null);
  const [endError, setEndError] = useState<string | null>(null);
  const [typeError, setTypeError] = useState<string | null>(null);
  const [original, setOriginal] = useState<{ date: string; time: string } | null>(null);

  useEffect(() => {
    if (!editingId) return;
    getAppointment(editingId)
      .then((a) => {
        if (!a) return;
        setDate(a.date);
        setTime(a.time);
        setOriginal({ date: a.date, time: a.time });
        setEndTime(a.endTime);
        setType(a.type);
        setWithWhom(a.withWhom);
        setPlace(a.place);
        setNotes(a.notes);
      })
      .catch((e) => console.warn('Could not load appointment', e));
  }, [editingId]);

  const onSave = () =>
    guard(async () => {
      // The API needs the type and an end time after the start (N3). Times are "HH:MM", so they compare as text.
      const endAfterStart = !time || !endTime || endTime > time;
      const today = todayKey();
      const unchangedPast = original !== null && date === original.date && time === original.time;
      const pastDate = date !== null && date < today && date !== original?.date;
      const pastTime =
        date !== null && time !== null && !unchangedPast && `${date} ${time}` <= nowStamp();
      setTypeError(type ? null : 'Choose what the appointment is for.');
      setDateError(!date ? 'Choose a date.' : pastDate ? 'Choose today or a later date.' : null);
      setTimeError(
        !time
          ? 'Choose a start time.'
          : pastTime && !pastDate
            ? 'This time has already passed. Choose a later time.'
            : null,
      );
      setEndError(
        !endTime
          ? 'Choose an end time.'
          : endAfterStart
            ? null
            : 'The end time must be after the start time.',
      );
      if (!type || !date || !time || !endTime || !endAfterStart || pastDate || pastTime) return;
      try {
        await saveAppointment({
          id: editingId ?? newId(),
          type,
          date,
          time,
          endTime,
          withWhom: withWhom.trim(),
          place: place.trim(),
          notes: notes.trim(),
        });
        router.back();
      } catch (e) {
        console.warn('Could not save appointment', e);
        Alert.alert('The appointment was not saved', 'Please try again.');
      }
    });

  const onDelete = () => {
    if (!editingId) return;
    Alert.alert('Remove this appointment?', undefined, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: async () => {
          try {
            await deleteAppointment(editingId);
            router.back();
          } catch (e) {
            console.warn('Could not remove appointment', e);
          }
        },
      },
    ]);
  };

  const dateLabel = date
    ? keyToDate(date).toLocaleDateString('en-GB', {
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      })
    : null;

  return (
    <Screen
      topBar={<TopBar onBack={() => router.back()} />}
      title={editingId ? 'Edit appointment' : 'Add an appointment'}
      subtitle="Add the appointments your MS clinic has booked for you."
      footer={<Button label="Save" onPress={onSave} disabled={saving} />}>
      <ChoiceCards
        header="What is it for?"
        options={APPOINTMENT_TYPES}
        selected={type}
        onSelect={(value) => {
          setType(value);
          setTypeError(null);
        }}
      />
      {typeError ? (
        <AppText variant="footnote" color={colors.destructive} accessibilityLiveRegion="polite">
          {typeError}
        </AppText>
      ) : null}

      <Section header="When" iconInset>
        <PickerRow
          label="Date"
          mode="date"
          value={date ? keyToDate(date) : null}
          display={dateLabel}
          minimumDate={keyToDate(
            original && original.date < todayKey() ? original.date : todayKey(),
          )}
          onChange={(d) => {
            setDate(todayKey(d));
            setDateError(null);
          }}
          error={dateError}
        />
        <PickerRow
          label="Starts"
          mode="time"
          value={time ? timeToDate(time) : null}
          display={time}
          onChange={(d) => {
            setTime(dateToTime(d));
            setTimeError(null);
            setEndError(null);
          }}
          error={timeError}
        />
        <PickerRow
          label="Ends"
          mode="time"
          value={endTime ? timeToDate(endTime) : time ? timeToDate(time) : null}
          display={endTime}
          onChange={(d) => {
            setEndTime(dateToTime(d));
            setEndError(null);
          }}
          error={endError}
        />
      </Section>

      <Section variant="plain">
        <TextField
          label="With"
          maxLength={TEXT_LIMITS.appointmentWith}
          icon="user"
          placeholder="For example: Dr Andreas, MS nurse"
          hint="Optional."
          value={withWhom}
          onChangeText={setWithWhom}
          autoCapitalize="words"
        />
        <TextField
          label="Where"
          maxLength={TEXT_LIMITS.appointmentPlace}
          icon="map-pin"
          placeholder="Hospital or clinic"
          hint="Optional."
          value={place}
          onChangeText={setPlace}
        />
        <TextField
          label="Notes"
          maxLength={TEXT_LIMITS.appointmentNotes}
          icon="edit-3"
          placeholder="For example: bring blood test results"
          hint="Optional."
          value={notes}
          onChangeText={setNotes}
          multiline
        />
      </Section>

      {editingId ? (
        <Section iconInset>
          <Row icon="trash-2" label="Remove this appointment" destructive onPress={onDelete} />
        </Section>
      ) : null}
    </Screen>
  );
}
