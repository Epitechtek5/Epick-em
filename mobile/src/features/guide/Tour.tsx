import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useLayoutEffect,
  useRef,
  useState,
  type PropsWithChildren,
  type ComponentRef,
} from 'react';
import {
  AccessibilityInfo,
  AppState,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  useWindowDimensions,
} from 'react-native';
import { router, useFocusEffect, usePathname } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button } from '@/components/ui/button';
import { Text } from '@/components/ui/text';
import { useAuth } from '@/features/auth/session';
import { useInvitationReturn } from '@/features/invitations/navigation';
import { useGuideCopy } from './content';
import { readProgress, saveProgress } from './progress';
import {
  observeTourTarget,
  sameBox,
  visibleTourTarget,
  type Box,
} from './bounds';

type Name = 'calendar' | 'fixture' | 'help';
type Step = 1 | 2 | 3;
type Target = { view: ComponentRef<typeof View>; activate?: () => void };
type Visit = { account: string; step: Step; resume: boolean; replay: boolean };
const names: Name[] = ['calendar', 'fixture', 'help'];
const home = '/(authenticated)/(tabs)/home' as const;
const matches = '/(authenticated)/(tabs)/matches' as const;
const TourContext = createContext({
  step: 0,
  replay: () => {},
  resized: () => {},
  landing: (): (() => void) => () => {},
  register:
    (_name: Name, _target: Target): (() => void) =>
    () => {},
});

export function TourProvider({ children }: PropsWithChildren) {
  const { user, token } = useAuth();
  const { target: invitation } = useInvitationReturn();
  const account = user?.id;
  const [visit, setVisit] = useState<Visit | null>(null);
  const active = visit?.account === account ? visit : null;
  const checked = useRef<string | null>(null);
  const targets = useRef(new Map<Name, Target>());
  const [layout, refresh] = useState(0);
  const pathname = usePathname();
  const [measurement, setMeasurement] = useState<{
    path: string;
    name: Name;
    layout: number;
    box: Box;
  } | null>(null);
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const appWindow = useRef<ComponentRef<typeof View>>(null);
  const copy = useGuideCopy();
  const step = active?.step;
  const name = step && names[step - 1];
  const auth = useRef({ account, token });
  useLayoutEffect(() => {
    auth.current = { account, token };
  }, [account, token]);
  const box =
    measurement &&
    measurement.path === pathname &&
    measurement.name === name &&
    measurement.layout === layout
      ? measurement.box
      : null;
  const writes = useRef(Promise.resolve());
  const persist = useCallback((value: number) => {
    const { account: id, token: access } = auth.current;
    if (id && access)
      writes.current = writes.current
        .then(async () => {
          if (auth.current.account === id && auth.current.token)
            await saveProgress(id, auth.current.token, value);
        })
        .catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!account || checked.current !== account) {
      checked.current = null;
      setVisit((current) => (current?.account === account ? current : null));
    }
  }, [account]);

  const landing = useCallback(() => {
    let focused = true;
    const { token: access } = auth.current;
    if (account && access && !invitation && checked.current !== account) {
      void readProgress(account, access)
        .then((value) => {
          if (
            !focused ||
            auth.current.account !== account ||
            checked.current === account
          )
            return;
          checked.current = account;
          if (value >= 0 && value <= 3) {
            setVisit({
              account,
              step: Math.max(1, value) as Step,
              resume: value > 0,
              replay: false,
            });
            if (!value) persist(1);
          }
        })
        .catch(() => undefined);
    }
    return () => {
      focused = false;
    };
  }, [account, invitation, persist]);
  const replay = useCallback(() => {
    if (!account) return;
    checked.current = account;
    setVisit({ account, step: 1, resume: false, replay: true });
    router.navigate(home);
  }, [account]);
  const register = useCallback((key: Name, target: Target) => {
    targets.current.set(key, target);
    refresh((value) => value + 1);
    return () => {
      if (targets.current.get(key) === target) {
        targets.current.delete(key);
        refresh((value) => value + 1);
      }
    };
  }, []);
  const resized = useCallback(() => refresh((value) => value + 1), []);
  const ctx = useMemo(
    () => ({ step: step ?? 0, register, landing, replay, resized }),
    [step, register, landing, replay, resized],
  );
  useEffect(() => {
    const target = name && targets.current.get(name);
    if (!target || !active || active.resume) return;
    let live = true;
    let previous: Box | null | undefined;
    const measure = () =>
      target.view.measureInWindow((x, y, w, h) => {
        if (!live) return;
        // Measure both views in the same window, including on edge-to-edge Android.
        appWindow.current?.measureInWindow((left, top, width, height) => {
          if (!live) return;
          const box = visibleTourTarget(
            { left: x, top: y, width: w, height: h },
            { left, top, width, height },
          );
          if (sameBox(previous, box)) return;
          previous = box;
          setMeasurement(box ? { path: pathname, name, layout, box } : null);
        });
      });
    const stop = observeTourTarget(
      measure,
      () =>
        AppState.currentState !== 'background' &&
        AppState.currentState !== 'inactive',
    );
    return () => {
      live = false;
      stop();
    };
  }, [name, active, width, height, pathname, layout]);
  useEffect(() => {
    if (step)
      AccessibilityInfo.announceForAccessibility(
        copy.steps[step - 1][0] + ', ' + step + ' / 3',
      );
  }, [step, copy]);
  function close(value: number) {
    if (!active?.replay) persist(value);
    setVisit(null);
  }
  function move(next: Step) {
    if (!active) return;
    setVisit({ ...active, step: next, resume: false });
    if (!active.replay) persist(next);
    if (next === 1) router.navigate(home);
    if (next === 2) router.navigate(matches);
  }
  function advance(openHelp = false) {
    if (!active || !step) return;
    if (active.resume) {
      move(step);
      return;
    }
    if (step === 3) {
      close(4);
      if (openHelp) router.push('/help');
    } else if (step === 2) {
      const fixture = targets.current.get('fixture');
      if (fixture?.activate) fixture.activate();
      else router.navigate(home);
      move(3);
    } else move(2);
  }
  const shade = 'rgba(0,0,0,0.65)';
  return (
    <TourContext.Provider value={ctx}>
      <View
        className="flex-1"
        ref={appWindow}
        collapsable={false}
        onLayout={resized}
      >
        {children}
        {active && step ? (
          <Modal
            visible
            transparent
            animationType="none"
            statusBarTranslucent
            navigationBarTranslucent
            onShow={resized}
            onRequestClose={() => close(5)}
          >
            <View style={StyleSheet.absoluteFill} accessibilityViewIsModal>
              {box && !active.resume ? (
                <>
                  <View
                    pointerEvents="none"
                    style={{
                      position: 'absolute',
                      top: 0,
                      left: 0,
                      right: 0,
                      height: box.top,
                      backgroundColor: shade,
                    }}
                  />
                  <View
                    pointerEvents="none"
                    style={{
                      position: 'absolute',
                      top: box.top + box.height,
                      bottom: 0,
                      left: 0,
                      right: 0,
                      backgroundColor: shade,
                    }}
                  />
                  <View
                    pointerEvents="none"
                    style={{
                      position: 'absolute',
                      top: box.top,
                      height: box.height,
                      left: 0,
                      width: box.left,
                      backgroundColor: shade,
                    }}
                  />
                  <View
                    pointerEvents="none"
                    style={{
                      position: 'absolute',
                      top: box.top,
                      height: box.height,
                      left: box.left + box.width,
                      right: 0,
                      backgroundColor: shade,
                    }}
                  />
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={copy.steps[step - 1][0]}
                    onPress={() => advance(true)}
                    style={{
                      position: 'absolute',
                      ...box,
                      borderWidth: 3,
                      borderColor: '#c4b4ff',
                      borderRadius: 12,
                    }}
                  />
                </>
              ) : (
                <View
                  style={[StyleSheet.absoluteFill, { backgroundColor: shade }]}
                />
              )}
              <ScrollView
                className="absolute left-4 right-4 rounded-3xl bg-card"
                style={{
                  maxHeight: height * 0.49,
                  ...(box && box.top > height / 2
                    ? { top: insets.top + 12 }
                    : { bottom: insets.bottom + 12 }),
                }}
                contentContainerClassName="gap-3 p-5"
              >
                <Text className="text-sm font-bold text-primary-text">
                  {copy.tour} · {step}/3
                </Text>
                <Text accessibilityRole="header" className="text-xl font-bold">
                  {active.resume ? copy.resume : copy.steps[step - 1][0]}
                </Text>
                <Text>{copy.steps[step - 1][1]}</Text>
                <Button onPress={() => advance()}>
                  <Text>
                    {active.resume
                      ? copy.resume
                      : step === 3
                        ? copy.finish
                        : copy.next}
                  </Text>
                </Button>
                <View className="flex-row flex-wrap justify-between">
                  {step > 1 && !active.resume && (
                    <Button
                      variant="ghost"
                      onPress={() => move((step - 1) as Step)}
                    >
                      <Text>{copy.previous}</Text>
                    </Button>
                  )}
                  <Button variant="ghost" onPress={() => close(5)}>
                    <Text>{copy.skip}</Text>
                  </Button>
                </View>
              </ScrollView>
            </View>
          </Modal>
        ) : null}
      </View>
    </TourContext.Provider>
  );
}

