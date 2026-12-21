import React, { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { getCookies, sanitizeFileName, type FoundItem, type StreamProbe } from 'maglev-engine';
import { useTheme } from '../../context/ThemeContext';
import { useEngineActions, useEngineState } from '../../context/EngineContext';
import { ThemeColors, spacing, type } from '../../constants/theme';
import { haptic } from '../../constants/haptics';
import { banners, copiedCopy, mobileDataLine, notices, queueCopy, streamSheet } from '../../constants/copy';
import { useCopied } from '../motion';
import { probeErrorView } from '../../utils/downloadCopy';
import { useDownloadAdmission } from '../../utils/useDownloadAdmission';
import { duplicateNotice } from '../../utils/duplicateNotice';
import { NoSpaceBanner } from '../add/NoSpaceBanner';
import { hostOf } from '../../utils/browserUrl';
import { Banner, Button, LoadingDots, MorphButton, RadioCard, TextField, useMorphSettle } from '../ui';
import { FloatingSheet, afterSheetCloses, NoteRow } from './FloatingSheet';
import { useSettings } from '../../context/SettingsContext';
import { streamHeaders } from './FoundDownload';
import { probeStreamWithAgents, userAgentCandidates } from './streamProbe';
import { SaveToCard } from '../add/SaveToCard';
import { useSaveTo } from '../add/useSaveTo';
import { saveOptions } from '../../utils/saveChoice';
import { pageUrlOption } from './pageUrlOption';
import { audioLabel, buildSelection, defaultAudio, isAudioOnly, needsAudioPicker, pickStreamVariant, qualityLabel } from './streamChoice';
import { preferredStreamName } from './defaultName';
import { getBrowserPrefs } from '../../utils/prefs/browser';
import { browserTag, statsOption } from '../../utils/stats/tag';

type Phase = 'probing' | 'ready' | 'error' | 'adding';

const STREAM_BANNERS = {
  STREAM_PROTECTED: banners.browser.streamProtected.title,
  STREAM_LIVE: banners.browser.streamLive.title,
  STREAM_UNSUPPORTED: banners.browser.streamUnsupported.title,
} as const;

interface Props {
  item: FoundItem | null;
  /** The title of the page the stream was found on. Prefills the name. */
  pageTitle?: string;
  /** The user agent the page used. Sent as the User-Agent. */
  userAgent?: string;
  /** The page address. Sent as the Referer when the item has none. */
  pageUrl?: string;
  /** The user approved this local-network address in Add a link. The probe and the download both need it. */
  allowLan?: boolean;
  onClose: () => void;
  /** Called instead of onClose after a download started (or was a duplicate). Defaults to onClose. */
  onStarted?: () => void;
  /** Opens the new download in Transfers when the added toast is tapped. */
  onView?: (id: string) => void;
  /** Resolves true once the link is on the clipboard: the check shows only then. */
  onCopyLink: (url: string) => Promise<boolean>;
}

/** Pick a quality (and audio language) of an HLS or DASH stream, then Start. */
export function StreamSheet({ item, pageTitle, userAgent = '', pageUrl = '', allowLan = false, onClose, onStarted, onView, onCopyLink }: Props) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { onMeteredNetwork } = useEngineState();
  const { probeStream, resolveFreshStreamLink, startDownload, showNotice } = useEngineActions();
  const { settings } = useSettings();
  const last = useRef<FoundItem | null>(item);
  if (item) last.current = item;
  const it = item ?? last.current;

  const [copiedNow, flashCopied] = useCopied();
  // Starts again for each stream tapped (set below, where the choice lives).
  const resetSave = useRef(() => {});
  // Set before the first await, so a second tap in the same frame is ignored; a failed start clears it so Retry works.
  const startedRef = useRef(false);
  const [phase, setPhase] = useState<Phase>('probing');
  /** The add in flight is Add to queue, so that button shows the wait and not Start. */
  const [queuedAdd, setQueuedAdd] = useState(false);
  const [probe, setProbe] = useState<StreamProbe | null>(null);
  const [variantId, setVariantId] = useState<string | null>(null);
  const [audioId, setAudioId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [canRetry, setCanRetry] = useState(false);
  const [tries, setTries] = useState(0);
  const token = useRef(0);
  const editedRef = useRef(false);
  // The link and User-Agent the probe was answered with. The download must use the same pair.
  const accepted = useRef<{ url: string; userAgent: string } | null>(null);

  const url = item?.url ?? null;
  const referer = item?.referer ?? null;
  useEffect(() => {
    if (!url || !item) {
      // Closed: nothing is ready any more, so the space check stops reading until a stream is tapped again. A probe
      // still answering is dropped too.
      token.current++;
      setPhase('probing');
      return;
    }
    const mine = ++token.current;
    editedRef.current = false;
    startedRef.current = false;
    setPhase('probing');
    setProbe(null);
    setMessage(null);
    setVariantId(null);
    setAudioId(null);
    resetSave.current();
    const initial = preferredStreamName({
      pageTitle,
      itemPageTitle: item.pageTitle,
      itemName: item.name,
      pageUrl,
      itemPageUrl: item.pageUrl,
    });
    setName(initial ? sanitizeFileName(initial) : '');
    accepted.current = null;
    void (async () => {
      const outcome = await probeStreamWithAgents(
        { headersFor: streamHeaders, probeStream, resolveFreshStreamLink, cookieFor: getCookies },
        { url, pageUrl: item.pageUrl || pageUrl, referer, noReferer: item.noReferer, userAgents: userAgentCandidates(item, userAgent), settingsUa: userAgent, allowLan },
        () => mine !== token.current,
      );
      const res = outcome.res;
      if (mine !== token.current) return;
      if (res.ok) {
        accepted.current = { url: outcome.url, userAgent: outcome.userAgent };
        setProbe(res);
        setVariantId(pickStreamVariant(res.variants, getBrowserPrefs().streamQuality)?.id ?? null);
        setAudioId(defaultAudio(res.audioTracks));
        if (!editedRef.current) {
          const next = preferredStreamName({
            pageTitle,
            itemPageTitle: item.pageTitle,
            probeTitle: res.title,
            itemName: item.name,
            pageUrl,
            itemPageUrl: item.pageUrl,
          });
          setName(next ? sanitizeFileName(next) : '');
        }
        setPhase('ready');
        return;
      }
      const known = STREAM_BANNERS[res.code as keyof typeof STREAM_BANNERS];
      if (known) {
        setMessage(res.debugMessage || known);
        setCanRetry(false);
      } else {
        // The engine's refusal words send people to "Maglev's browser", which is where they already are.
        const refused = (res.code ?? '').toUpperCase() === 'LINK_REFUSED';
        setMessage((!refused && res.debugMessage) || probeErrorView(res.code, res.debugMessage, res.httpStatus, 'sheet').body);
        setCanRetry(true);
      }
      setPhase('error');
    })();
    // The item object changes with every render of the parent; the link, a later-arriving referer, and a retry decide a new probe.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, referer, tries, probeStream, resolveFreshStreamLink]);

  useEffect(() => {
    if (!item || editedRef.current) return;
    const next = preferredStreamName({
      pageTitle,
      itemPageTitle: item.pageTitle,
      probeTitle: probe?.title,
      itemName: item.name,
      pageUrl,
      itemPageUrl: item.pageUrl,
    });
    if (next) setName(sanitizeFileName(next));
  }, [pageTitle, item?.pageTitle, probe?.title, item?.name, item?.pageUrl, pageUrl, item]);

  const variant = probe?.variants.find((v) => v.id === variantId) ?? null;
  const sortEnabled = settings.storage.sortByType.enabled;
  const sortFolders = settings.storage.sortByType.folders;
  const previewFolder = sortEnabled ? (variant && isAudioOnly(variant) ? sortFolders.music : sortFolders.videos) : null;

  // Where this stream goes. The card shows it and Start sends exactly that (`save.target`).
  const save = useSaveTo({ detectedFolder: previewFolder });
  const space = useDownloadAdmission(variant?.estBytes ?? null, item != null && phase === 'ready', { estimate: true, folder: save.target.folder });
  const { doesntFit } = space;
  resetSave.current = () => save.select(null);

  // Declared before the early return: the sheet mounts with no item and gets one later, so a hook below it would change the hook count.
  const settleMorph = useMorphSettle();
  if (!it) return null;
  const adding = phase === 'adding';
  const mobileNote = phase === 'ready' ? mobileDataLine(onMeteredNetwork, settings.network.wifiOnly, variant?.estBytes ?? null, false) : null;
  const askAudio = probe ? needsAudioPicker(variant, probe.audioTracks) : false;

  // `queued` adds the stream paused ("Add to queue"): it waits on Transfers under Not started.
  const start = async (queued = false) => {
    if (phase !== 'ready' || !probe || !variant) return;
    if (startedRef.current) return;
    startedRef.current = true;
    // A closed or re-probed sheet bumps the token and resets the ref itself, so a stale start must leave both alone.
    const mine = token.current;
    setQueuedAdd(queued);
    setPhase('adding');
    setMessage(null);
    try {
      const clean = sanitizeFileName(name.trim());
      // The pair the probe was answered with, so the download is fetched the way the probe was.
      const ok = accepted.current;
      const startUrl = ok?.url ?? it.url;
      const headers = await streamHeaders({ url: startUrl, pageUrl: it.pageUrl || pageUrl, referer: it.referer, noReferer: it.noReferer, userAgent: ok?.userAgent ?? (it.userAgent || userAgent) });
      if (mine !== token.current) return;
      const res = await startDownload(startUrl, {
        headers,
        ...pageUrlOption(it.pageUrl || pageUrl),
        ...(allowLan ? { allowLan: true } : {}),
        ...statsOption(browserTag(getBrowserPrefs().privateBrowsing)),
        ...(clean ? { name: clean } : {}),
        ...saveOptions(save.target),
        stream: buildSelection(probe.kind, probe, variant, audioId),
        ...(queued ? { paused: true, queued: true } : {}),
      });
      if (mine !== token.current) return;
      if (res.ok) {
        haptic('commit');
        save.remember();
        // Start has become the bar: let it finish before the sheet closes. Add to queue has no bar to wait for.
        if (!queued) await settleMorph();
        if (mine !== token.current) return;
        (onStarted ?? onClose)();
        if (queued) afterSheetCloses(() => showNotice({ message: queueCopy.added, onPress: onView ? () => onView(res.id) : undefined }, 3500));
        else afterSheetCloses(() => showNotice({ message: notices.browser.addedToTransfers, onPress: onView ? () => onView(res.id) : undefined }, 3500));
        return;
      }
      if (res.code === 'DUPLICATE') {
        (onStarted ?? onClose)();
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

  return (
    <FloatingSheet visible={item != null} onClose={onClose} title={streamSheet.title} subtitle={hostOf(it.url)}>
      <View style={styles.body}>
        {phase === 'probing' ? (
          <View style={styles.reading} accessibilityLiveRegion="polite">
            <LoadingDots color={colors.accentText} />
            <Text style={styles.meta}>{streamSheet.reading}</Text>
          </View>
        ) : null}

        {probe && phase !== 'probing' && phase !== 'error' ? (
          <>
            <Text style={styles.label}>{streamSheet.quality}</Text>
            <View style={styles.cards} accessibilityRole="radiogroup">
              {probe.variants.map((v) => (
                <RadioCard
                  key={v.id}
                  title={qualityLabel(v, probe.variants)}
                  description={v.audio === 'none' ? 'No sound' : `${(v.bandwidth / 1_000_000).toFixed(1)} Mbps`}
                  icon="file"
                  selected={v.id === variantId}
                  onPress={() => {
                    haptic('select');
                    setVariantId(v.id);
                  }}
                />
              ))}
            </View>
            {askAudio ? (
              <>
                <Text style={styles.label}>{streamSheet.audio}</Text>
                <View style={styles.cards} accessibilityRole="radiogroup">
                  {probe.audioTracks.map((t, i) => (
                    <RadioCard
                      key={t.id}
                      title={audioLabel(t, i)}
                      description=""
                      icon="play"
                      selected={t.id === audioId}
                      onPress={() => {
                        haptic('select');
                        setAudioId(t.id);
                      }}
                    />
                  ))}
                </View>
              </>
            ) : null}
            <TextField
              onSurface
              label={streamSheet.name}
              value={name}
              onChangeText={(text) => {
                editedRef.current = true;
                setName(text);
              }}
              mono
              multiline
              minLines={1}
              size="lg"
              editable={!adding}
              accessibilityLabel="File name"
            />
            <SaveToCard save={save} disabled={adding} />
          </>
        ) : null}

        {mobileNote ? <NoteRow text={mobileNote} /> : null}
        <NoSpaceBanner admission={space} leave={(go) => { onClose(); afterSheetCloses(go); }} />
        {message ? <Banner tone="danger" title={message} /> : null}

        <View style={styles.footer}>
          {/* Its own row: three buttons side by side would not fit at large text sizes. It sits above Start so Start is the lowest button. It downloads nothing, so a full phone still allows it. */}
          {phase === 'error' ? null : (
            <Button
              label={queueCopy.addToQueue}
              variant="secondary"
              size="lg"
              fullWidth
              loading={adding && queuedAdd}
              disabled={(phase !== 'ready' && !(adding && queuedAdd)) || !variant || save.blocked}
              onPress={() => void start(true)}
            />
          )}
          <View style={styles.actions}>
            <Button
              label="Copy link"
              icon={copiedNow ? 'check' : 'copy'}
              variant="ghost"
              onPress={() => {
                void onCopyLink(it.url).then((ok) => ok && flashCopied(copiedCopy.link));
              }}
              disabled={adding}
            />
            {phase === 'error' ? (
              canRetry ? <Button label="Try again" onPress={() => setTries((n) => n + 1)} /> : <Button label="Close" onPress={onClose} />
            ) : (
              <View style={styles.startCell}>
                <MorphButton label="Start" morphed={adding && !queuedAdd} disabled={phase !== 'ready' || !variant || doesntFit || save.blocked} onPress={() => void start()} />
              </View>
            )}
          </View>
        </View>
      </View>
    </FloatingSheet>
  );
}

const makeStyles = (c: ThemeColors) =>
  StyleSheet.create({
    body: { gap: spacing.sm },
    reading: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 48 },
    cards: { gap: spacing.sm },
    label: { ...type.bodyStrong, fontSize: type.size.md, color: c.textMuted },
    meta: { ...type.mono, fontSize: type.size.sm, color: c.textMuted },
    actions: { flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center', gap: spacing.sm },
    footer: { marginTop: spacing.md, gap: spacing.sm },
    startCell: { flex: 1, minWidth: 120 },
  });
