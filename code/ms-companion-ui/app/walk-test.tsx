import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Pressable, Text, Vibration, View } from 'react-native';
import { useNavigation, useRouter } from 'expo-router';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { Accelerometer } from 'expo-sensors';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AppText } from '@/components/ui/app-text';
import { Button } from '@/components/ui/app-button';
import { ErrorNote, Note, SafetyCard } from '@/components/ui/notice';
import { Row, SwitchRow } from '@/components/ui/row';
import { Screen } from '@/components/layout/screen';
import { Section } from '@/components/layout/section';
import { TopBar } from '@/components/layout/top-bar';
import { layout, space } from '@/constants/design-tokens';
import { useConfirmLeave } from '@/hooks/use-confirm-leave';
import { makeStyles, useColors } from '@/hooks/use-colors';
import type { TestSession } from '@/types/health';
import { listTestSessions, saveTestSession } from '@/utils/storage';
import { completedTestSession } from '@/utils/testSession';
import {
  detectSteps,
  isUsableWalk,
  magnitude,
  type MotionSample,
  SAMPLE_INTERVAL_MS,
  summarizeWalk,
  usualCadence,
  WALK_SECONDS,
  type WalkSummary,
  walkingResults,
} from '@/utils/walking';

type Phase = 'intro' | 'pocket' | 'walking' | 'done' | 'tooShort' | 'interrupted';

const POCKET_SECONDS = 10;
const WALK_MS = WALK_SECONDS * 1000;
const KEEP_AWAKE_TAG = 'walk-test';
const START_BUZZ = 700;
const END_BUZZ = [0, 400, 250, 400, 250, 400];

const clockMs = () => performance.now();

