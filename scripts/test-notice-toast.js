#!/usr/bin/env node
// Compact, tappable, swipe-dismissable notice toast (#1064).
// Needs Node 22.18+ (runs the TypeScript helper directly via type stripping).

process.removeAllListeners('warning');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

let passed = 0;
let failed = 0;
function check(name, cond, extra) {
  if (cond) {
    passed++;
    console.log(`  ok   ${name}`);
  } else {
    failed++;
    console.error(`  FAIL ${name}${extra ? ` (${extra})` : ''}`);
  }
}

async function main() {
  const { shouldDismissNoticeSwipe } = await import('../components/ui/noticeSwipe.ts');

  console.log('shouldDismissNoticeSwipe');
  check('small drag stays put', !shouldDismissNoticeSwipe(20, 10, 100, 100));
  check('at exact distance thresholds stays put', !shouldDismissNoticeSwipe(56, 32, 0, 0));
  check('swipe right past 56 dismisses', shouldDismissNoticeSwipe(57, 0, 0, 0));
  check('swipe left past -56 dismisses', shouldDismissNoticeSwipe(-57, 0, 0, 0));
  check('swipe down past 32 dismisses', shouldDismissNoticeSwipe(0, 33, 0, 0));
  check('swipe up alone does not dismiss', !shouldDismissNoticeSwipe(0, -120, 0, -900));
  check('at exact velocity thresholds stays put', !shouldDismissNoticeSwipe(0, 0, 500, 400));
  check('fast right flick dismisses', shouldDismissNoticeSwipe(5, 0, 501, 0));
  check('fast left flick dismisses', shouldDismissNoticeSwipe(-5, 0, -501, 0));
  check('fast downward flick dismisses', shouldDismissNoticeSwipe(0, 5, 0, 401));
  check('NaN values do not dismiss', !shouldDismissNoticeSwipe(NaN, NaN, NaN, NaN));

  console.log('EngineContext');
  const ctx = read('context/EngineContext.tsx');
  check('EngineNotice supports optional onPress', /interface EngineNotice[\s\S]*?onPress\?: \(\) => void;/.test(ctx));

  console.log('Banner');
  const banner = read('components/ui/Banner.tsx');
  check('Banner accepts onPress and pill props', /onPress\?: \(\) => void;/.test(banner) && /pill\?: boolean;/.test(banner));
  check('Banner pill hugs content with pill radius, explicit L/R padding, and no nested maxWidth 75%', /compactPill:[\s\S]*?alignSelf:\s*'center'[\s\S]*?paddingLeft:\s*spacing\.lg[\s\S]*?paddingRight:\s*spacing\.lg[\s\S]*?borderRadius:\s*radius\.pill/.test(banner) && !/compactPill:\s*\{[^}]*maxWidth:\s*'75%'/.test(banner) && !/compactPill:\s*\{[^}]*paddingHorizontal/.test(banner));
  check('Banner compact pill title does not force flex: 1', /compactTitlePill:[\s\S]*?color:\s*c\.text/.test(banner) && !/compactTitlePill:[^\n]*flex:\s*1\b/.test(banner));
  check('Banner wraps tappable compact toast in PressableScale with accessibility props', /<PressableScale[\s\S]*?accessibilityRole="button"[\s\S]*?accessibilityLabel=\{title\}[\s\S]*?accessibilityHint="Tap to view, swipe to dismiss"/.test(banner));
  check('Banner preserves neutral surface check', /tone === 'neutral' \? \{ backgroundColor: colors\.surface, borderColor: colors\.border \}/.test(banner));

  console.log('NoticeHost');
  const host = read('components/ui/NoticeHost.tsx');
  check('NoticeHost wires GestureDetector + usePanGesture + Animated.View', /GestureDetector/.test(host) && /usePanGesture\(/.test(host) && /<Animated\.View/.test(host));
  check('NoticeHost uses shouldDismissNoticeSwipe and respects reduce motion', /shouldDismissNoticeSwipe\(/.test(host) && /useMotion\(\)/.test(host) && /still\.value/.test(host));
  check('NoticeHost centers pill notices with box-none wrapper and owns maxWidth 75% on toastPill', /const pill = !!\(notice\.onPress && !notice\.actionLabel\);/.test(host) && /pointerEvents="box-none"/.test(host) && /wrapPill:\s*\{\s*alignItems:\s*'center'\s*\}/.test(host) && /toastPill:\s*\{\s*maxWidth:\s*'75%'\s*\}/.test(host) && /pill=\{pill\}/.test(host));
  check('NoticeHost clears the Files button for pill notices on browser screens', /const FILES_BUTTON_CLEARANCE = touch\.min \+ spacing\.md;/.test(host) && /const onBrowser = screen === 'browser' \|\| segments\[1\] === 'browse';/.test(host) && /pill && onBrowser \? FILES_BUTTON_CLEARANCE : 0/.test(host));
  check('NoticeHost pill onPress dismisses before running notice.onPress', /const fn = notice\.onPress;\s*dismissNotice\(\);\s*fn\?\.\(\);/.test(host));
  check('NoticeHost preserves contract checks', /useEngineNotice/.test(host) && /<Banner/.test(host) && /dismissNotice/.test(host) && /actionLabel/.test(host) && /onAction/.test(host) && /useSafeAreaInsets/.test(host) && /tone="neutral"/.test(host) && !/tone="info"/.test(host));

  console.log('Browser sheets');
  for (const f of ['components/browser/FoundDownload.tsx', 'components/browser/StreamSheet.tsx']) {
    const src = read(f);
    check(`${f}: queued added notice uses onPress and 3500 ms without actionLabel`, /showNotice\(\{ message: queueCopy\.added, onPress:[\s\S]*?\}, 3500\)/.test(src));
    check(`${f}: addedToTransfers notice uses onPress and 3500 ms without actionLabel`, /afterSheetCloses\(\(\) => showNotice\(\{ message: notices\.browser\.addedToTransfers, onPress:[\s\S]*?\}, 3500\)\)/.test(src));
  }
  const stream = read('components/browser/StreamSheet.tsx');
  check('StreamSheet accepts optional onView', /onView\?: \(id: string\) => void;/.test(stream));
  const browser = read('app/browser.tsx');
  const streamTag = browser.match(/<StreamSheet[\s\S]*?\/>/);
  check('browser.tsx wires onView={openTransfer} on StreamSheet', !!streamTag && /onView=\{openTransfer\}/.test(streamTag[0]));
  const batchBlock = browser.slice(browser.indexOf('const runBatchFor'), browser.indexOf('const pickFile'));
  check(
    'browser.tsx runBatchFor shows tappable 3500 ms pill toast on success with no failures',
    /result\.failed\.length === 0 && \(result\.added > 0 \|\| result\.duplicate > 0\)/.test(batchBlock) &&
      /onPress:\s*\(\)\s*=>\s*router\.push\('\/' as never\)/.test(batchBlock) &&
      /batchSuccess \? 3500 : 5000/.test(batchBlock),
  );

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