export function TourAnchor({
  name,
  onActivate,
  tabButton = false,
  children,
}: PropsWithChildren<{
  name: Name;
  onActivate?: () => void;
  tabButton?: boolean;
}>) {
  const { register, resized } = useContext(TourContext);
  const view = useRef<ComponentRef<typeof View>>(null);
  const canActivate = Boolean(onActivate);
  const activate = useRef(onActivate);
  useLayoutEffect(() => {
    activate.current = onActivate;
  }, [onActivate]);
  const attach = useCallback(() => {
    if (view.current)
      return register(name, {
        view: view.current,
        activate: canActivate ? () => activate.current?.() : undefined,
      });
  }, [name, register, canActivate]);
  // The tab button remains a destination while a different tab has focus.
  useLayoutEffect(() => {
    if (tabButton) return attach();
  }, [attach, tabButton]);
  useFocusEffect(
    useCallback(() => {
      if (!tabButton) return attach();
    }, [attach, tabButton]),
  );
  return (
    <View
      collapsable={false}
      ref={view}
      onLayout={resized}
      className={tabButton ? 'flex-1' : undefined}
    >
      {children}
    </View>
  );
}
export function TourLanding() {
  const { landing } = useContext(TourContext);
  useFocusEffect(landing);
  return null;
}
export function TourExample({ children }: PropsWithChildren) {
  const { step } = useContext(TourContext);
  const copy = useGuideCopy();
  if (step !== 2) return <>{children}</>;
  const open = () => router.push('/tour-example');
  return (
    <TourAnchor name="fixture" onActivate={open}>
      <Button variant="outline" onPress={open}>
        <Text>
          {copy.example} · {copy.demoText}
        </Text>
      </Button>
    </TourAnchor>
  );
}
export const useTour = () => useContext(TourContext);