const minutesAndSeconds = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, '0')}`;

export default function WalkTestScreen() {
  const router = useRouter();
  const navigation = useNavigation();
  const styles = useStyles();
  const colors = useColors();
  const [phase, setPhase] = useState<Phase>('intro');
  const [available, setAvailable] = useState<boolean | null>(null);
  const [walkingAid, setWalkingAid] = useState(false);
  const [countdown, setCountdown] = useState(POCKET_SECONDS);
  const [secondsLeft, setSecondsLeft] = useState(WALK_SECONDS);
  const [summary, setSummary] = useState<WalkSummary | null>(null);
  const [previous, setPrevious] = useState<TestSession[]>([]);
  const [saveFailed, setSaveFailed] = useState(false);

  const phaseRef = useRef<Phase>('intro');
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const subscription = useRef<{ remove: () => void } | null>(null);
  const samples = useRef<MotionSample[]>([]);
  const firstTimestamp = useRef<number | null>(null);
  const walkStart = useRef<{ date: Date; clock: number } | null>(null);

  const inProgress = phase === 'pocket' || phase === 'walking';

  const moveTo = (next: Phase) => {
    phaseRef.current = next;
    setPhase(next);
  };

  useEffect(() => {
    Accelerometer.isAvailableAsync()
      .then(setAvailable)
      .catch(() => setAvailable(false));
    listTestSessions('Walking')
      .then(setPrevious)
      .catch((e) => console.warn('Could not load earlier walking tests', e));
  }, []);

  const stopEverything = useCallback(() => {
    for (const timer of timers.current) clearTimeout(timer);
    timers.current = [];
    subscription.current?.remove();
    subscription.current = null;
    Vibration.cancel();
    void deactivateKeepAwake(KEEP_AWAKE_TAG).catch(() => {});
  }, []);

  useEffect(() => stopEverything, [stopEverything]);

  useEffect(() => {
    navigation.setOptions({ gestureEnabled: !inProgress });
  }, [navigation, inProgress]);

  useEffect(() => {
    const listener = AppState.addEventListener('change', (state) => {
      if (state !== 'active' && (phaseRef.current === 'pocket' || phaseRef.current === 'walking')) {
        stopEverything();
        moveTo('interrupted');
      }
    });
    return () => listener.remove();
  }, [stopEverything]);

  useConfirmLeave(inProgress, 'This test will not be saved.');

  const later = (task: () => void, ms: number) => {
    timers.current.push(setTimeout(task, ms));
  };

  const finish = async (stoppedEarly: boolean) => {
    if (phaseRef.current !== 'walking' || !walkStart.current) return;
    const durationMs = Math.min(WALK_MS, clockMs() - walkStart.current.clock);
    stopEverything();
    Vibration.vibrate(END_BUZZ);
    const recorded = samples.current;
    const stepTimes = detectSteps(recorded);
    const result = summarizeWalk(stepTimes, durationMs);
    setSummary(result);
    if (!isUsableWalk(result)) {
      moveTo('tooShort');
      return;
    }
    const session = completedTestSession({
      testType: 'Walking',
      startedAt: walkStart.current.date,
      endedAt: new Date(),
      results: walkingResults(result),
      payload: {
        plannedMs: WALK_MS,
        durationMs: Math.round(durationMs),
        stoppedEarly,
        walkingAid,
        sampleIntervalMs: SAMPLE_INTERVAL_MS,
        stepTimesMs: stepTimes,
        signal: {
          t: recorded.map((s) => Math.round(s.t)),
          g: recorded.map((s) => Math.round(s.magnitude * 1000) / 1000),
        },
      },
    });
    try {
      await saveTestSession(session);
    } catch (e) {
      console.warn('Could not save walking test', e);
      setSaveFailed(true);
    }
    moveTo('done');
  };

  const startWalking = () => {
    samples.current = [];
    firstTimestamp.current = null;
    Accelerometer.setUpdateInterval(SAMPLE_INTERVAL_MS);
    subscription.current = Accelerometer.addListener(({ x, y, z, timestamp }) => {
      if (firstTimestamp.current === null) firstTimestamp.current = timestamp;
      samples.current.push({
        t: (timestamp - firstTimestamp.current) * 1000,
        magnitude: magnitude(x, y, z),
      });
    });
    walkStart.current = { date: new Date(), clock: clockMs() };
    Vibration.vibrate(START_BUZZ);
    setSecondsLeft(WALK_SECONDS);
    moveTo('walking');
    for (let s = 1; s < WALK_SECONDS; s += 1)
      later(() => setSecondsLeft(WALK_SECONDS - s), s * 1000);
    later(() => void finish(false), WALK_MS);
  };

  const start = async () => {
    try {
      await activateKeepAwakeAsync(KEEP_AWAKE_TAG);
    } catch (e) {
      console.warn('Could not keep the screen on', e);
    }
    setSummary(null);
    setSaveFailed(false);
    setCountdown(POCKET_SECONDS);
    moveTo('pocket');
    for (let s = 1; s < POCKET_SECONDS; s += 1)
      later(() => setCountdown(POCKET_SECONDS - s), s * 1000);
    later(startWalking, POCKET_SECONDS * 1000);
  };

  const cancel = () => {
    stopEverything();
    moveTo('intro');
  };

  const leave = () => router.back();

  if (phase === 'intro') {
    return (
      <Screen
        topBar={<TopBar onBack={leave} />}
        title="2-minute walk"
        subtitle="Shows how you walk over two minutes. Walk as fast as you safely can."
        footer={
          <Button label="Start" onPress={() => void start()} disabled={available !== true} />
        }>
        {available === false ? (
          <ErrorNote>
            This phone has no motion sensor the app can use, so the test cannot run.
          </ErrorNote>
        ) : null}
        <SafetyCard>
          Only do this test if you can walk safely on your own or with your usual walking aid. Stop
          if you feel dizzy, weak or unwell.
        </SafetyCard>
        <Section header="How it works" iconInset>
          <Row
            icon="map"
            label="Find a safe, flat place"
            description="A corridor or quiet path. Turning round is fine."
            accessibilityRole="text"
          />
          <Row
            icon="smartphone"
            label="Phone in your front trouser pocket"
            description="Or a jacket pocket. The screen stays on during the test; that is normal."
            accessibilityRole="text"
          />
          <Row
            icon="navigation"
            label="Walk when it vibrates"
            description="Keep walking until it vibrates three times, after 2 minutes."
            accessibilityRole="text"
          />
        </Section>
        <Section variant="plain">
          <SwitchRow
            icon="life-buoy"
            label="I'm using a walking aid today"
            description="A stick, crutches or a walker. Your MS team will see this."
            value={walkingAid}
            onChange={setWalkingAid}
          />
        </Section>
        <Note icon="info">
          Do it at about the same time of day, in the same place if you can. It tracks changes over
          time and does not diagnose anything.
        </Note>
      </Screen>
    );
  }

  if (phase === 'pocket' || phase === 'walking') {
    const walking = phase === 'walking';
    return (
      <SafeAreaView style={styles.fill} edges={['top', 'bottom']}>
        <View style={styles.column}>
          <View style={styles.middle}>
            <AppText variant="overline" style={styles.center}>
              {walking ? 'Walking' : 'Phone in your pocket now'}
            </AppText>
            <Text allowFontScaling={false} style={styles.big} accessibilityLiveRegion="polite">
              {walking ? minutesAndSeconds(secondsLeft) : String(countdown)}
            </Text>
            <AppText variant="body" style={styles.center}>
              {walking
                ? 'Keep walking until it vibrates three times.'
                : 'Start walking when it vibrates.'}
            </AppText>
          </View>
          <View style={styles.bottom}>
            {walking ? (
              <Pressable
                onLongPress={() => void finish(true)}
                delayLongPress={1500}
                accessibilityRole="button"
                accessibilityLabel="Stop the test"
                accessibilityHint="Press and hold to stop early"
                style={({ pressed }) => [
                  styles.stop,
                  pressed && { backgroundColor: colors.muted },
                ]}>
                <AppText variant="label">Hold to stop</AppText>
              </Pressable>
            ) : (
              <Button label="Cancel" variant="plain" onPress={cancel} />
            )}
          </View>
        </View>
      </SafeAreaView>
    );
  }

  if (phase === 'interrupted' || phase === 'tooShort') {
    const interrupted = phase === 'interrupted';
    return (
      <Screen
        topBar={<TopBar onBack={leave} />}
        title={interrupted ? 'The test stopped' : 'We could not measure your walk'}
        subtitle={
          interrupted
            ? 'The phone left the app during the walk, so the test could not finish. Nothing was saved.'
            : 'Too few steps were found to give a result. Nothing was saved.'
        }
        footer={
          <>
            <Button label="Try again" onPress={() => moveTo('intro')} />
            <Button label="Not now" variant="plain" onPress={leave} />
          </>
        }>
        <Note icon="info">
          {interrupted
            ? 'Keep the app open and do not press the power button. The screen stays on by itself during the test.'
            : 'Keep the phone in a pocket close to your body, and walk for at least 30 seconds.'}
        </Note>
      </Screen>
    );
  }

  const usual = usualCadence(previous);
  return (
    <Screen
      topBar={<TopBar onBack={leave} />}
      title="Test done"
      subtitle="Thank you. Your result is saved and will be added to your account."
      footer={<Button label="Done" onPress={leave} />}>
      {saveFailed ? (
        <ErrorNote>Your result was not saved. Please do the test again later.</ErrorNote>
      ) : null}
      <Section header="Today" iconInset>
        <Row icon="activity" strong label="Steps" value={String(summary?.steps ?? 0)} />
        <Row
          icon="trending-up"
          label="Steps a minute"
          value={summary ? String(Math.round(summary.cadence)) : '–'}
        />
        <Row
          icon="clock"
          label="Walking time"
          value={summary ? minutesAndSeconds(summary.durationSeconds) : '–'}
        />
        {summary?.stepTimeCv !== null && summary?.stepTimeCv !== undefined ? (
          <Row
            icon="bar-chart-2"
            label="Step rhythm variation"
            description="Lower means a steadier rhythm."
            value={`${summary.stepTimeCv.toFixed(1)}%`}
          />
        ) : null}
        {walkingAid ? <Row icon="life-buoy" label="With a walking aid" /> : null}
      </Section>
      {usual !== null ? (
        <Section header="Your usual" footer="The middle value of your last 5 tests." iconInset>
          <Row icon="trending-up" label="Steps a minute" value={String(usual)} />
        </Section>
      ) : null}
      <Note icon="info">
        Walking can change with tiredness, heat, shoes or the time of day. Tell your MS team about
        changes that last.
      </Note>
    </Screen>
  );
}

const useStyles = makeStyles((colors) => ({
  fill: { flex: 1, backgroundColor: colors.page },
  column: { flex: 1, width: '100%', maxWidth: layout.maxContentWidth, alignSelf: 'center' },
  middle: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.md,
    paddingHorizontal: space.xl,
  },
  center: { textAlign: 'center' },
  big: { fontSize: 72, fontWeight: '800', color: colors.ink },
  bottom: { padding: space.lg },
  stop: {
    height: 64,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    borderColor: colors.separator,
    backgroundColor: colors.surface,
  },
}));
