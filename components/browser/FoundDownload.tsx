import React, { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { getCookies, maglevEngine, sanitizeFileName, type DownloadOptions, type DownloadSnapshot, type UrlProbe } from 'maglev-engine';
import { useTheme } from '../../context/ThemeContext';
import { useEngineActions, useEngineState } from '../../context/EngineContext';
import { ThemeColors, spacing, type } from '../../constants/theme';
import { formatBytes } from '../../constants/format';
import { haptic } from '../../constants/haptics';
import { banners, foundTray, mobileDataLine, notices, queueCopy } from '../../constants/copy';
import { probeErrorView } from '../../utils/downloadCopy';
import { useDownloadAdmission } from '../../utils/useDownloadAdmission';
import { duplicateNotice } from '../../utils/duplicateNotice';
import { NoSpaceBanner } from '../add/NoSpaceBanner';
import { hostOf } from '../../utils/browserUrl';
import { buildDownloadHeaders } from './downloadHeaders';
import { Banner, Button, ButtonPair, TextField } from '../ui';
import { FloatingSheet, afterSheetCloses, NoteRow } from './FloatingSheet';
import { useSettings } from '../../context/SettingsContext';
import { SaveToCard } from '../add/SaveToCard';
import { useSaveTo } from '../add/useSaveTo';
import { saveOptions } from '../../utils/saveChoice';
import { pageUrlOption } from './pageUrlOption';
import { getBrowserPrefs } from '../../utils/prefs/browser';
import { browserTag, statsOption } from '../../utils/stats/tag';
import { playlistKind, preferredFoundFileName } from './defaultName';
import { RELINK, looksLikeSameFile, relinkOutcome } from '../transfers/relink';
import { RelinkChoice } from '../transfers/RelinkChoice';
import { partsSegments } from '../../utils/prefs/linkDownloads';

/** A file the browser found, or one a page offered as a download. */
export interface DownloadTarget {
  url: string;
  name: string;
  size: number | null;
  /** The page it came from. */
  pageUrl: string;
  /** The title of the page, set only when the file is that page's own resource. Names the file when its own name is a placeholder. */
  pageTitle?: string;
  /** The type the page reported for the file, used to give a title an extension. */
  mime?: string | null;
  /** The file is a video found playing on the page, so a number-only name gives way to the page's title. */
  video?: boolean;
  /** Referer header from the intercepted request (e.g. an iframe player), when different from pageUrl. */
  referer?: string | null;
  /** The file was opened by its address with no Referer (typed): send none, even though a page was showing. */
  noReferer?: boolean;
  /** The user agent the page used. Sent as the User-Agent. */
  userAgent: string;
  installer?: boolean;
  /** The page built the file itself; `url` is a one-off address for the copy Maglev holds, so the sheet names the page instead. */
  fromPage?: boolean;
}

type Phase = 'probing' | 'ready' | 'error' | 'adding';

/** Headers for a direct file or media link: cookies, referer and user agent, never `Origin` (see `buildDownloadHeaders`). */
export function downloadHeaders(t: Pick<DownloadTarget, 'url' | 'pageUrl' | 'userAgent' | 'referer' | 'noReferer'>): Promise<NonNullable<DownloadOptions['headers']>> {
  return buildDownloadHeaders(t, getCookies);
}

/** The same for a stream (HLS or DASH), whose requests also carry the page's `Origin`. */
export function streamHeaders(t: Pick<DownloadTarget, 'url' | 'pageUrl' | 'userAgent' | 'referer' | 'noReferer'>): Promise<NonNullable<DownloadOptions['headers']>> {
  return buildDownloadHeaders(t, getCookies, { stream: true });
}

/** A download waiting for a new link from this page ("Get a new link from the page"), and whether to run it after. */
export interface RelinkTarget {
  download: DownloadSnapshot;
  resume: boolean;
}

/**
 * Name, size and folder for one file, then Start. Same checks as Add download (probe, free space, admission).
 * With `relink`, a file that looks like that download offers "Use this link for …" first (`specs/link-downloads`).
 */
export function FoundDownloadSheet({
  target,
  onClose,
  onView,
  relink = null,
  onRelinkDone,
  onStream,
}: {
  target: DownloadTarget | null;
  onClose: () => void;
  /** The link turned out to be a video playlist: the caller opens the stream sheet for it. */
  onStream?: (target: DownloadTarget, kind: 'hls' | 'dash') => void;
  /** Opens the new download in Transfers (the View action on the notice). */
  onView?: (id: string) => void;
  relink?: RelinkTarget | null;
  /** The hand-off is over: `used` when the download took the link; otherwise the old one was kept or the offer cancelled. */
  onRelinkDone?: (used: boolean) => void;
}) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { onMeteredNetwork } = useEngineState();
  const { probeUrl, startDownload, showNotice, refreshDownloadUrl, resumeDownload } = useEngineActions();
  const { settings } = useSettings();
  const last = useRef<DownloadTarget | null>(target);
  if (target) last.current = target;
  const t = target ?? last.current;

  // Set before the first await, so a second tap in the same frame is ignored; a failed start clears it so Retry works.
  const startedRef = useRef(false);
  const [phase, setPhase] = useState<Phase>('probing');
  /** The add in flight is Add to queue, so that button shows the wait and not Start. */
  const [queuedAdd, setQueuedAdd] = useState(false);
  const [name, setName] = useState('');
  const [probe, setProbe] = useState<UrlProbe | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [tries, setTries] = useState(0);
  const [previewFolder, setPreviewFolder] = useState<string | null>(null);
  // The engine refused the link for the paused download: Keep the old link or Start over.
  const [choice, setChoice] = useState<string | null>(null);
  const [relinking, setRelinking] = useState(false);
  const token = useRef(0);
  const editedRef = useRef(false);

  const url = target?.url ?? null;
  useEffect(() => {
    // Closing the sheet counts as a new probe too, so an answer that lands after it can't open the stream sheet.
    const mine = ++token.current;
    if (!url || !target) {
      // Closed: nothing is ready any more, so the space check stops reading until a file is tapped again.
      setPhase('probing');
      return;
    }
    editedRef.current = false;
    startedRef.current = false;
    setPhase('probing');
    setProbe(null);
    setMessage(null);
    setName(preferredFoundFileName({ pageTitle: target.pageTitle, itemName: target.name, pageUrl: target.pageUrl, mime: target.mime, video: target.video, titleFirst: getBrowserPrefs().nameFilesAfterPage }));
    resetSave.current();
    setChoice(null);
    void (async () => {
      const headers = await downloadHeaders(target);
      const res = await probeUrl(url, { headers });
      if (mine !== token.current) return;
      if (res.ok) {
        setProbe(res);
        if (!editedRef.current) {
          const nextName = preferredFoundFileName({
            pageTitle: target.pageTitle,
            probeName: res.name,
            itemName: target.name,
            pageUrl: target.pageUrl,
            mime: res.contentType || target.mime,
            video: target.video,
            titleFirst: getBrowserPrefs().nameFilesAfterPage,
          });
          if (nextName) setName(nextName);
        }
        setPhase('ready');
        return;
      }
      if ((res.code ?? '').toUpperCase() === 'IS_STREAM' && onStream) {
        onStream(target, playlistKind(target.mime, url) ?? 'hls');
        return;
      }
      setMessage(probeErrorView(res.code, res.debugMessage, res.httpStatus, 'file').body);
      setPhase('error');
    })();
    // The target object changes with every render of the parent; the link and a retry decide a new probe.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, tries, probeUrl]);

  const size = probe?.size ?? t?.size ?? null;
  const effectiveName = (name.trim() || probe?.name || t?.name || '').trim();
  const sortEnabled = settings.storage.sortByType.enabled;
  const sortFolders = settings.storage.sortByType.folders;

  // Where this file goes. The card shows it and Start sends exactly that (`save.target`). Every hook runs before the
  // early return below, and the choice starts again for each file tapped.
  const save = useSaveTo({ detectedFolder: previewFolder });
  const space = useDownloadAdmission(size, target != null && phase === 'ready', { folder: save.target.folder });
  const { doesntFit } = space;
  const resetSave = useRef(() => {});
  resetSave.current = () => save.select(null);

  useEffect(() => {
    if (!target || !sortEnabled) {
      setPreviewFolder(null);
      return;
    }
    let alive = true;
    maglevEngine
      .sortPreview({ name: effectiveName || null })
      .then((r) => {
        if (alive) setPreviewFolder(r.known ? r.folder : null);
      })
      .catch(() => {
        if (alive) setPreviewFolder(null);
      });
    return () => {
      alive = false;
    };
  }, [target, sortEnabled, sortFolders, effectiveName]);

  // Every hook runs before the early return: the sheet renders with no target first, and a hook that only ran once a
  // file was tapped changed the hook count between renders, which React treats as a crash.
  if (!t) return null;
  const offerRelink = relink != null && phase === 'ready' && looksLikeSameFile(relink.download, { name: probe?.name ?? t.name, size });

  const applyFoundLink = async (restart: boolean) => {
    if (!relink) return;
    const d = relink.download;
    setRelinking(true);
    setMessage(null);
    const headers = await downloadHeaders(t);
    const res = await refreshDownloadUrl(d.id, t.url, { headers, ...pageUrlOption(t.pageUrl), ...(restart ? { restart: true } : {}) });
    setRelinking(false);
    const out = relinkOutcome(res, d.state);
    if (out.kind === 'updated') {
      haptic('commit');
      // Start over runs it already; the same file goes back to what it was doing before Change link paused it.
      if (!restart && relink.resume && d.state === 'paused') void resumeDownload(d.id);
      onClose();
      onRelinkDone?.(true);
      afterSheetCloses(() => showNotice({ message: RELINK.updated, actionLabel: foundTray.view, onAction: () => onView?.(d.id) }, 5000));
      return;
    }
    haptic('fail');
    if (out.kind === 'choose') setChoice(out.message);
    else setMessage(out.message);
  };

  // Keep the old link, or cancel while this download is offered: the hand-off ends without a link, and the
  // browser screen puts back what Change link paused.
  const keepOld = () => {
    setChoice(null);
    onClose();
    onRelinkDone?.(false);
  };
  const dismiss = () => {
    if (relink && (offerRelink || choice != null)) keepOld();
    else onClose();
  };

  const mobileNote = phase === 'ready' ? mobileDataLine(onMeteredNetwork, settings.network.wifiOnly, size) : null;
  const adding = phase === 'adding';

  // `queued` adds the file paused ("Add to queue"): it waits on Transfers under Not started.
  const start = async (queued = false) => {
    if (startedRef.current) return;
    startedRef.current = true;
    // A closed or re-probed sheet bumps the token and resets the ref itself, so a stale start must leave both alone.
    const mine = token.current;
    setQueuedAdd(queued);
    setPhase('adding');
    setMessage(null);
    try {
      const clean = sanitizeFileName(name.trim());
      const edited = name.trim() !== '' && clean !== (probe?.name ?? t.name);
      const headers = await downloadHeaders(t);
      if (mine !== token.current) return;
      const res = await startDownload(t.url, {
        headers,
        ...partsSegments(),
        ...pageUrlOption(t.pageUrl),
        ...statsOption(browserTag(getBrowserPrefs().privateBrowsing)),
        ...(edited ? { name: clean } : {}),
        ...saveOptions(save.target),
        ...(queued ? { paused: true, queued: true } : {}),
      });
      if (mine !== token.current) return;
      if (res.ok) {
        haptic('commit');
        save.remember();
        // Close first: the sheet is a Modal (its own window), so a notice raised while it is still up is hidden under it.
        onClose();
        if (queued) afterSheetCloses(() => showNotice({ message: queueCopy.added, onPress: onView ? () => onView(res.id) : undefined }, 3500));
        else afterSheetCloses(() => showNotice({ message: notices.browser.addedToTransfers, onPress: onView ? () => onView(res.id) : undefined }, 3500));
        return;
      }
      if (res.code === 'DUPLICATE') {
        onClose();
        afterSheetCloses(() => showNotice(duplicateNotice(res.id)));
        return;
      }
      haptic('fail');
      save.noteAddFailure(res.code);
      setMessage(res.debugMessage || notices.inline.startDownloadFailed);
      startedRef.current = false;
      setPhase('ready');
    } catch {
      // Any throw must leave Start usable again, unless the sheet moved on while it ran.
      if (mine !== token.current) return;
      haptic('fail');
      setMessage(notices.inline.startDownloadFailed);
      startedRef.current = false;
      setPhase('ready');
    }
  };

  // A file that matches the download waiting for a link: the file's name, host and size, and one button. No Start, no
  // name field, no folder chooser, because nothing new is being added.
  if (relink && (offerRelink || choice != null)) {
    return (
      <FloatingSheet visible={target != null} onClose={dismiss} returnFocusRef={null} title={probe?.name || t.name} subtitle={`${hostOf(t.url)}${size != null ? ` · ${formatBytes(size)}` : ''}`}>
        <View style={styles.body}>
          {message ? <Banner tone="danger" title={message} /> : null}
          {choice != null ? (
            <RelinkChoice message={choice} link={t.url} busy={relinking} onKeep={keepOld} onStartOver={() => void applyFoundLink(true)} />
          ) : (
            <ButtonPair>
              <Button label={RELINK.useForThis} accessibilityLabel={RELINK.useForThisLabel} icon="link" fullWidth loading={relinking} onPress={() => void applyFoundLink(false)} />
              <Button label="Cancel" variant="ghost" fullWidth disabled={relinking} onPress={dismiss} />
            </ButtonPair>
          )}
        </View>
      </FloatingSheet>
    );
  }

  return (
    <FloatingSheet visible={target != null} onClose={dismiss} returnFocusRef={null} title="Download" subtitle={hostOf(t.fromPage ? t.pageUrl || t.url : t.url)}>
      <View style={styles.body}>
        <TextField
          onSurface
          label="Name"
          value={name}
          onChangeText={(text) => {
            editedRef.current = true;
            setName(text);
          }}
          mono
          multiline
          minLines={1}
          size="lg"
          editable={phase === 'ready'}
          accessibilityLabel="File name"
        />
        <Text style={styles.meta}>{phase === 'probing' ? 'Checking the file' : size != null ? formatBytes(size) : 'Size unknown'}</Text>
        <SaveToCard save={save} disabled={adding} />
        {mobileNote ? <NoteRow text={mobileNote} /> : null}
        {t.installer ? <Banner tone="warning" title={banners.browser.installer.title} body={banners.browser.installer.body} /> : null}
        <NoSpaceBanner admission={space} leave={(go) => { dismiss(); afterSheetCloses(go); }} stay={relink != null} />
        {message ? <Banner tone="danger" title={message} /> : null}
        <View style={styles.actions}>
          {/* Its own row: three buttons side by side would not fit at large text sizes. It sits above Start so Start is the lowest button. Not for a file that replaces a waiting download's link (that sheet is the one above). It downloads nothing, so a full phone still allows it. */}
          {phase === 'error' ? null : (
            <Button
              label={queueCopy.addToQueue}
              variant="secondary"
              fullWidth
              loading={adding && queuedAdd}
              disabled={(phase !== 'ready' && !(adding && queuedAdd)) || save.blocked || relinking}
              onPress={() => void start(true)}
            />
          )}
          <ButtonPair>
            {phase === 'error' ? (
              <Button label="Try again" fullWidth onPress={() => setTries((n) => n + 1)} />
            ) : (
              <Button
                label="Start"
                fullWidth
                loading={adding && !queuedAdd}
                disabled={(phase !== 'ready' && !(adding && !queuedAdd)) || doesntFit || save.blocked || relinking}
                onPress={() => void start()}
              />
            )}
            <Button label="Cancel" variant="ghost" fullWidth onPress={dismiss} disabled={adding || relinking} />
          </ButtonPair>
        </View>
      </View>
    </FloatingSheet>
  );
}

const makeStyles = (c: ThemeColors) =>
  StyleSheet.create({
    body: { gap: spacing.sm },
    meta: { ...type.mono, fontSize: type.size.sm, color: c.textMuted },
    actions: { marginTop: spacing.md, gap: spacing.sm },
  });
