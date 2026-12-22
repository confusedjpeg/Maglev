import React, { useMemo, useState } from 'react';
import { StyleSheet, Text, TextLayoutEvent, View, useWindowDimensions } from 'react-native';
import { useTheme } from '../../context/ThemeContext';
import { ThemeColors, alpha, radius, spacing, touch, type } from '../../constants/theme';
import { PixelIcon, PixelIconName } from '../PixelIcon';
import { Button } from './Button';
import { IconButton } from './IconButton';
import { PressableScale } from './PressableScale';

/** `neutral` is a solid card (surface + hairline border): for notices that float over content, such as a web page. */
export type BannerTone = 'info' | 'warning' | 'danger' | 'success' | 'neutral';

export interface BannerProps {
  tone?: BannerTone;
  title: string;
  body?: string;
  actionLabel?: string;
  onAction?: () => void;
  onDismiss?: () => void;
  /** Sits next to the action button, for example a "+2 more" button that belongs to this banner. */
  extraAction?: React.ReactNode;
  /**
   * With a body, the button still sits beside the title and body rather than under them: for a notice that leads to
   * one fix ("Notifications are off" Open settings). It drops under them when the title needs a third line or the
   * body a fourth beside the button.
   */
  actionBeside?: boolean;
  /**
   * The banner floats over other content, such as a web page. A tinted tone's fill is mostly see-through, so it gets a
   * solid surface underneath: the page doesn't show through the text and the tone's colour still reads.
   */
  floating?: boolean;
  /**
   * A one-line snackbar for a notice: the title, then its action as an inline text button or a dismiss button, all
   * on one row. No icon and no body, so it takes the least room over the list.
   */
  compact?: boolean;
  /** In `compact` mode, when set without `actionLabel`, makes the whole toast tappable. */
  onPress?: () => void;
  /** In `compact` mode, sizes the card to hug its content as a centered pill. */
  pill?: boolean;
  testID?: string;
}

/**
 * A title longer than this starts with its button under it rather than beside it, so a long error never flashes in
 * the one-row layout first. Notices are 12 words or fewer, well under it.
 */
const INLINE_MAX_CHARS = 90;
/** In the one-row layout the title may take two lines next to the button; a third line moves the button under it. */
const INLINE_MAX_LINES = 2;
/** With `actionBeside`, the body may take three lines next to the button; a fourth moves the button under it. */
const BESIDE_MAX_BODY_LINES = 3;

const ICONS: Record<BannerTone, PixelIconName> = {
  info: 'about',
  warning: 'warning',
  danger: 'warning',
  success: 'check',
  neutral: 'about',
};

