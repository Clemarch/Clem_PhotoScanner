import { memo, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  clearProgress,
  keepScreenAwake,
  markProgress,
  readDeviceReport,
  readInterruptedRun,
  requestPersistentStorage,
  readJsHeapMB,
  type InterruptedRun,
} from '../platform/device';
import {
  analyzeDay,
  buildQueue,
  singlesLast,
  calibrate,
  config,
  embeddingSimilarity,
  learnWeights,
  mainFaces,
  mergeChoices,
  mergeValidations,
  measureFace,
  measureSegmentation,
  photoKey,
  encodeEmbedding,
  sortChronologically,
  tooFast,
  type ChoiceRecord,
  type MediaItem,
  type DayAnalysis,
  type PackAnalysis,
  type PoseLink,
  type PoseTask,
  type PoseValidation,
  type ShadowComparison,
  shadowCompare,
  signatureDistance,
} from '../engine';
import { clearValidations, loadValidations, saveValidation } from '../platform/storage/validations';
import { loadExcludedSessions, saveExcludedSessions } from '../platform/storage/excludedSessions';
import { LINKS_EVENT, loadLinks, saveLinks } from '../platform/storage/links';
import { TriEclair, type EclairResult } from './screens/TriEclair';
import { reopenDonePacks } from './screens/ASupprimer';
import { clearChoices, loadChoices, removeChoice, saveChoice, saveChoices } from '../platform/storage/choices';
import { loadReports, saveReport, type SavedReport } from '../platform/storage/reports';
import { loadLastRun, runSignature, saveLastRun, type LastRun } from '../platform/storage/lastRun';
import {
  deleteSession,
  forgetCurrentSession,
  listSessions,
  loadSession,
  loadSessionItems,
  loadSessionPlan,
  loadSessionById,
  saveSessionRadio,
  saveSession,
  saveSessionSettings,
  setSessionClosed,
  storeSessionImages,
  updateSessionMeasures,
  clearPartialResults,
  fileSignature,
  loadPartialResults,
  savePartialResult,
  type SavedSession,
  type SessionSummary,
} from '../platform/storage/sessionStore';
import { SeanceTerminee } from './screens/SeanceTerminee';
import { forgetLastBackupCount } from '../platform/storage/backupFile';
import type { DeviceReport } from '../platform/device';
import { buildReport } from './report';
import { formatDate, formatMs } from './format';
import { eyePatches, keepRadio, kumoPhotoOf, makeRecord, needsEye, radioFaces, withEye, type Choice, type Choices } from './choices';
import { createFaceDetector, type FaceDetector } from '../platform/vision/faceDetector';
import { createObjectDetector, type ObjectDetector } from '../platform/vision/objectDetector';
import { findFaces } from '../platform/vision/retry';
import {
  createClassifier,
  createEmbedder,
  createGestureFinder,
  createSegmenter,
  type Classifier,
  type Embedder,
  type GestureFinder,
  type Segmenter,
} from '../platform/vision/sceneModels';
import { BandeauMiseAJour } from './BandeauMiseAJour';
import { createAnalyzer } from '../platform/worker/analyzer';
import { engineTestRunning, stopEngineTest } from '../platform/vision/engineTest';
import { kumoRunning, readKumoOutcome, runKumoInBackground, runKumoLab, stopKumo, type KumoOutcome } from '../platform/vision/kumoRunner';
import { EYE_RELEASE_WAIT_MS, runEyeInBackground, waitForRelease, type EyeRun } from '../platform/vision/eyeRunner';
import { setBusy, watchForegroundUpdates } from '../platform/update';
import { CRADIO_SET, ensureModels, KUMO_SET, modelsState, type ModelsState } from '../platform/storage/models';
import { cradioRunning, runCradio, stopCradio, type CradioJob } from '../platform/vision/cradioRunner';
import { backfillDefects, needsDefects } from './defectsBackfill';
import type { SavedSessionMeta } from '../platform/storage/sessionStore';
import type { AnalyzeResult } from '../platform/image/types';
import type { EyeProgress, Session } from './session';
import { APP_VERSION } from './version';
import { Accueil } from './screens/Accueil';
import { Analyse } from './screens/Analyse';
import { Reglages } from './screens/Reglages';
import { Labo } from './screens/Labo';
import { IconCorbeille, IconReglages, IconTrier } from './icons';
import { Paquets } from './screens/Paquets';
import { ASupprimer } from './screens/ASupprimer';
import { finalKeep } from './choices';

type Tab = 'paquets' | 'supprimer' | 'reglages';

/** « séance du 14/11 » : première date de prise de vue de la séance. */
const sessionLabel = (results: readonly AnalyzeResult[]): string => {
  const first = results.find((r) => r.item.capturedAt !== null)?.item.capturedAt ?? null;
  return first === null ? 'séance sans date' : `séance du ${formatDate(first)}`;
};

/** Mesures de la séance à réenregistrer avec celles du nouvel œil (sans toucher à ses réglages ni à son état). */
const sessionMeta = (session: Session): SavedSessionMeta => ({
  totalMs: session.totalMs,
  cancelled: session.cancelled,
  wakeLock: session.wakeLock,
  wakeLockInfo: session.wakeLockInfo,
  heapBeforeMB: session.heapBeforeMB,
  heapAfterMB: session.heapAfterMB,
  device: session.device,
  faceError: session.faceError,
  eyeInfo: session.eyeInfo ?? null,
  eyeStart: null,
  resumed: session.resumed,
  retriaged: session.retriaged,
});

/**
 * Onglet gardé en mémoire (28/11, « ça lag encore » entre les onglets) : changer d'onglet ne reconstruit plus des
 * centaines de vignettes, il affiche ce qui est déjà prêt. Caché, il ne se recalcule pas ; il se met à jour en
 * redevenant visible.
 */
const Onglet = memo(
  function Onglet({ active, children }: { active: boolean; children: ReactNode }) {
    return <div style={active ? undefined : { display: 'none' }}>{children}</div>;
  },
  (prev, next) => !prev.active && !next.active,
);

/** Rattrapage de C-RADIO : photos regardées d'affilée avant de laisser passer Kumo et le Labo (point 86). */
const RADIO_BATCH = 150;

