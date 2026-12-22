import React, { useCallback, useEffect, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import { useSegments } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, { cancelAnimation, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { useEngineActions, useEngineNotice } from '../../context/EngineContext';
import { spacing, touch } from '../../constants/theme';
import { Banner } from './Banner';
import { useMotion } from './useMotion';
import { shouldDismissNoticeSwipe } from './noticeSwipe';

/** Bottom of the tab bar (56) plus a gap. Matches where Transfers used to place its own notice. */
const TAB_BAR_CLEARANCE = 56 + spacing.sm;

/** Clears the floating Files button at the bottom of the browser page area. */
const FILES_BUTTON_CLEARANCE = touch.min + spacing.md;

/** Full-screen lists that have no tab bar under them: the notice sits at the bottom edge instead of floating over a row. */
const NO_TAB_BAR_SCREENS = new Set(['browser-history', 'browser-bookmarks']);

/** How far the toast slides out when dismissed by a swipe (dp). */
const DISMISS_X = 240;
const DISMISS_Y = 120;

/**
 * The one place engine notices ("Added to Transfers.", "Link copied.", Undo after a remove) show.
 * It sits at the app root so every screen and sheet can raise one. Any notice can be swiped left, right, or down to
 * dismiss. A notice with `onPress` and no `actionLabel` shows as a centered, tappable pill so touches on either side
 * pass through to controls underneath.
 */
export function NoticeHost() {
  const { notice } = useEngineNotice();
  const { dismissNotice } = useEngineActions();
  const insets = useSafeAreaInsets();
  const segments: readonly string[] = useSegments();
  const screen = segments[0];
  const onBrowser = screen === 'browser' || segments[1] === 'browse';
  const { disabled, fast, base, easing } = useMotion();

  const tx = useSharedValue(0);
  const ty = useSharedValue(0);
  const opacity = useSharedValue(1);
  const still = useSharedValue(disabled);
  const shownId = useSharedValue(-1);
  const shownIdRef = useRef(-1);

  useEffect(() => {
    still.value = disabled;
  }, [disabled, still]);

  const noticeId = notice?.id ?? -1;
  shownIdRef.current = noticeId;
  useEffect(() => {
    shownId.value = noticeId;
    cancelAnimation(tx);
    cancelAnimation(ty);
    cancelAnimation(opacity);
    tx.value = 0;
    ty.value = 0;
    opacity.value = 1;
  }, [noticeId, shownId, tx, ty, opacity]);

  const dismissIfCurrent = useCallback(
    (id: number) => {
      if (shownIdRef.current === id) dismissNotice();
    },
    [dismissNotice],
  );

  const pan = usePanGesture({
    enabled: !!notice,
    activeOffsetX: [-12, 12],
    activeOffsetY: 12,
    onUpdate: (e) => {
      'worklet';
      if (still.value) return;
      tx.value = e.translationX;
      ty.value = Math.max(0, e.translationY);
    },
    onDeactivate: (e) => {
      'worklet';
      if (shouldDismissNoticeSwipe(e.translationX, e.translationY, e.velocityX, e.velocityY)) {
        const id = shownId.value;
        if (still.value) {
          scheduleOnRN(dismissIfCurrent, id);
          return;
        }
        const horiz = Math.abs(e.translationX) > Math.abs(e.translationY) || Math.abs(e.velocityX) > 500;
        if (horiz) {
          const dir = e.translationX !== 0 ? (e.translationX < 0 ? -1 : 1) : e.velocityX < 0 ? -1 : 1;
          tx.value = withTiming(dir * DISMISS_X, { duration: fast, easing });
        } else {
          ty.value = withTiming(DISMISS_Y, { duration: fast, easing });
        }
        opacity.value = withTiming(0, { duration: fast, easing }, (finished) => {
          if (finished) scheduleOnRN(dismissIfCurrent, id);
        });
        return;
      }
      if (still.value) {
        tx.value = 0;
        ty.value = 0;
        opacity.value = 1;
      } else {
        tx.value = withTiming(0, { duration: base, easing });
        ty.value = withTiming(0, { duration: base, easing });
      }
    },
  });

  const swipeStyle = useAnimatedStyle(() => ({
    opacity: opacity.value,
    transform: [{ translateX: tx.value }, { translateY: ty.value }],
  }));

  if (!notice) return null;
  const pill = !!(notice.onPress && !notice.actionLabel);
  const clearance = (NO_TAB_BAR_SCREENS.has(screen) ? 0 : TAB_BAR_CLEARANCE) + (pill && onBrowser ? FILES_BUTTON_CLEARANCE : 0);
  return (
    <View
      style={[styles.wrap, pill && styles.wrapPill, { bottom: insets.bottom + spacing.lg + clearance }]}
      pointerEvents="box-none"
    >
      <GestureDetector gesture={pan}>
        <Animated.View style={[pill ? styles.toastPill : styles.toast, swipeStyle]}>
          <Banner
            tone="neutral"
            compact
            pill={pill}
            title={notice.message}
            actionLabel={notice.actionLabel}
            onAction={notice.onAction}
            onPress={
              pill
                ? () => {
                    const fn = notice.onPress;
                    dismissNotice();
                    fn?.();
                  }
                : undefined
            }
            onDismiss={notice.actionLabel || pill ? undefined : dismissNotice}
          />
        </Animated.View>
      </GestureDetector>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', left: spacing.lg, right: spacing.lg },
  wrapPill: { alignItems: 'center' },
  toast: { width: '100%' },
  toastPill: { maxWidth: '75%' },
});