export function Banner({ tone = 'info', title, body, actionLabel, onAction, onDismiss, extraAction, actionBeside, floating, compact, onPress, pill, testID }: BannerProps) {
  const { colors } = useTheme();
  const { fontScale } = useWindowDimensions();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const tint = { info: colors.download, warning: colors.warning, danger: colors.danger, success: colors.success, neutral: colors.textMuted }[tone];
  const surface = tone === 'neutral' ? { backgroundColor: colors.surface, borderColor: colors.border } : { backgroundColor: alpha(tint, 0.1), borderColor: alpha(tint, 0.4) };
  const hasAction = !!(actionLabel && onAction);
  // A short title with one button and no body is one row: icon, title, then the button on the right ("Tab closed." Undo).
  // With actionBeside, a body joins the title beside the button. If the title needs more than two lines (or the body
  // more than three) beside the button, the button drops under them. The choice sticks to that text, so the layout
  // can't flip back and forth as the wider stacked text fits in fewer lines.
  const textKey = body ? `${title}\n${body}` : title;
  const [stackedKey, setStackedKey] = useState<string | null>(null);
  const inline = hasAction && (!body || !!actionBeside) && !extraAction && title.length <= INLINE_MAX_CHARS && stackedKey !== textKey;
  const onTitleLayout = inline
    ? (e: TextLayoutEvent) => {
        if (e.nativeEvent.lines.length > INLINE_MAX_LINES) setStackedKey(textKey);
      }
    : undefined;
  const onBodyLayout = inline && body
    ? (e: TextLayoutEvent) => {
        if (e.nativeEvent.lines.length > BESIDE_MAX_BODY_LINES) setStackedKey(textKey);
      }
    : undefined;
  const actionRow = !inline && (hasAction || !!extraAction);
  const button = hasAction ? <Button label={actionLabel!} onPress={onAction} variant="secondary" /> : null;
  if (compact) {
    // Same rule as the full banner: the action stays beside the title until the title needs a third line, and a large
    // font puts it under the title at once (Android stores 1.3 as 1.2999999, so the test leaves room below 1.3).
    const stacked = hasAction && (fontScale >= 1.29 || stackedKey === textKey);
    const compactButton = hasAction ? <Button label={actionLabel!} onPress={onAction} variant="ghost" /> : null;
    const tappable = !!onPress && !hasAction;
    const compactStyle = [
      styles.compact,
      pill && styles.compactPill,
      surface,
      floating && tone !== 'neutral' ? styles.backing : null,
      floating && tone !== 'neutral' && pill ? styles.compactPillRadius : null,
    ];
    const compactContent = (
      <>
        <View style={styles.compactRow}>
          <Text
            style={pill ? styles.compactTitlePill : styles.compactTitle}
            numberOfLines={hasAction ? undefined : 2}
            onTextLayout={hasAction && !stacked ? (e: TextLayoutEvent) => { if (e.nativeEvent.lines.length > INLINE_MAX_LINES) setStackedKey(textKey); } : undefined}
          >
            {title}
          </Text>
          {!stacked ? compactButton : null}
          {onDismiss ? <IconButton icon="close" size={16} onPress={onDismiss} accessibilityLabel="Dismiss" /> : null}
        </View>
        {stacked ? <View style={styles.compactAction}>{compactButton}</View> : null}
      </>
    );
    if (tappable) {
      return (
        <PressableScale
          onPress={onPress}
          style={compactStyle}
          testID={testID}
          accessibilityRole="button"
          accessibilityLabel={title}
          accessibilityHint="Tap to view, swipe to dismiss"
          accessibilityLiveRegion={tone === 'danger' ? 'assertive' : 'polite'}
        >
          {compactContent}
        </PressableScale>
      );
    }
    return (
      <View
        style={compactStyle}
        testID={testID}
        accessibilityRole={tone === 'danger' || tone === 'warning' ? 'alert' : undefined}
        accessibilityLiveRegion={tone === 'danger' ? 'assertive' : 'polite'}
      >
        {compactContent}
      </View>
    );
  }
  const banner = (
    <View
      style={[styles.wrap, surface, !body && !actionRow && (inline || onDismiss) && styles.oneRow, inline && !!body && styles.beside]}
      testID={testID}
      accessibilityRole={tone === 'danger' || tone === 'warning' ? 'alert' : undefined}
      accessibilityLiveRegion={tone === 'danger' ? 'assertive' : 'polite'}
    >
      <View style={styles.icon}>
        <PixelIcon name={ICONS[tone]} size={20} color={tint} />
      </View>
      <View style={styles.text}>
        <Text style={styles.title} onTextLayout={onTitleLayout}>{title}</Text>
        {/* Balanced line breaks: a two-line body splits evenly instead of leaving one word on the last line. */}
        {body ? <Text style={styles.body} textBreakStrategy="balanced" onTextLayout={onBodyLayout}>{body}</Text> : null}
        {actionRow ? (
          <View style={styles.action}>
            {button}
            {extraAction}
          </View>
        ) : null}
      </View>
      {inline ? button : null}
      {onDismiss ? <IconButton icon="close" size={16} onPress={onDismiss} accessibilityLabel="Dismiss" /> : null}
    </View>
  );
  // The neutral tone is already a solid card.
  return floating && tone !== 'neutral' ? <View style={styles.backing}>{banner}</View> : banner;
}

const makeStyles = (c: ThemeColors) =>
  StyleSheet.create({
    wrap: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: spacing.md,
      padding: spacing.lg,
      borderRadius: radius.md,
      borderWidth: 1,
    },
    // Same radius as the banner so the solid fill never peeks out at the corners.
    backing: { backgroundColor: c.surface, borderRadius: radius.md },
    // One row (a title beside its button or dismiss target): everything centres on that target, and the card keeps a
    // 44 pt target inside 12 pt of padding instead of 16.
    oneRow: { alignItems: 'center', paddingVertical: spacing.md },
    // Title and body beside the button: the icon and the button centre on the text block.
    beside: { alignItems: 'center' },
    icon: { paddingTop: 1 },
    text: { flex: 1 },
    title: { ...type.bodyStrong, fontSize: type.size.base, color: c.text },
    body: { ...type.body, fontSize: type.size.md, color: c.textMuted, marginTop: 2, lineHeight: 18 },
    action: { marginTop: spacing.md, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm },
    compact: {
      minHeight: touch.min + spacing.sm,
      paddingLeft: spacing.lg,
      paddingRight: spacing.xs,
      paddingVertical: spacing.xs,
      borderRadius: radius.md,
      borderWidth: 1,
    },
    compactPill: {
      alignSelf: 'center',
      maxWidth: '100%',
      minHeight: touch.min,
      justifyContent: 'center',
      paddingLeft: spacing.lg,
      paddingRight: spacing.lg,
      borderRadius: radius.pill,
    },
    compactPillRadius: { borderRadius: radius.pill },
    compactRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
    compactAction: { alignSelf: 'flex-start', marginLeft: -spacing.sm },
    compactTitle: { ...type.bodyStrong, fontSize: type.size.base, color: c.text, flex: 1 },
    compactTitlePill: { ...type.bodyStrong, fontSize: type.size.base, color: c.text, flexShrink: 1 },
  });