export function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number; name: string } | null>(null);
  const [tab, setTab] = useState<Tab>('paquets');
  // Onglets déjà ouverts (gardés en mémoire), et où chacun avait été laissé.
  const [visited, setVisited] = useState<Set<Tab>>(() => new Set<Tab>(['paquets']));
  const scrollOf = useRef(new Map<string, number>());
  const [interrupted, setInterrupted] = useState<InterruptedRun | null>(null);
  const cancelRef = useRef(false);
  // Une analyse a été lancée : la séance relue au démarrage (plus lente) ne doit pas la remplacer.
  const startedRef = useRef(false);
  const [gap, setGap] = useState<number>(config.grouping.packGapSeconds);
  const [records, setRecords] = useState<ChoiceRecord[]>([]);
  const [recordsLoaded, setRecordsLoaded] = useState(false);
  // Séance terminée (tout est parti à la suppression) : ses photos ne s'affichent plus, mais elle peut être rouverte.
  const [closed, setClosed] = useState(false);
  // Onglet retrouvé là où on l'avait laissé ; une autre séance repart d'en haut, sans onglet gardé.
  useLayoutEffect(() => {
    window.scrollTo(0, scrollOf.current.get(`${session?.id ?? ''}|${tab}`) ?? 0);
  }, [tab]);
  useEffect(() => setVisited(new Set<Tab>(['paquets'])), [session?.id]);
  // Toutes les séances gardées sur l'iPhone (utilisateur, 20/11 : « possible de réouvrir la session si besoin et toutes
  // les autres antérieures »).
  const [seances, setSeances] = useState<SessionSummary[]>([]);
  // Tri éclair (jalon 6) : journal des poses validées, et file en cours (figée à l'ouverture).
  const [validations, setValidations] = useState<PoseValidation[]>([]);
  // Séances hors statistiques (photos déjà triées avant, par exemple) : leurs validations ne comptent pas.
  const [excluded, setExcluded] = useState<Set<string>>(loadExcludedSessions);
  const counted = useMemo(() => validations.filter((v) => !excluded.has(v.sessionId)), [validations, excluded]);
  const toggleCounted = (sessionId: string, count: boolean) =>
    setExcluded((set) => {
      const next = new Set(set);
      if (count) next.delete(sessionId);
      else next.add(sessionId);
      saveExcludedSessions(next);
      return next;
    });
  // Tri éclair ouvert : toutes les poses de la séance (pour revenir en arrière, point 87), la première montrée, et le mode
  // (« suite » : Valider saute les poses déjà validées). `n` : nouvelle ouverture (photo reliée : la file est refaite).
  const [eclair, setEclair] = useState<{ tasks: PoseTask[]; start: number; mode: 'suite' | 'tout'; n: number } | null>(null);
  // Photos reliées à la main à une pose (point 76), valables pour toutes les séances.
  const [links, setLinks] = useState<PoseLink[]>(loadLinks);
  const linkMap = useMemo(() => new Map(links.map((l) => [l.from, l.to])), [links]);
  useEffect(() => {
    const reload = () => setLinks(loadLinks());
    window.addEventListener(LINKS_EVENT, reload);
    return () => window.removeEventListener(LINKS_EVENT, reload);
  }, []);
  // Comparaison du nouvel œil : calcul un peu long, fait au calme (quelques secondes après la dernière validation).
  const [shadow, setShadow] = useState<ShadowComparison | null>(null);
  // Nouvel œil en arrière-plan : progression (affichée dans Réglages) et tâche en cours.
  const [eyeProgress, setEyeProgress] = useState<EyeProgress | null>(null);
  // Nouvel œil au travail. Une fois fini, sa progression reste affichée (« terminé ✓ ») mais ne bloque plus rien : avant
  // le 30/11, Kumo, Kumo du Labo et C-RADIO attendaient qu'elle disparaisse, ce qui n'arrivait qu'au redémarrage (point 83).
  const eyeActive = eyeProgress !== null && !eyeProgress.finished;
  // Labo d'apprentissage (jalon 7), ouvert par-dessus l'accueil ou les réglages.
  const [laboOpen, setLaboOpen] = useState(false);
  const eyeRun = useRef<EyeRun | null>(null);
  const eyeToken = useRef(0);
  // Modèles du nouvel œil : état du téléchargement (accueil) et attente avant de lancer l'œil.
  const [models, setModels] = useState<ModelsState | null>(null);
  const modelsPromise = useRef<Promise<ModelsState | null> | null>(null);
  // Téléchargement en cours (un seul à la fois), analyse en cours, et téléchargement à reprendre après elle.
  const modelsDownload = useRef<AbortController | null>(null);
  const analysing = useRef(false);
  const resumeModels = useRef(false);
  // Kumo en coulisse (jalon 9, étape 1, point 79) : fichiers (téléchargés après ceux du nouvel œil), calcul, résultat.
  const [kumoReady, setKumoReady] = useState(false);
  const kumoDownload = useRef<AbortController | null>(null);
  const [kumoBusy, setKumoBusy] = useState(false);
  const [kumoOutcome, setKumoOutcome] = useState<KumoOutcome | null>(null);
  const kumoDone = useRef<string | null>(null);
  // Kumo dans le Labo (étape 2, point 80) : calcul en arrière-plan des séances qui manquent, une fois par état des choix.
  const [kumoLab, setKumoLab] = useState<{ done: number; total: number; running: boolean; error: string | null; version: number }>({ done: 0, total: 0, running: false, error: null, version: 0 });
  const kumoLabKey = useRef<string | null>(null);
  // C-RADIO en coulisse (étape 3, point 81) : fichiers (après Kumo), rattrapage des photos de vos choix.
  const [radioReady, setRadioReady] = useState(false);
  const radioDownload = useRef<AbortController | null>(null);
  const [radio, setRadio] = useState<{ done: number; total: number; running: boolean; error: string | null; msPerPhoto: number | null; version: number }>({ done: 0, total: 0, running: false, error: null, msPerPhoto: null, version: 0 });
  // Photos de séance déjà confiées à C-RADIO (« séance|photo ») : une photo qu'il n'a pas su lire n'est pas reprise en boucle.
  const radioTried = useRef(new Set<string>());
  /** Photos de la séance que C-RADIO n'a pas encore regardées (photos analysées seulement, comme le nouvel œil). */
  // C-RADIO 2 (point 86, ≈ 5 s par photo) : d'abord les photos que Kumo juge (poses d'au moins deux photos), pour que
  // son avis arrive vite dans le tri éclair ; les photos seules suivent avec le rattrapage.
  const dayRef = useRef<DayAnalysis | null>(null);
  const sessionRadioIds = (s: Session): string[] => {
    const judged = new Set(dayRef.current?.packs.flatMap((p) => p.poses.filter((x) => x.items.length >= 2).flatMap((x) => x.items.map((it) => it.id))) ?? []);
    return s.results
      .filter((r) => r.item.kind === 'photo' && !r.item.isRaw && r.item.camera !== false && !r.diagnostic.error && !r.item.rdino && !radioTried.current.has(`${s.id}|${r.item.id}`))
      .filter((r) => judged.size === 0 || judged.has(r.item.id))
      .map((r) => r.item.id);
  };
  const radioKey = useRef<string | null>(null);
  // App passée en arrière-plan (autre app ouverte, écran verrouillé) : iOS endort les pages web, aucun calcul ne peut
  // continuer. Kumo et C-RADIO s'arrêtent proprement (rien n'est compté comme une panne, chaque résultat déjà obtenu
  // est gardé) et reprennent au retour (point 84). L'analyse et le nouvel œil ont leur propre reprise (points 73, 25/11).
  const [pageHidden, setPageHidden] = useState(() => typeof document !== 'undefined' && document.visibilityState === 'hidden');
  const downloadKumo = () => {
    if (kumoDownload.current || analysing.current) return;
    const controller = new AbortController();
    kumoDownload.current = controller;
    void ensureModels(() => {}, controller.signal, KUMO_SET)
      .then((state) => setKumoReady(state.ready))
      .finally(() => {
        if (kumoDownload.current === controller) kumoDownload.current = null;
      });
  };
  /** Arrête Kumo (une analyse ou le nouvel œil passe avant) ; il sera relancé ensuite pour cette séance. */
  const pauseKumo = () => {
    kumoDownload.current?.abort();
    kumoDownload.current = null;
    radioDownload.current?.abort();
    radioDownload.current = null;
    if (cradioRunning()) {
      stopCradio();
      radioKey.current = null;
      setRadio((r) => ({ ...r, running: false }));
    }
    if (kumoRunning()) {
      stopKumo();
      kumoDone.current = null;
      kumoLabKey.current = null;
      setKumoBusy(false);
      setKumoLab((k) => ({ ...k, running: false }));
    }
  };
  useEffect(() => {
    const onVisibility = () => {
      const hidden = document.visibilityState === 'hidden';
      if (hidden) pauseKumo();
      setPageHidden(hidden);
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);
  /**
   * Télécharge les modèles manquants. Jamais deux fois en même temps (« Réessayer » touché deux fois), ni pendant une
   * analyse : son tampon de 95 Mo s'ajouterait à la mémoire de l'analyse, celle qu'iOS surveille ; il reprend après.
   */
  const downloadModels = (): Promise<ModelsState | null> => {
    if (modelsDownload.current && modelsPromise.current) return modelsPromise.current;
    if (analysing.current) {
      resumeModels.current = true;
      return Promise.resolve(null);
    }
    const controller = new AbortController();
    modelsDownload.current = controller;
    const promise = ensureModels(setModels, controller.signal)
      .then((state) => {
        // Séance qui attendait ses modèles (téléchargement échoué puis relancé) : le nouvel œil s'y met maintenant.
        const waiting = pendingEye.current;
        if (state?.ready && waiting) {
          pendingEye.current = null;
          waiting.meta.eyeInfo = null;
          runEye(waiting.sessionId, waiting.results, waiting.originals, waiting.meta);
        }
        return state;
      })
      .finally(() => {
        if (modelsDownload.current === controller) modelsDownload.current = null;
      });
    modelsPromise.current = promise;
    return promise;
  };
  const retryModels = () => void downloadModels();
  // Séance dont le nouvel œil attend ses modèles.
  const pendingEye = useRef<{ sessionId: string; results: AnalyzeResult[]; originals: Map<string, Blob>; meta: SavedSessionMeta } | null>(null);
  // Une analyse vient de se terminer : le tri éclair s'ouvre de lui-même.
  const [justAnalyzed, setJustAnalyzed] = useState(false);
  const refreshSeances = () => void listSessions().then(setSeances);
  // Réglages ouverts par-dessus l'accueil.
  const [settingsOpen, setSettingsOpen] = useState(false);
  // Paquets rattachés à la main au paquet précédent (pour cette journée).
  const [joined, setJoined] = useState<Set<string>>(new Set());
  const [reports, setReports] = useState<SavedReport[]>([]);
  // Séance précédente (pour reprendre au bon endroit) et séance en cours.
  const [runs, setRuns] = useState<{ previous: LastRun | null; latest: LastRun | null }>(() => ({ previous: null, latest: loadLastRun() }));

  // Nouvelle version cherchée au lancement et à chaque retour dans l'app (25/11).
  useEffect(() => watchForegroundUpdates(), []);

  useEffect(() => {
    setInterrupted(readInterruptedRun());
    clearProgress();
    void loadChoices().then((list) => {
      setRecords(list);
      setRecordsLoaded(true);
    });
    void loadReports().then(setReports);
    void loadValidations().then(setValidations);
    // Séance en cours reprise si iOS a fermé l'app en arrière-plan (passage dans une autre app, mémoire).
    void loadSession().then((saved) => {
      if (!saved || startedRef.current) return;
      setSession(openSaved(saved, 'reprise'));
    });
    refreshSeances();
    // Modèles du nouvel œil : vérifiés, et téléchargés s'il le faut, dès l'ouverture (progression sur l'accueil).
    modelsPromise.current = modelsState().then((state) => {
      setModels(state);
      return state.ready ? state : downloadModels();
    });
    // Protège les choix enregistrés contre l'effacement automatique de Safari.
    void requestPersistentStorage();
  }, []);

  /** Séance gardée → séance affichée (vignettes et aperçus relus sur l'iPhone, réglages repris). */
  function openSaved(saved: SavedSession, how: 'reprise' | 'rouverte'): Session {
    const thumbnails = new Map<string, string>();
    const previews = new Map<string, string>();
    for (const r of saved.results) {
      if (r.thumbnail) thumbnails.set(r.item.id, URL.createObjectURL(r.thumbnail));
      if (r.preview) previews.set(r.item.id, URL.createObjectURL(r.preview));
    }
    setGap(saved.settings?.gap ?? config.grouping.packGapSeconds);
    setJoined(new Set(saved.settings?.joined ?? []));
    setClosed(false);
    setRecovering(null);
    return {
      id: saved.sessionId,
      results: saved.results.map((r) => ({ ...r, frame: null })),
      thumbnails,
      previews,
      originals: new Map(),
      ...saved.meta,
      device: saved.meta.device as DeviceReport,
      restored: how === 'reprise',
      reopened: how === 'rouverte',
    };
  }

  const releaseUrls = (s: Session | null) => {
    s?.thumbnails.forEach((url) => URL.revokeObjectURL(url));
    s?.previews.forEach((url) => URL.revokeObjectURL(url));
  };

  /** Rouvre une séance : celle qui est affichée (terminée), ou une plus ancienne. */
  const reopen = async (sessionId: string) => {
    if (session?.id === sessionId) {
      setClosed(false);
    } else {
      const saved = await loadSessionById(sessionId);
      if (!saved) return;
      // Nouvel œil de la séance précédente : arrêté, y compris s'il attendait encore ses modèles.
      eyeToken.current++;
      eyeRun.current?.cancel();
      eyeRun.current = null;
      releaseUrls(session);
      setSession(openSaved(saved, 'rouverte'));
    }
    await setSessionClosed(sessionId, false);
    scrollOf.current.clear();
    setSettingsOpen(false);
    setTab('paquets');
    window.scrollTo({ top: 0 });
    refreshSeances();
  };

  /** Tout est parti à la suppression : la séance se termine. */
  const finish = () => {
    if (!session) return;
    setClosed(true);
    setTab((t) => (t === 'supprimer' ? 'paquets' : t));
    window.scrollTo({ top: 0 });
    void setSessionClosed(session.id, true).then(refreshSeances);
  };

  /** Referme une séance rouverte (29/11, utilisateur : « pouvoir refermer des séances anciennes rouvertes ») : rien
   *  n'est envoyé à la suppression, la séance redevient « terminée » et sort de l'onglet Trier. */
  const closeSaved = async (sessionId: string) => {
    if (session?.id === sessionId) {
      setClosed(true);
      setTab('paquets');
      window.scrollTo({ top: 0 });
    }
    await setSessionClosed(sessionId, true);
    refreshSeances();
  };

  const removeSaved = async (sessionId: string) => {
    await deleteSession(sessionId);
    refreshSeances();
  };

  /**
   * Images d'une séance reprise devenues illisibles : l'utilisateur re-choisit les mêmes photos, reconnues par leur nom
   * et leur taille. Seules les images sont refaites (pas l'analyse) ; les choix ne bougent pas. Les photos d'origine
   * redeviennent aussi accessibles pour le zoom.
   */
  const [recovering, setRecovering] = useState<{ done: number; total: number; found?: number } | null>(null);
  const recoverImages = async (files: File[]) => {
    const current = session;
    if (!current || recovering) return;
    const bySignature = new Map(current.results.map((r) => [`${r.item.fileName}|${r.item.sizeBytes}`, r]));
    // Secours : même nom seulement, s'il est unique dans la séance (l'iPhone peut convertir la photo autrement).
    const names = new Map<string, AnalyzeResult | null>();
    for (const r of current.results) names.set(r.item.fileName, names.has(r.item.fileName) ? null : r);
    const matches = files
      .map((file) => ({ file, result: bySignature.get(fileSignature(file)) ?? names.get(file.name) ?? undefined }))
      .filter((m) => m.result);
    setRecovering({ done: 0, total: matches.length });
    const thumbnails = new Map(current.thumbnails);
    const previews = new Map(current.previews);
    const originals = new Map(current.originals);
    const fresh = new Map<string, { thumbnail: Blob | null; preview: Blob | null }>();
    const analyzer = createAnalyzer();
    try {
      for (let i = 0; i < matches.length; i++) {
        const { file, result } = matches[i]!;
        const id = result!.item.id;
        originals.set(id, file);
        if (!thumbnails.has(id) || !previews.has(id)) {
          try {
            const redone = await analyzer.analyze(id, file);
            redone.frame?.bitmap.close();
            if (redone.thumbnail) {
              fresh.set(id, { thumbnail: redone.thumbnail, preview: redone.preview });
              const oldThumb = thumbnails.get(id);
              const oldPreview = previews.get(id);
              if (oldThumb) URL.revokeObjectURL(oldThumb);
              if (oldPreview) URL.revokeObjectURL(oldPreview);
              thumbnails.set(id, URL.createObjectURL(redone.thumbnail));
              if (redone.preview) previews.set(id, URL.createObjectURL(redone.preview));
            }
          } catch {
            // Photo illisible : elle reste sans image.
          }
        }
        setRecovering({ done: i + 1, total: matches.length });
      }
    } finally {
      analyzer.dispose();
    }
    const results = current.results.map((r) => (fresh.has(r.item.id) ? { ...r, ...fresh.get(r.item.id)! } : r));
    setSession((s) => (s && s.id === current.id ? { ...s, results, thumbnails, previews, originals } : s));
    setRecovering({ done: matches.length, total: matches.length, found: fresh.size });
    // Gardées au format relisible : la prochaine reprise les montrera.
    if (fresh.size > 0) void storeSessionImages(current.id, results);
  };

  // Une mise à jour arrivée en retard ne recharge jamais l'app pendant un travail (analyse, séance ouverte).
  useEffect(() => setBusy(Boolean(progress || session)), [progress, session]);

  // Choix de l'utilisateur, et goûts appris à partir de tous ses choix enregistrés sur l'appareil.
  const choices = useMemo<Choices>(() => ({ byKey: new Map(records.map((r) => [r.key, r])) }), [records]);
  // Pages sous le tri éclair (paquets, suppression) : mises à jour sans bloquer l'écran.
  const pageChoices = useDeferredValue(choices);
  // Pendant le tri éclair, les gros calculs (goûts appris, toute la séance recalculée, comparaison du nouvel œil,
  // rapport) attendent sa fermeture : sinon chaque pose validée bloquait l'écran 1 à 3 s (utilisateur, 25/11). Le tri
  // éclair travaille sur sa propre liste de poses, figée à l'ouverture : rien ne change pour lui.
  const eclairOpen = eclair !== null;
  // Goûts appris (et toute la séance recalculée) un temps après le toucher : la photo touchée change d'état tout de suite.
  const deferredRecords = useDeferredValue(records);
  const learningRecords = useRef(deferredRecords);
  if (!eclairOpen) learningRecords.current = deferredRecords;
  const learned = useMemo(() => learnWeights(learningRecords.current), [learningRecords.current]);
  // Avis de Kumo sur les photos de la séance ouverte (point 84), montrés dans le tri éclair : repris de ce qui a été
  // gardé (calculé avant une fermeture de l'app), puis remplacés dès qu'un nouveau calcul arrive.
  useEffect(() => {
    if (session) setKumoOutcome(readKumoOutcome(session.id));
  }, [session?.id]);
  const kumoProbs = useMemo(
    () => (session && kumoOutcome?.sessionId === session.id && kumoOutcome.probabilities ? new Map(kumoOutcome.probabilities) : null),
    [session?.id, kumoOutcome],
  );
  const recordsRef = useRef(records);
  const sessionRef = useRef(session);
  sessionRef.current = session;
  recordsRef.current = records;
  useEffect(() => {
    if (eclairOpen) return;
    const timer = window.setTimeout(() => setShadow(shadowCompare(counted, recordsRef.current)), 3000);
    return () => window.clearTimeout(timer);
  }, [counted, eclairOpen]);
  // Fiche des défauts (point 86) rattrapée pour les anciens choix, à partir des séances gardées : une fois au
  // lancement (puis seulement s'il en manque encore), jamais pendant une analyse. Rien d'autre ne change dans les choix.
  const defectsDone = useRef<string | null>(null);
  useEffect(() => {
    if (!recordsLoaded || progress || pageHidden || analysing.current) return;
    const need = records.filter(needsDefects).length;
    const key = `${need}|${seances.length}`;
    if (need === 0 || defectsDone.current === key) return;
    defectsDone.current = key;
    void backfillDefects(records, learned, linkMap, () => analysing.current || document.visibilityState === 'hidden').then((found) => {
      if (found.size === 0) return;
      const patched = recordsRef.current.filter((r) => found.has(r.key) && needsDefects(r)).map((r) => ({ ...r, dfx: found.get(r.key)! }));
      if (patched.length === 0) return;
      const byKey = new Map(patched.map((r) => [r.key, r]));
      setRecords((list) => list.map((r) => byKey.get(r.key) ?? r));
      void saveChoices(patched);
    });
  }, [recordsLoaded, progress, pageHidden, records, seances.length, learned, linkMap]);
  const items = useMemo(() => session?.results.map((r) => r.item) ?? [], [session]);
  // Paquets toujours découpés selon ce que montrent les photos (utilisateur, 20/11 : l'interrupteur n'avait pas de sens).
  const day = useMemo(() => analyzeDay(items, gap, learned, joined, true, linkMap), [items, gap, learned, joined, linkMap]);
  dayRef.current = day;
  // Ce que vos goûts appris changent dans cette séance (utilisateur, 26/11 : « je ne vois rien de mes goûts ») :
  // décisions comparées à celles de la formule seule. Calculé seulement quand le labo est ouvert.
  const tasteEffect = useMemo(() => {
    if (!laboOpen || !session || Object.keys(learned).length === 0) return null;
    const base = analyzeDay(items, gap, {}, joined, true, linkMap);
    const baseKeep = new Map<string, boolean>();
    for (const p of base.packs) for (const [id, d] of p.decisions) baseKeep.set(id, d.keep);
    let changed = 0;
    let total = 0;
    for (const p of day.packs)
      for (const [id, d] of p.decisions) {
        total++;
        if (baseKeep.has(id) && baseKeep.get(id) !== d.keep) changed++;
      }
    return { changed, total };
  }, [laboOpen, session, items, gap, joined, learned, day, linkMap]);

  // File du tri éclair : poses à trancher, sans celles déjà validées dans cette séance, ni les « sûres » (l'app y a fait
  // ses preuves sur vos validations passées).
  const calibration = useMemo(() => calibrate(counted), [counted]);
  const queue = useMemo(() => buildQueue(day, (it, p) => finalKeep(it, p, choices), calibration), [day, choices, calibration]);
  const validatedHere = useMemo(() => {
    const prefix = `${session?.id ?? ''}|`;
    return new Set(validations.filter((v) => v.id.startsWith(prefix)).map((v) => v.id.slice(prefix.length)));
  }, [validations, session]);
  // Toutes les poses pas encore validées, « sûres » comprises (utilisateur, 27/11 : « je souhaite toutes les voir »).
  // Photos déjà vues lors d'une séance précédente (28/11, « si je sélectionne des photos déjà traitées, elles ne seront
  // pas retraitées ? ») : validées dans un tri éclair, ou choisies à la main. Une pose dont toutes les photos ont déjà
  // été vues n'est pas reproposée ; leurs choix d'alors s'appliquent (garder, ou partir à la suppression). Les accords
  // silencieux (photos jamais regardées) ne comptent pas comme vus.
  const seenBefore = useMemo(() => {
    const keys = new Set<string>();
    for (const v of validations) if (!v.id.startsWith(`${session?.id ?? ''}|`)) for (const k of v.keys) keys.add(k);
    for (const r of records) if (!r.implicit && !r.via) keys.add(r.key);
    return keys;
  }, [validations, records, session]);
  // Poses de plusieurs photos d'abord, puis un seul écran pour toutes les photos seules (point 74).
  const pending = useMemo(
    () => singlesLast(queue.filter((t) => !validatedHere.has(t.key) && !t.items.every((it) => seenBefore.has(photoKey(it))))),
    [queue, validatedHere, seenBefore],
  );
  /**
   * Poses jamais vues dans le tri éclair, séance par séance (utilisateur, 27/11 : « beaucoup de photos que je n'ai
   * jamais vues en comparaison… je voudrais les voir de nouveau »). Une pose compte si aucune validation ne la
   * concerne et qu'au moins une de ses photos est encore gardée (les autres sont déjà parties à la suppression).
   */
  const [unseen, setUnseen] = useState<Map<string, number> | null>(null);
  const findUnseen = async () => {
    const out = new Map<string, number>();
    const validated = new Set(validations.map((v) => v.id));
    for (const s of await listSessions()) {
      const plan = await loadSessionPlan(s.sessionId);
      if (plan.items.length === 0) continue;
      const d = analyzeDay(plan.items, plan.settings?.gap ?? config.grouping.packGapSeconds, learned, new Set(plan.settings?.joined ?? []), true, linkMap);
      const tasks = buildQueue(d, (it, p) => finalKeep(it, p, choices), calibration);
      const count = tasks.filter((t) => !validated.has(`${s.sessionId}|${t.key}`) && t.items.some((it) => finalKeep(it, t.pack, choices).keep)).length;
      if (count > 0) out.set(s.sessionId, count);
      // Laisse respirer l'écran entre deux séances.
      await new Promise((r) => window.setTimeout(r, 0));
    }
    setUnseen(out);
    return out;
  };
  // « Revoir » : la séance est rouverte, puis le tri éclair s'ouvre sur ses poses pas encore validées.
  // Une pose validée de plus : le compte des poses jamais vues n'est plus juste, il sera refait à la demande.
  useEffect(() => setUnseen(null), [validations.length]);
  const reviewAfterOpen = useRef<string | null>(null);
  const reviewUnseen = async (sessionId: string) => {
    reviewAfterOpen.current = sessionId;
    await reopen(sessionId);
  };
  useEffect(() => {
    if (!session || reviewAfterOpen.current !== session.id || closed) return;
    reviewAfterOpen.current = null;
    if (pending.length > 0) openEclair('suite');
  }, [session, closed, pending]);
  // Pose encore à trancher (point 87) : ni validée dans cette séance, ni déjà vue lors d'une séance précédente.
  const pendingKeys = useMemo(() => new Set(queue.filter((t) => !validatedHere.has(t.key) && !t.items.every((it) => seenBefore.has(photoKey(it)))).map((t) => t.key)), [queue, validatedHere, seenBefore]);
  const isPendingTask = (t: PoseTask) => (t.parts ? t.parts.some((p) => pendingKeys.has(p.key)) : pendingKeys.has(t.key));
  /**
   * Le tri éclair reçoit toujours toutes les poses (utilisateur, 05/12 : « je ne pouvais plus retourner en arrière sur
   * les poses déjà traitées ») ; « suite » démarre sur la première à trancher, `focus` sur la pose d'une photo donnée.
   */
  const openEclair = (which: 'suite' | 'tout', focus?: string) => {
    const tasks = singlesLast(queue);
    const at = focus
      ? tasks.findIndex((t) => t.items.some((it) => it.id === focus))
      : which === 'suite'
        ? tasks.findIndex(isPendingTask)
        : 0;
    setEclair((e) => ({ tasks, start: Math.max(0, at), mode: which, n: (e?.n ?? 0) + 1 }));
  };

  /**
   * « Relier à une pose » (point 76, utilisateur, 28/11) : une photo restée seule va avec la pose choisie. Le lien est
   * gardé (avec la ressemblance et l'écart de temps, pour régler le découpage) ; le tri éclair montre aussitôt la pose
   * complétée, à valider à la place de la photo seule.
   */
  const relinked = useRef<string | null>(null);
  const linkPhoto = (item: MediaItem, target: MediaItem) => {
    const link: PoseLink = {
      from: photoKey(item),
      to: photoKey(target),
      at: Date.now(),
      sim: embeddingSimilarity(item.embedding, target.embedding),
      seconds: item.capturedAt !== null && target.capturedAt !== null ? Math.round(Math.abs(item.capturedAt - target.capturedAt) / 1000) : null,
    };
    relinked.current = item.id;
    setLinks((list) => {
      const next = [...list.filter((l) => l.from !== link.from), link];
      saveLinks(next);
      return next;
    });
  };
  // Nouvelle file calculée avec le lien : la pose complétée prend la place de la photo seule dans le tri éclair.
  useEffect(() => {
    const id = relinked.current;
    if (!id) return;
    const task = queue.find((t) => t.items.some((it) => it.id === id));
    if (!task || task.items.length < 2) return;
    relinked.current = null;
    // File refaite (la pose d'où part la photo a changé elle aussi), ouverte sur la pose complétée.
    if (eclair) openEclair(eclair.mode, id);
  }, [queue]);
  /** Poses où relier une photo : toutes celles de la séance, les plus proches dans le temps d'abord. */
  const linkTargets = (id: string): { key: string; items: MediaItem[]; best: MediaItem; seconds: number | null }[] => {
    const at = items.find((it) => it.id === id)?.capturedAt ?? null;
    return day.packs
      .flatMap((pack) =>
        pack.poses
          .filter((pose) => !pose.items.some((it) => it.id === id))
          .map((pose) => {
            const best = pose.items.find((it) => pack.decisions.get(it.id)?.code === 'meilleure') ?? pose.items[0]!;
            const gaps = pose.items.flatMap((it) => (at !== null && it.capturedAt !== null ? [it.capturedAt - at] : []));
            const nearest = gaps.length ? gaps.reduce((a, b) => (Math.abs(b) < Math.abs(a) ? b : a)) / 1000 : null;
            return { key: `${pack.key}|${pose.id}`, items: pose.items, best, seconds: nearest };
          }),
      )
      .sort((a, b) => Math.abs(a.seconds ?? Infinity) - Math.abs(b.seconds ?? Infinity));
  };
  // Une analyse vient de se terminer : le tri éclair s'ouvre de lui-même s'il y a des poses à trancher.
  useEffect(() => {
    if (!justAnalyzed || !session) return;
    setJustAnalyzed(false);
    if (pending.length > 0) openEclair('suite');
  }, [justAnalyzed, session, pending]);

  // Rapport de l'analyse en cours, conservé sur l'iPhone et mis à jour avec les choix (4 s après le dernier, pour ne
  // pas ralentir l'app pendant qu'on trie : le rapport recalcule l'accord honnête, qui demande un peu de calcul).
  useEffect(() => {
    if (!session || session.cancelled || eclairOpen) return;
    const timer = window.setTimeout(() => {
      const photos = session.results.length;
      const first = session.results.find((r) => r.item.capturedAt !== null)?.item.capturedAt ?? null;
      const chosen = session.results.filter((r) => records.some((c) => c.key === photoKey(r.item))).length;
      void saveReport({
        id: session.id,
        at: Date.now(),
        title: `${first ? formatDate(first) : 'Sans date'} · ${photos} photos · ${chosen} choix`,
        text: buildReport(session, day, records, learned, validations, shadow, excluded),
      }).then(() => loadReports().then(setReports));
    }, 4000);
    return () => window.clearTimeout(timer);
  }, [session, day, records, learned, validations, shadow, eclairOpen, excluded]);

  // Réglages de la séance (écart entre paquets, paquets réunis) gardés avec elle.
  useEffect(() => {
    if (session) void saveSessionSettings(session.id, { gap, joined: [...joined] });
  }, [session, gap, joined]);

  /** Le nouvel œil attend que ses modèles soient sur l'iPhone (téléchargés à l'ouverture), puis se lance. */
  const startEye = (
    sessionId: string,
    results: AnalyzeResult[],
    originals: Map<string, Blob>,
    meta: SavedSessionMeta,
    engines: readonly WeakRef<object>[] = [],
  ) => {
    const token = ++eyeToken.current;
    // Visible tout de suite (25/11, « je ne vois pas l'œil avancer ») : en attente, puis la progression.
    const waitingTotal = results.filter((r) => r.item.kind === 'photo' && !r.item.isRaw && r.item.camera !== false && !r.diagnostic.error && originals.has(r.item.id)).length;
    if (waitingTotal > 0) setEyeProgress({ sessionId, label: sessionLabel(results), done: 0, total: waitingTotal, waiting: true });
    // Mémoire (25/11, point 58) : le nouvel œil attend aussi que Safari ait rendu la mémoire des moteurs de l'analyse.
    void Promise.all([(modelsPromise.current ?? Promise.resolve(null)).catch(() => null), waitForRelease(engines, EYE_RELEASE_WAIT_MS)]).then(
      ([state, release]) => {
        if (token !== eyeToken.current) return; // une autre analyse a commencé entre-temps
        const note = engines.length
          ? release.freed
            ? `mémoire de l’analyse rendue après ${formatMs(release.ms)}`
            : `mémoire de l’analyse pas encore rendue après ${formatMs(release.ms)}, lancé quand même`
          : null;
        if (!state?.ready) {
          setEyeProgress((p) => (p?.sessionId === sessionId && p.waiting ? null : p));
          pendingEye.current = { sessionId, results, originals, meta };
          meta.eyeInfo ??= `modèles pas encore téléchargés${state?.error ? ` (${state.error})` : ''}`;
          setSession((s) => (s && s.id === sessionId ? { ...s, eyeInfo: meta.eyeInfo } : s));
          return;
        }
        runEye(sessionId, results, originals, meta, note);
        // Rien lancé (aucune photo, ou une analyse a commencé) : l'attente n'est plus affichée.
        if (!eyeRun.current) setEyeProgress((p) => (p?.sessionId === sessionId && p.waiting ? null : p));
      },
    );
  };

  /**
   * Nouvel œil en arrière-plan : une photo à la fois. Chaque résultat complète la photo (empreinte SigLIP 2, émotions
   * des visages) et les choix déjà faits sur elle ; à la fin, la séance est réenregistrée avec ces mesures.
   */
  const runEye = (sessionId: string, results: AnalyzeResult[], originals: Map<string, Blob>, meta: SavedSessionMeta, note: string | null = null, after?: () => void) => {
    // Jamais pendant une analyse : ses six moteurs et le nouvel œil ne doivent pas se disputer la mémoire (point 58).
    if (analysing.current) return;
    // Pendant l'essai des nouveaux moteurs : pas de nouvel œil (il repartira avec le rattrapage des séances).
    if (engineTestRunning()) return;
    pauseKumo();
    eyeRun.current?.cancel();
    const byId = new Map(results.map((r) => [r.item.id, r]));
    // Photos réellement analysées seulement : RAW et vidéos sont mis de côté, jamais décodés ; captures non plus.
    const photos = results
      .filter((r) => r.item.kind === 'photo' && !r.item.isRaw && r.item.camera !== false && !r.diagnostic.error && originals.has(r.item.id))
      .map((r) => ({ id: r.item.id, file: originals.get(r.item.id)!, boxes: mainFaces(r.item.faces).map((f) => f.box) }));
    if (photos.length === 0) return;
    setEyeProgress({ sessionId, label: sessionLabel(results), done: 0, total: photos.length });
    // Les informations du rapport décrivent ce passage-ci (une erreur d'un passage précédent n'est plus vraie).
    meta.eyeInfo = null;
    meta.eyeStart = null;
    let handled = 0;
    let succeeded = 0;
    eyeRun.current = runEyeInBackground(
      photos,
      (response) => {
        const result = byId.get(response.id);
        if (!result) return;
        if (response.ok) {
          succeeded++;
          result.item.clip = response.clip;
          mainFaces(result.item.faces).forEach((face, i) => {
            face.emotion = response.emotions[i] ?? null;
            face.clip = response.faceClips?.[i] ?? null;
          });
          result.item.eyeV = config.ranker.eyeVersion;
          result.diagnostic.eyeMs = response.ms;
          // Choix déjà faits sur cette photo pendant que l'œil travaillait : complétés (empreinte, émotions, visages).
          const key = photoKey(result.item);
          const existing = recordsRef.current.find((r) => r.key === key);
          const patched = existing ? eyePatches([existing], [result.item])[0] : undefined;
          if (patched) {
            // Complété sur la version en cours du choix (un choix plus récent n'est pas remplacé par l'ancien).
            setRecords((list) => list.map((r) => (r.key === key ? withEye(r, patched) : r)));
            void saveChoice(withEye(existing!, patched));
          }
        } else meta.eyeInfo ??= response.error;
        // Mesures gardées au fur et à mesure : si iOS ferme l'app en route, elles ne sont pas perdues.
        if (++handled % 50 === 0) void updateSessionMeasures(sessionId, results, meta);
        setEyeProgress((p) => (p && p.sessionId === sessionId ? { ...p, done: p.done + 1 } : p));
      },
      (error, attempts, firstError) => {
        if (error) meta.eyeInfo ??= error;
        const load =
          error && succeeded === 0
            ? `non chargé après ${attempts} essai${attempts > 1 ? 's' : ''}`
            : attempts > 1
              ? `chargé au ${attempts}e essai (avant : ${firstError ?? '?'})`
              : 'chargé du premier coup';
        meta.eyeStart = [note, load].filter(Boolean).join(' · ');
        eyeRun.current = null;
        setEyeProgress((p) => (p && p.sessionId === sessionId ? { ...p, total: p.done, finished: true } : p));
        setSession((s) => (s && s.id === sessionId ? { ...s, eyeInfo: meta.eyeInfo, eyeStart: meta.eyeStart } : s));
        // Mesures gardées avec la séance (reprise, réouverture), sans toucher à ses réglages, à son état (terminée) ni à
        // la séance ouverte ; rien si elle a été effacée entre-temps.
        void updateSessionMeasures(sessionId, results, meta);
        // Choix faits pendant que le nouvel œil travaillait : complétés avec ses mesures.
        applyEyePatches(results.map((r) => r.item));
        // Rattrapage : la séance gardée suivante (27/11 : une seule séance revue par lancement, c'était trop peu).
        after?.();
      },
    );
  };

  // Kumo en coulisse (point 79) : une fois par séance, quand plus rien d'autre ne tourne (analyse, nouvel œil, essai).
  // Il ne décide rien : son avis va au rapport, puis au Labo (étape 2).
  // Fichiers de Kumo : vérifiés, et téléchargés s'il le faut, une fois ceux du nouvel œil là, hors analyse.
  useEffect(() => {
    if (!models?.ready || progress || pageHidden || kumoReady || kumoDownload.current) return;
    void modelsState(KUMO_SET).then((state) => (state.ready ? setKumoReady(true) : downloadKumo()));
  }, [models, progress, kumoReady, pageHidden]);
  useEffect(() => {
    if (!session || !day || !recordsLoaded || !kumoReady || pageHidden || progress || eyeActive || analysing.current || eyeRun.current) return;
    if (engineTestRunning() || kumoRunning() || cradioRunning()) return;
    // Une fois par séance : déjà calculé (ou l'app s'est fermée pendant le calcul : pas de nouvel essai en boucle).
    if (kumoDone.current === session.id || readKumoOutcome(session.id)) return;
    // Kumo lit l'image avec C-RADIO (point 84) : il attend que C-RADIO ait regardé les photos de la séance.
    if (radioReady && config.kumo.eye === 'radio' && sessionRadioIds(session).length > 0) return;
    const poses = day.packs.flatMap((pack) =>
      pack.poses.filter((p) => p.items.length >= 2).map((p) => p.items.flatMap((item) => kumoPhotoOf(item, pack) ?? [])).filter((p) => p.length >= 2),
    );
    kumoDone.current = session.id;
    if (poses.length === 0) return;
    setKumoBusy(true);
    runKumoInBackground({ sessionId: session.id, records, validations, excluded: [...excluded], poses }, (outcome) => {
      setKumoBusy(false);
      setKumoOutcome(outcome);
    });
  }, [session, day, recordsLoaded, models, progress, eyeActive, kumoReady, kumoBusy, radio.running, radio.version, radioReady, pageHidden]);

  // Kumo dans le Labo : quand plus rien ne tourne (Kumo de la séance compris), les séances qui manquent sont calculées
  // en arrière-plan (~40 s chacune) et gardées ; seules les nouvelles le sont la fois suivante.
  useEffect(() => {
    if (!recordsLoaded || !kumoReady || pageHidden || progress || eyeActive || kumoBusy || analysing.current || eyeRun.current) return;
    if (engineTestRunning() || kumoRunning() || cradioRunning() || validations.length === 0) return;
    // La séance ouverte d'abord (1 min) : le Labo (plusieurs minutes) passe après.
    if (session && !closed && day && kumoDone.current !== session.id && !readKumoOutcome(session.id)) return;
    // Rattrapages (fiche des défauts, C-RADIO 2, point 86) : le Labo repasse de temps en temps ; il ne recalcule que les
    // séances dont l'empreinte a changé (à mi-chemin, puis presque fini).
    const progressKey = `${Math.floor(records.filter((r) => r.dfx).length / 100)}:${Math.floor(records.filter((r) => r.rdino).length / 100)}`;
    const key = `${validations.length}|${records.length}|${[...excluded].sort().join(',')}|${progressKey}`;
    if (kumoLabKey.current === key) return;
    kumoLabKey.current = key;
    setKumoBusy(true);
    setKumoLab((k) => ({ ...k, running: true, error: null }));
    runKumoLab(
      { records, validations, excluded: [...excluded] },
      (done, total) => setKumoLab((k) => ({ ...k, done, total, version: k.version + 1 })),
      (error) => {
        setKumoBusy(false);
        setKumoLab((k) => ({ ...k, running: false, error, done: error ? k.done : k.total, version: k.version + 1 }));
      },
    );
  }, [recordsLoaded, kumoReady, progress, eyeActive, kumoBusy, validations, records, excluded, session, closed, day, radio.running, pageHidden]);

  // Fichiers de C-RADIO 2 (230 Mo) : après ceux de Kumo, hors analyse.
  useEffect(() => {
    if (!kumoReady || progress || pageHidden || radioReady || radioDownload.current) return;
    void modelsState(CRADIO_SET).then((state) => {
      if (state.ready) return setRadioReady(true);
      if (radioDownload.current || analysing.current) return;
      const controller = new AbortController();
      radioDownload.current = controller;
      void ensureModels(() => {}, controller.signal, CRADIO_SET)
        .then((st) => setRadioReady(st.ready))
        .finally(() => {
          if (radioDownload.current === controller) radioDownload.current = null;
        });
    });
  }, [kumoReady, progress, radioReady, pageHidden]);

  // C-RADIO en coulisse (points 81, 84), une photo à la fois (~2 s ; chaque empreinte est gardée aussitôt), quand plus
  // rien d'autre ne tourne. Ordre : d'abord les photos de la séance ouverte (Kumo de la séance, qui lit l'image avec
  // C-RADIO, les attend), puis Kumo de la séance, puis le rattrapage des photos de vos choix des séances gardées.
  useEffect(() => {
    if (!recordsLoaded || !radioReady || pageHidden || progress || eyeActive || kumoBusy || analysing.current || eyeRun.current) return;
    if (engineTestRunning() || kumoRunning() || cradioRunning()) return;
    const own = session && !closed ? sessionRadioIds(session) : [];
    if (own.length === 0 && session && !closed && day && kumoReady && kumoDone.current !== session.id && !readKumoOutcome(session.id)) return;
    // 2e version de C-RADIO (point 86) : les photos regardées par la 1re (sans résumé « DINOv2 ») sont revues.
    const missing = new Set(own.length ? [] : records.filter((r) => !r.rdino).map((r) => r.key));
    const key = `${session?.id ?? ''}|${own.length}|${missing.size}|${seances.length}`;
    if ((own.length === 0 && missing.size === 0) || radioKey.current === key) return;
    radioKey.current = key;
    void (async () => {
      const jobs: CradioJob[] = [];
      // Séance gardée d'où vient chaque photo du rattrapage : ses lectures y sont aussi rangées (point 86), sinon la
      // séance rouverte les referait.
      const origin = new Map<string, { sid: string; id: string }>();
      // Photos de la séance ouverte, à partir de ses aperçus gardés (les mêmes que pour le rattrapage).
      const ownIds = new Set(own);
      const sessionId = session?.id ?? null;
      if (sessionId && ownIds.size) {
        const saved = await loadSessionById(sessionId);
        for (const r of saved?.results ?? []) if (r.preview && ownIds.has(r.item.id)) jobs.push({ key: photoKey(r.item), image: r.preview, faces: radioFaces(r.item) });
      } else {
        // Aperçus des séances gardées (les plus récentes d'abord), seulement pour les photos de vos choix.
        // Par lots de 150 photos (≈ 12 min avec C-RADIO 2) : Kumo et le Labo passent entre deux lots.
        for (const s of [...seances].sort((a, b) => Number(b.sessionId) - Number(a.sessionId))) {
          if (jobs.length >= RADIO_BATCH) break;
          const saved = await loadSessionById(s.sessionId);
          for (const r of saved?.results ?? []) {
            const k = photoKey(r.item);
            if (r.preview && missing.has(k) && jobs.length < RADIO_BATCH) {
              jobs.push({ key: k, image: r.preview, faces: radioFaces(r.item) });
              origin.set(k, { sid: s.sessionId, id: r.item.id });
              missing.delete(k);
            }
          }
        }
      }
      if (jobs.length === 0) {
        // Rien à regarder (aperçus absents) : Kumo de la séance n'attend plus.
        if (sessionId) for (const id of ownIds) radioTried.current.add(`${sessionId}|${id}`);
        setRadio((st) => ({ ...st, version: st.version + 1 }));
        return;
      }
      if (cradioRunning() || kumoRunning() || analysing.current) {
        radioKey.current = null;
        return;
      }
      const items = new Map((sessionId ? (sessionRef.current?.results ?? []) : []).map((r) => [photoKey(r.item), r.item]));
      const unsaved = new Map<string, Pick<MediaItem, 'rclip' | 'rdino' | 'rface'>>();
      const elsewhere = new Map<string, Map<string, Pick<MediaItem, 'rclip' | 'rdino' | 'rface'>>>();
      const flush = () => {
        if (sessionId && unsaved.size) void saveSessionRadio(sessionId, new Map(unsaved));
        unsaved.clear();
        for (const [sid, m] of elsewhere) if (sid !== sessionId) void saveSessionRadio(sid, new Map(m));
        elsewhere.clear();
      };
      setRadio((st) => ({ ...st, done: 0, total: jobs.length, running: true, error: null, msPerPhoto: null }));
      runCradio(
        jobs,
        (k, output, ms) => {
          const rclip = encodeEmbedding(output.vector);
          const rdino = encodeEmbedding(output.dino);
          const rface = output.faces.flatMap((f) => encodeEmbedding(f) ?? []);
          if (rclip && rdino) {
            const patch = { rclip, rdino, ...(rface.length ? { rface } : {}) };
            const item = items.get(k);
            if (item) {
              Object.assign(item, patch);
              unsaved.set(item.id, patch);
            }
            const from = origin.get(k);
            if (from && from.sid !== sessionId) {
              if (!elsewhere.has(from.sid)) elsewhere.set(from.sid, new Map());
              elsewhere.get(from.sid)!.set(from.id, patch);
            }
            if (unsaved.size + [...elsewhere.values()].reduce((n, m) => n + m.size, 0) >= 5) flush();
            const existing = recordsRef.current.find((r) => r.key === k);
            if (existing) {
              setRecords((list) => list.map((r) => (r.key === k ? { ...r, ...patch } : r)));
              void saveChoice({ ...existing, ...patch });
            }
          }
          setRadio((st) => ({ ...st, done: st.done + 1, msPerPhoto: ms }));
        },
        (error) => {
          flush();
          // Fin du passage (pas une interruption) : une photo qu'il n'a pas su lire n'est pas reprise en boucle.
          if (sessionId) for (const id of ownIds) radioTried.current.add(`${sessionId}|${id}`);
          setRadio((st) => ({ ...st, running: false, error, version: st.version + 1 }));
        },
      );
    })();
  }, [recordsLoaded, radioReady, progress, eyeActive, kumoBusy, records, seances, session, closed, day, kumoReady, radio.version, pageHidden]);

  // Séance reprise ou rouverte (iOS a fermé l'app, mise à jour installée) : le nouvel œil s'était arrêté en route et
  // ne repartait jamais ; il reprend sur les aperçus gardés, pour les photos qui n'ont pas encore ses mesures (25/11).
  const eyeResumed = useRef<string | null>(null);
  useEffect(() => {
    if (!session || session.originals.size > 0 || !models?.ready || eyeRun.current || analysing.current || eyeResumed.current === session.id) return;
    eyeResumed.current = session.id;
    const missing = new Map<string, Blob>();
    for (const r of session.results)
      if (r.preview && r.item.kind === 'photo' && !r.item.isRaw && r.item.camera !== false && !r.diagnostic.error && needsEye(r.item))
        missing.set(r.item.id, r.preview);
    if (missing.size === 0) return;
    const token = eyeToken.current;
    // Puis les séances gardées qui attendent encore le nouvel œil (27/11).
    runEye(session.id, session.results, missing, sessionMeta(session), null, () => {
      if (eyeToken.current === token) void catchUpEye(session.id);
    });
  }, [session, models]);

  // Rattrapage (25/11) : séances gardées dont des photos n'ont jamais eu les mesures du nouvel œil (arrêté en route
  // avant le réglage 16 quinquies). Une séance à la fois, quand aucune séance n'est en cours d'utilisation, à partir de
  // ses aperçus, puis la suivante (27/11 : enchaînées jusqu'à la dernière). Les choix sont complétés à la fin.
  const eyeCaughtUp = useRef(false);
  /** Séances déjà passées par le rattrapage depuis l'ouverture de l'app : jamais deux fois (une photo que l'œil ne
   *  sait pas lire ne relance pas la même séance en boucle). */
  const eyeTried = useRef(new Set<string>());
  /** Lance le nouvel œil sur la première séance gardée (autre que `skip`) dont des photos n'ont pas ses mesures.
   *  Rend le nombre de photos lancées (0 : rien à faire). */
  const catchUpEye = async (skip?: string): Promise<number> => {
    const needs = (it: MediaItem) => it.kind === 'photo' && !it.isRaw && it.camera !== false && needsEye(it);
    for (const s of await listSessions()) {
      if (s.sessionId === skip || eyeTried.current.has(s.sessionId)) continue;
      if (!(await loadSessionItems(s.sessionId)).some(needs)) continue;
      const saved = await loadSessionById(s.sessionId);
      if (!saved || eyeRun.current || analysing.current) return 0;
      const results = saved.results.map((r) => ({ ...r, frame: null })) as AnalyzeResult[];
      const missing = new Map<string, Blob>();
      for (const r of results) if (r.preview && !r.diagnostic.error && needs(r.item)) missing.set(r.item.id, r.preview);
      if (missing.size === 0) continue;
      eyeTried.current.add(s.sessionId);
      // Puis la suivante, tant qu'aucune analyse ne commence (`runEye` refuse alors de démarrer).
      const token = eyeToken.current;
      runEye(s.sessionId, results, missing, saved.meta, null, () => {
        if (eyeToken.current === token) void catchUpEye(skip);
      });
      return missing.size;
    }
    return 0;
  };
  useEffect(() => {
    if (!models?.ready || (session && !closed) || eyeRun.current || analysing.current || eyeCaughtUp.current) return;
    eyeCaughtUp.current = true;
    void catchUpEye(session?.id);
  }, [models, session, closed]);

  /**
   * « Lancer le nouvel œil » (utilisateur, 26/11) : d'abord la séance ouverte, à partir de ses aperçus, puis les séances
   * gardées. Rend le nombre de photos lancées (0 : toutes ont déjà ses mesures, ou il tourne déjà).
   */
  const launchEye = async (): Promise<number> => {
    if (eyeRun.current || analysing.current || !models?.ready) return 0;
    // Demandé par l'utilisateur : les séances déjà essayées depuis l'ouverture peuvent être retentées.
    eyeTried.current.clear();
    const token = eyeToken.current;
    const next = () => {
      if (eyeToken.current === token) void catchUpEye(session && !closed ? session.id : undefined);
    };
    if (session && !closed) {
      const missing = new Map<string, Blob>();
      for (const r of session.results)
        if (r.preview && r.item.kind === 'photo' && !r.item.isRaw && r.item.camera !== false && !r.diagnostic.error && needsEye(r.item))
          missing.set(r.item.id, r.preview);
      if (missing.size > 0) {
        runEye(session.id, session.results, missing, sessionMeta(session), null, next);
        return missing.size;
      }
    }
    return catchUpEye(session && !closed ? session.id : undefined);
  };

  /** Complète les choix sans mesures du nouvel œil avec celles des photos données (voir `eyePatches`). */
  const applyEyePatches = (items: MediaItem[]) => {
    const patches = new Map(eyePatches(recordsRef.current, items).map((r) => [r.key, r]));
    if (patches.size === 0) return;
    const merged: ChoiceRecord[] = [];
    for (const r of recordsRef.current) {
      const p = patches.get(r.key);
      if (p) merged.push(withEye(r, p));
    }
    void saveChoices(merged);
    const byKey = new Map(merged.map((r) => [r.key, r]));
    setRecords((list) => list.map((r) => (byKey.has(r.key) ? withEye(r, byKey.get(r.key)!) : r)));
  };

  // Au lancement, une fois les choix lus : les séances gardées complètent les choix faits avant la fin du nouvel œil
  // (rattrape les séances déjà triées, 25/11).
  const backfilled = useRef(false);
  useEffect(() => {
    if (!recordsLoaded || backfilled.current) return;
    backfilled.current = true;
    void (async () => {
      const items: MediaItem[] = [];
      for (const s of await listSessions()) items.push(...(await loadSessionItems(s.sessionId)));
      applyEyePatches(items);
    })();
  }, [recordsLoaded]);

  const start = async (files: File[]) => {
    startedRef.current = true;
    eyeToken.current++;
    pendingEye.current = null;
    eyeRun.current?.cancel();
    eyeRun.current = null;
    // La séance précédente n'est plus « ouverte » : si iOS ferme l'app pendant l'analyse, elle n'est pas reprise.
    void forgetCurrentSession();
    setJoined(new Set());
    releaseUrls(session);
    setSession(null);
    setClosed(false);
    setSettingsOpen(false);
    setInterrupted(null);
    cancelRef.current = false;
    setProgress({ done: 0, total: files.length, name: '' });
    // Une analyse passe avant l'essai des nouveaux moteurs (un seul gros calcul à la fois).
    stopEngineTest();
    pauseKumo();
    analysing.current = true;
    // Mémoire iOS : le téléchargement des modèles du nouvel œil s'arrête pendant l'analyse, il reprend juste après.
    if (modelsDownload.current) {
      modelsDownload.current.abort();
      modelsDownload.current = null;
      resumeModels.current = true;
    }

    const heapBeforeMB = readJsHeapMB();
    // Écran tenu allumé pendant toute l'analyse ; redemandé à chaque photo au cas où iOS l'aurait retiré.
    const wake = keepScreenAwake();
    await wake.ensure();
    const analyzer = createAnalyzer();
    let detector: FaceDetector | null = null;
    let faceError: string | null = null;
    try {
      detector = await createFaceDetector();
    } catch (e) {
      faceError = e instanceof Error ? e.message : String(e);
    }
    let objectDetector: ObjectDetector | null = null;
    try {
      objectDetector = await createObjectDetector();
    } catch (e) {
      faceError ??= `objets : ${e instanceof Error ? e.message : String(e)}`;
    }
    // Trois modèles complémentaires ; si l'un ne démarre pas, l'analyse continue sans lui.
    const start3 = async <T,>(name: string, create: () => Promise<T>): Promise<T | null> => {
      try {
        return await create();
      } catch (e) {
        faceError ??= `${name} : ${e instanceof Error ? e.message : String(e)}`;
        return null;
      }
    };
    const segmenter: Segmenter | null = await start3('silhouette', createSegmenter);
    const embedder: Embedder | null = await start3('empreinte', createEmbedder);
    const classifier: Classifier | null = await start3('scène', createClassifier);
    const gestures: GestureFinder | null = await start3('gestes', createGestureFinder);
    const results: AnalyzeResult[] = [];
    const originals = new Map<string, File>();
    const thumbnails = new Map<string, string>();
    const previews = new Map<string, string>();
    const startedAt = performance.now();
    const launchedAt = Date.now();

    // Analyse interrompue (iOS a fermé l'app) : les photos déjà analysées sont reprises telles quelles.
    const partial = await loadPartialResults(APP_VERSION);
    // Enregistrements en cours : attendus avant l'effacement final, sinon un retardataire resterait sur l'iPhone.
    const partialSaves: Promise<void>[] = [];
    let reused = 0;
    // Empreinte de la photo analysée juste avant (point 87).
    let lastEmbedding: number[] | null = null;
    let lastSignature: number[] | null = null;
    // Tous les modèles ont démarré : sinon les photos analysées sans eux ne sont pas gardées pour une reprise.
    const allModels = Boolean(detector && objectDetector && segmenter && embedder && classifier && gestures);

    for (let i = 0; i < files.length && !cancelRef.current; i++) {
      const file = files[i]!;
      setProgress({ done: i, total: files.length, name: file.name });
      markProgress(i + 1, files.length);
      void wake.ensure();
      const signature = fileSignature(file);
      const previous = partial.get(signature);
      if (previous) {
        const id = `m${i + 1}`;
        const result: AnalyzeResult = { ...previous, item: { ...previous.item, id }, diagnostic: { ...previous.diagnostic, id }, frame: null };
        reused++;
        results.push(result);
        originals.set(id, file);
        if (result.thumbnail) thumbnails.set(id, URL.createObjectURL(result.thumbnail));
        if (result.preview) previews.set(id, URL.createObjectURL(result.preview));
        continue;
      }
      const result = await analyzer.analyze(`m${i + 1}`, file);
      const frame = result.frame;
      result.frame = null;
      // Un modèle a échoué sur cette photo (souvent faute de mémoire) : mesures incomplètes, à refaire en cas de reprise.
      let incomplete = false;
      // Capture d'écran ou image enregistrée : mise de côté, sans passer par les modèles.
      if (frame && result.item.camera === false) frame.bitmap.close();
      else if (frame) {
        // Objets d'abord : les personnes détectées guident une seconde recherche des visages manqués.
        if (objectDetector) {
          try {
            const t = performance.now();
            result.item.objects = objectDetector.detect(frame.bitmap);
            result.diagnostic.objectMs = performance.now() - t;
          } catch (e) {
            incomplete = true;
            faceError ??= `objets : ${e instanceof Error ? e.message : String(e)}`;
          }
        }
        if (detector) {
          try {
            const t = performance.now();
            const { observations, retried } = await findFaces(detector, frame.bitmap, result.item.objects);
            result.item.faces = observations.map((o) =>
              measureFace(o, frame.gray, frame.width, frame.height, result.item.focal35, frame.rgba),
            );
            result.diagnostic.faceMs = performance.now() - t;
            result.diagnostic.faceCount = observations.length;
            result.diagnostic.faceRetry = retried;
          } catch (e) {
            incomplete = true;
            faceError ??= e instanceof Error ? e.message : String(e);
          }
        }
        {
          const t = performance.now();
          try {
            if (segmenter) {
              // Image réduite : le masque est à la taille de l'image donnée, inutile qu'il soit grand.
              const side = config.segmentation.inputMaxSide;
              const scale = Math.min(1, side / Math.max(frame.width, frame.height));
              const small = await createImageBitmap(frame.bitmap, {
                resizeWidth: Math.max(1, Math.round(frame.width * scale)),
                resizeHeight: Math.max(1, Math.round(frame.height * scale)),
              });
              try {
                const seg = segmenter.segment(small);
                if (seg) result.item.segmentation = measureSegmentation(seg.mask, seg.width, seg.height, (result.item.faces ?? []).map((f) => f.box));
              } finally {
                small.close();
              }
            }
            if (embedder) {
              const vector = embedder.embed(frame.bitmap);
              // Résultat identique à celui de la photo précédente (point 87) : le modèle a rendu une ancienne réponse.
              // Empreinte écartée, photo refaite si l'analyse est reprise.
              if (vector && lastEmbedding && vector.length === lastEmbedding.length && vector.every((x, k) => x === lastEmbedding![k]) && signatureDistance(lastSignature, result.item.signature) >= config.poses.staleSignature) {
                result.item.embedding = null;
                incomplete = true;
                faceError ??= 'empreinte : résultat recopié de la photo précédente, écarté';
              } else result.item.embedding = vector;
              lastEmbedding = vector;
              lastSignature = result.item.signature;
            }
            if (classifier) result.item.labels = classifier.classify(frame.bitmap);
            // Gestes : seulement s'il y a des personnes à juger.
            if (gestures && (result.item.faces?.length ?? 0) > 0) result.item.hands = gestures.find(frame.bitmap);
          } catch (e) {
            incomplete = true;
            faceError ??= `modèles : ${e instanceof Error ? e.message : String(e)}`;
          }
          if (segmenter || embedder || classifier || gestures) result.diagnostic.modelsMs = performance.now() - t;
        }
        frame.bitmap.close();
      }
      results.push(result);
      // Gardée tout de suite : si iOS ferme l'app plus loin, elle ne sera pas refaite. Une photo en échec ou mesurée sans
      // tous les modèles (souvent faute de mémoire, juste avant la fermeture) n'est pas gardée : elle sera retentée.
      if (!result.diagnostic.error && !incomplete && allModels) partialSaves.push(savePartialResult(signature, result, APP_VERSION));
      // Le fichier d'origine reste sur l'iPhone ; on garde seulement sa référence, pour le zoom en pleine définition.
      originals.set(result.item.id, file);
      if (result.thumbnail) thumbnails.set(result.item.id, URL.createObjectURL(result.thumbnail));
      if (result.preview) previews.set(result.item.id, URL.createObjectURL(result.preview));
    }

    analyzer.dispose();
    // Moteurs de l'analyse suivis sans être retenus : le nouvel œil attend que Safari ait rendu leur mémoire.
    const engines = [detector, objectDetector, segmenter, embedder, classifier, gestures].flatMap((e) => (e ? [new WeakRef<object>(e)] : []));
    detector?.close();
    objectDetector?.close();
    segmenter?.close();
    embedder?.close();
    classifier?.close();
    gestures?.close();
    // À lire avant de relâcher : après, l'écran n'est évidemment plus tenu allumé.
    const wakeActive = wake.active;
    const wakeInfo = wake.describe();
    wake.release();
    clearProgress();
    // Analyse finie (ou arrêtée par l'utilisateur) : plus rien à reprendre.
    void Promise.all(partialSaves).then(clearPartialResults);
    // Modèles de l'analyse fermés : le téléchargement des modèles du nouvel œil peut reprendre.
    analysing.current = false;
    if (resumeModels.current) {
      resumeModels.current = false;
      void downloadModels();
    }
    const device = await readDeviceReport();
    // Ordre de la journée : le numéro d'une photo est le même dans les deux onglets.
    const order = new Map(sortChronologically(results.map((r) => r.item)).map((item, i) => [item.id, i]));
    results.sort((a, b) => order.get(a.item.id)! - order.get(b.item.id)!);
    const dated = results.map((r) => r.item.capturedAt).filter((t): t is number => t !== null);
    if (dated.length > 0 && !cancelRef.current) {
      const run: LastRun = {
        firstAt: Math.min(...dated),
        lastAt: Math.max(...dated),
        photos: results.length,
        doneAt: Date.now(),
        signature: runSignature(results.map((r) => photoKey(r.item))),
      };
      saveLastRun(run);
      // La même sélection analysée une seconde fois (reprise, nouvelle version) n'est pas une nouvelle séance.
      setRuns((r) => ({ previous: r.latest?.signature === run.signature ? r.previous : r.latest, latest: run }));
    }
    const meta = {
      totalMs: performance.now() - startedAt,
      cancelled: cancelRef.current,
      wakeLock: wakeActive,
      wakeLockInfo: wakeInfo,
      heapBeforeMB,
      heapAfterMB: readJsHeapMB(),
      device,
      faceError,
      resumed: reused,
      // Photos déjà triées avant cette séance (25/11) : signalées, pour pouvoir sortir la séance des statistiques.
      retriaged: (() => {
        const known = new Set(recordsRef.current.map((r) => r.key));
        return results.filter((r) => known.has(photoKey(r.item))).length;
      })(),
      eyeInfo: null as string | null,
    };
    setSession({ id: String(launchedAt), results, thumbnails, previews, originals, ...meta });
    // Gardée sur l'iPhone : reprise si iOS ferme l'app pendant qu'on est dans une autre app.
    void saveSession(String(launchedAt), results, meta).then(refreshSeances);
    // « Nouvel œil » après l'analyse, dans son propre fil, pendant que l'utilisateur trie (réglage 13 bis) : les modèles
    // de l'analyse sont déjà fermés, la mémoire ne s'additionne plus.
    // Nouvel œil sur les aperçus (1080 px, déjà tournés) plutôt que sur les photos d'origine (12 Mpx) : 25/11, 5,2 s par
    // photo sur les originaux contre 1,9 s sur les aperçus ; mêmes images qu'à la reprise d'une séance.
    const eyeImages = new Map(results.flatMap((r) => (r.preview ? [[r.item.id, r.preview] as const] : [])));
    if (!cancelRef.current) startEye(String(launchedAt), results, eyeImages, meta, engines);
    setProgress(null);
    setTab('paquets');
    setJustAnalyzed(true);
  };

  // Restauration d'une sauvegarde : fusion, rien n'est effacé ; le choix le plus récent l'emporte.
  const restore = async (incoming: ChoiceRecord[], incomingValidations: PoseValidation[] = []) => {
    if (incomingValidations.length) {
      const all = mergeValidations(validations, incomingValidations);
      for (const v of all) await saveValidation(v);
      setValidations(all);
    }
    const { merged, added, updated } = mergeChoices(records, incoming);
    const before = new Map(records.map((r) => [r.key, r]));
    for (const r of merged) if (before.get(r.key) !== r) await saveChoice(r);
    setRecords(merged);
    return { added, updated };
  };

  /**
   * Pose validée dans le tri éclair : un choix enregistré pour chacune de ses photos (exemple complet, non biaisé),
   * et une ligne au journal. Validée trop vite sans rien changer : comptée comme vue, sans servir à l'apprentissage.
   */
  const validatePose = ({ task, kept, ms, tie, why, note, weak }: EclairResult) => {
    if (!session) return;
    // Écran « Photos seules » (point 74) : chaque photo est validée comme sa propre pose.
    if (task.parts) {
      for (const part of task.parts)
        validatePose({ task: part, kept: new Set(part.items.filter((it) => kept.has(it.id)).map((it) => it.id)), ms: ms / task.parts.length, tie: false, why: [], note: '', weak: false });
      return;
    }
    const id = `${session.id}|${task.key}`;
    // Pose déjà validée (« Tout revoir », retour en arrière) : la proposition d'origine est gardée. Celle d'aujourd'hui a
    // appris de votre première validation de ces mêmes photos, elle gonflerait la justesse.
    const found = validations.find((v) => v.id === id);
    // Pose complétée depuis (photo reliée à la main) : l'ancienne validation ne parle plus des mêmes photos.
    const previous = found && found.keys.length === task.items.length ? found : undefined;
    const validation: PoseValidation = {
      id,
      at: Date.now(),
      sessionId: session.id,
      packKey: task.pack.key,
      margin: previous?.margin ?? task.margin,
      keys: task.items.map(photoKey),
      proposed: previous?.proposed ?? task.items.filter((it) => task.appProposed.has(it.id)).map(photoKey),
      kept: task.items.filter((it) => kept.has(it.id)).map(photoKey),
      // Revalidée d'un geste rapide (retour en arrière, « Tout revoir ») : le temps déjà passé sur la pose compte, sinon
      // une validation faite en regardant serait écartée comme « trop rapide ».
      ms: Math.max(ms, previous?.ms ?? 0),
      ...(tie ? { tie: true } : {}),
      ...(why.length ? { why } : {}),
      ...(note ? { note } : {}),
      ...(weak ? { weak: true } : {}),
    };
    void saveValidation(validation);
    setValidations((list) => [...list.filter((v) => v.id !== validation.id), validation]);
    // Photo passée à supprimer dans un paquet déjà marqué « Fait » (pose revue après coup) : le paquet est rouvert,
    // sinon elle ne partirait jamais au raccourci.
    if (task.items.some((it) => task.proposed.has(it.id) && !kept.has(it.id))) reopenDonePacks([task.pack.key]);
    const changed = task.items.some((it) => kept.has(it.id) !== task.proposed.has(it.id));
    if (!changed && tooFast(validation)) return;
    const fresh = task.items.map((it) =>
      withKumo(keepRadio(makeRecord(it, task.pack, kept.has(it.id) ? 'garder' : 'supprimer', false, 'pose'), recordsRef.current.find((r) => r.key === photoKey(it)))),
    );
    const freshKeys = new Set(fresh.map((r) => r.key));
    // Commentaires déjà écrits sur ces photos : gardés.
    const comments = new Map(records.filter((r) => freshKeys.has(r.key) && r.comment).map((r) => [r.key, r.comment!]));
    const withComments = fresh.map((r) => (comments.has(r.key) ? { ...r, comment: comments.get(r.key) } : r));
    setRecords((list) => [...list.filter((r) => !freshKeys.has(r.key)), ...withComments]);
    for (const r of withComments) void saveChoice(r);
  };

  // Avis de Kumo gardé avec chaque choix (point 86) : la sauvegarde permet alors de compter ses erreurs photo par photo.
  const withKumo = (r: ChoiceRecord): ChoiceRecord => {
    const v = kumoProbs?.get(r.key);
    return v === undefined ? r : { ...r, kumo: v };
  };
  const choose = (item: MediaItem, pack: PackAnalysis, choice: Choice | null) => {
    const key = photoKey(item);
    if (choice === null) {
      setRecords((list) => list.filter((r) => r.key !== key));
      void removeChoice(key);
    } else {
      const record = withKumo(keepRadio(makeRecord(item, pack, choice), recordsRef.current.find((r) => r.key === key)));
      setRecords((list) => [...list.filter((r) => r.key !== key), record]);
      void saveChoice(record);
    }
  };
  // Paquets traités (envoyés au raccourci ou marqués « Fait ») : chaque photo laissée telle quelle compte comme un accord
  // avec l'app (utilisateur, 19/11 : « quand je clique pas c'est que je suis d'accord »).
  const confirmPacks = (packs: PackAnalysis[]) => {
    const known = new Set(records.map((r) => r.key));
    const fresh: ChoiceRecord[] = [];
    for (const pack of packs)
      for (const item of pack.pack.items) {
        if (known.has(photoKey(item))) continue;
        const state = finalKeep(item, pack, choices);
        fresh.push(withKumo(makeRecord(item, pack, state.keep ? 'garder' : 'supprimer', true)));
      }
    if (fresh.length === 0) return;
    setRecords((list) => [...list.filter((r) => !fresh.some((f) => f.key === r.key)), ...fresh]);
    for (const record of fresh) void saveChoice(record);
  };
  // Paquet rouvert (« Fait » retiré, envoi recommencé) : ses accords silencieux sont oubliés, les vrais choix restent.
  const unconfirmPacks = (packs: PackAnalysis[]) => {
    const keys = new Set(packs.flatMap((pack) => pack.pack.items.map(photoKey)));
    const gone = records.filter((r) => r.implicit && keys.has(r.key));
    if (gone.length === 0) return;
    setRecords((list) => list.filter((r) => !(r.implicit && keys.has(r.key))));
    for (const record of gone) void removeChoice(record.key);
  };
  const comment = (item: MediaItem, text: string) => {
    const key = photoKey(item);
    const record = records.find((r) => r.key === key);
    if (!record || (record.comment ?? '') === text) return;
    const updated = { ...record, comment: text || undefined };
    setRecords((list) => list.map((r) => (r.key === key ? updated : r)));
    void saveChoice(updated);
  };
  const toRemove = day.packs.reduce((n, pack) => n + pack.pack.items.filter((it) => !finalKeep(it, pack, choices).keep).length, 0);

  if (progress) {
    return (
      <Analyse
        done={progress.done}
        total={progress.total}
        currentName={progress.name}
        onCancel={() => {
          cancelRef.current = true;
        }}
      />
    );
  }

  const settings = (onClose?: () => void) => (
    <Reglages
      session={session}
      day={session ? day : null}
      records={records}
      learned={learned}
      reports={reports}
      onRestore={restore}
      onForget={() => {
        setValidations([]);
        void clearValidations();
        setRecords([]);
        void clearChoices();
        forgetLastBackupCount();
      }}
      validations={validations}
      excluded={excluded}
      onToggleCounted={toggleCounted}
      shadow={shadow}
      models={models}
      onRetryModels={retryModels}
      heavyBusy={progress !== null || eyeActive || kumoBusy}
      seances={seances}
      currentId={closed ? null : (session?.id ?? null)}
      onReopen={(id) => void reopen(id)}
      onDeleteSession={(id) => void removeSaved(id)}
      onCloseSession={(id) => void closeSaved(id)}
      unseen={unseen}
      onFindUnseen={findUnseen}
      onReviewUnseen={(id) => void reviewUnseen(id)}
      onClose={onClose}
      onLabo={validations.length > 0 ? () => setLaboOpen(true) : undefined}
    />
  );

  if (laboOpen)
    return (
      <Labo
        validations={validations}
        records={records}
        excluded={excluded}
        learned={learned}
        seances={seances}
        tasteEffect={tasteEffect}
        links={links}
        eyeProgress={eyeProgress}
        onLaunchEye={launchEye}
        kumoLab={kumoLab}
        radio={radio}
        onClose={() => {
          setLaboOpen(false);
          window.scrollTo({ top: 0 });
        }}
      />
    );

  if (!session) {
    if (settingsOpen) return settings(() => setSettingsOpen(false));
    return (
      <Accueil
        onFiles={start}
        interrupted={interrupted}
        lastRun={runs.latest}
        records={records}
        recordsLoaded={recordsLoaded}
        onRestore={restore}
        onSettings={(section) => {
          setSettingsOpen(true);
          if (section) requestAnimationFrame(() => document.getElementById('reglages-seances')?.scrollIntoView({ block: 'start' }));
        }}
        onLabo={validations.length > 0 ? () => setLaboOpen(true) : undefined}
        seances={seances.length}
        models={models}
        onRetryModels={retryModels}
        eyeProgress={eyeProgress}
      />
    );
  }

  // Toucher l'onglet affiché remonte en haut ; un autre onglet revient là où on l'avait laissé.
  const goTab = (next: Tab) => {
    if (next === tab) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    scrollOf.current.set(`${session.id}|${tab}`, window.scrollY);
    setVisited((set) => (set.has(next) ? set : new Set(set).add(next)));
    setTab(next);
  };

  const ended = (
    <SeanceTerminee
      session={session}
      onReopen={() => void reopen(session.id)}
      onNewDay={(files) => void start(files)}
      onSeances={() => goTab('reglages')}
      records={records}
    />
  );

  return (
    <>
      <BandeauMiseAJour />
      {closed && tab !== 'reglages' ? (
        ended
      ) : (
        <>
          <Onglet active={tab === 'paquets'}>
            <Paquets
              key={session.id}
              session={session}
              day={day}
              gap={gap}
              onJoin={(key, join) =>
                setJoined((set) => {
                  const next = new Set(set);
                  if (join) next.add(key);
                  else next.delete(key);
                  return next;
                })
              }
              choices={pageChoices}
              previousRun={runs.previous}
              onNewDay={(files) => void start(files)}
              onChoose={choose}
              onComment={comment}
              onGoDelete={() => goTab('supprimer')}
              eclair={{ pending: pending.length, total: queue.length }}
              onEclair={openEclair}
              recovering={recovering}
              onRecoverImages={(files) => void recoverImages(files)}
              eyeProgress={eyeProgress}
            />
          </Onglet>
          {(visited.has('supprimer') || tab === 'supprimer') && (
            <Onglet active={tab === 'supprimer'}>
              <ASupprimer key={session.id} session={session} day={day} choices={choices} onChoose={choose} onComment={comment} onConfirm={confirmPacks} onUnconfirm={unconfirmPacks} onFinished={finish} unverified={pending.length} onVerify={() => openEclair('suite')} />
            </Onglet>
          )}
        </>
      )}
      {tab === 'reglages' && settings()}
      <nav className="onglets">
        <button className={tab === 'paquets' ? 'actif' : ''} onClick={() => goTab('paquets')}>
          <IconTrier />
          <span>Trier</span>
        </button>
        {/* Séance terminée : « Trier » et « Supprimer » montraient le même écran (28/11) ; l'onglet Supprimer disparaît. */}
        {!closed && (
          <button className={tab === 'supprimer' ? 'actif' : ''} onClick={() => goTab('supprimer')}>
            <span className="onglet-icone">
              <IconCorbeille />
              {toRemove > 0 && <span className="pastille">{toRemove}</span>}
            </span>
            <span>Supprimer</span>
          </button>
        )}
        <button className={tab === 'reglages' ? 'actif' : ''} onClick={() => goTab('reglages')}>
          <IconReglages />
          <span>Réglages</span>
        </button>
      </nav>
      {eclair && !closed && (
        <TriEclair
          key={eclair.n}
          tasks={eclair.tasks}
          start={eclair.start}
          isPending={eclair.mode === 'suite' ? isPendingTask : undefined}
          previews={session.previews}
          thumbnails={session.thumbnails}
          numberOf={(id) => day.dayIndex.get(id) ?? null}
          onValidate={validatePose}
          linkTargets={linkTargets}
          onLink={linkPhoto}
          onClose={() => setEclair(null)}
          onFinish={() => {
            setEclair(null);
            goTab('supprimer');
          }}
          kumo={kumoProbs}
          kumoPending={kumoReady && !kumoProbs && !(kumoOutcome?.sessionId === session.id && (kumoOutcome.error || kumoOutcome.skipped))}
        />
      )}
    </>
  );
}
