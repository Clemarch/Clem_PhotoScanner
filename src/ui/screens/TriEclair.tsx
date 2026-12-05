import { useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode, type TouchEvent } from 'react';
import { config, kumoKeeps, photoKey, type MediaItem, type PoseTask, WHY_LABELS, WHY_REASONS } from '../../engine';
import { isLandscape, plural } from '../format';
import { decisionText } from '../reasons';
import { IconCoche, IconCroix, IconEtoile, IconFermer, IconFleche } from '../icons';

export interface EclairResult {
  task: PoseTask;
  kept: Set<string>;
  ms: number;
  /** « Les deux se valent » (point 65). */
  tie: boolean;
  /** « Pourquoi ? » : raisons de la correction (point 65). */
  why: string[];
  /** « Autre… » : raison écrite (point 66). */
  note: string;
  /** « Aucune n'est vraiment bonne » (point 66). */
  weak: boolean;
}


interface Props {
  tasks: PoseTask[];
  previews: Map<string, string>;
  thumbnails: Map<string, string>;
  numberOf: (id: string) => number | null;
  onValidate: (result: EclairResult) => void;
  /** Poses où relier une photo seule, les plus proches dans le temps d'abord (point 76). */
  linkTargets: (id: string) => LinkTarget[];
  /** « Relier à une pose » : la photo va avec la pose de `target`. */
  onLink: (item: MediaItem, target: MediaItem) => void;
  onClose: () => void;
  /** Aller à l'onglet Supprimer. */
  onFinish: () => void;
  /**
   * Avis de Kumo, le juge qui lit l'image avec C-RADIO (point 84) : chance d'être gardée de chaque photo (clé de photo).
   * Null tant qu'il n'a pas fini ; `kumoPending` : il est en route (l'en-tête le dit).
   */
  kumo?: ReadonlyMap<string, number> | null;
  kumoPending?: boolean;
  /**
   * Pose montrée en premier (point 87) : la file contient toutes les poses de la séance, celles déjà validées comprises,
   * pour pouvoir revenir en arrière ; on démarre sur la première qui reste à trancher.
   */
  start?: number;
  /** Pose encore à trancher : « Valider » et « Passer » sautent celles déjà validées. Toutes, si absent. */
  isPending?: (task: PoseTask) => boolean;
}

/** Explication « Qui décide ? » déjà lue (point 85) : elle ne s'ouvre d'elle-même qu'une fois. */
const HELP_KEY = 'photo-triage.eclair-aide.v1';
function helpSeen(): boolean {
  try {
    return localStorage.getItem(HELP_KEY) === '1';
  } catch {
    return false;
  }
}
function markHelpSeen(): void {
  try {
    localStorage.setItem(HELP_KEY, '1');
  } catch {
    /* navigation privée : l'explication reviendra, sans gêne */
  }
}

/** Avis d'un juge sur une photo, montré sur la photo en grand (point 85). */
export interface JudgeView {
  keep: boolean;
  /** L'app : la raison de sa décision. Kumo : ses chances d'être gardée. */
  detail: string;
}

/** Ce que Kumo garderait dans la pose (identifiants de photos), ou null s'il n'a pas d'avis sur toute la pose. */
function kumoChoice(task: PoseTask, kumo: ReadonlyMap<string, number> | null | undefined): Set<string> | null {
  if (!kumo || task.parts || task.items.length < 2) return null;
  const keep = kumoKeeps(task.items.map(photoKey), kumo);
  return keep ? new Set(task.items.filter((it) => keep.has(photoKey(it))).map((it) => it.id)) : null;
}

/**
 * Tri éclair (jalon 6) : une pose par écran, photos en grand, la proposition de l'app déjà cochée. Un toucher bascule
 * garder ↔ supprimer, « Valider » passe à la suivante. Chaque pose validée apprend à l'app vos vrais choix.
 */
export interface LinkTarget {
  key: string;
  items: MediaItem[];
  /** Photo montrée pour la pose (la meilleure). */
  best: MediaItem;
  /** Écart de temps avec la photo à relier, en secondes (négatif : pose prise avant). */
  seconds: number | null;
}

export function TriEclair({ tasks, previews, thumbnails, numberOf, onValidate, linkTargets, onLink, onClose, onFinish, kumo, kumoPending, start = 0, isPending }: Props) {
  const [index, setIndex] = useState(() => Math.min(Math.max(0, start), tasks.length));
  const [kept, setKept] = useState<Set<string>>(() => new Set(tasks[Math.min(Math.max(0, start), tasks.length)]?.proposed ?? []));
  const [zoom, setZoom] = useState<string | null>(null);
  const [tie, setTie] = useState(false);
  const [why, setWhy] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const [writing, setWriting] = useState(false);
  const [weak, setWeak] = useState(false);
  const [results, setResults] = useState<Map<string, EclairResult>>(new Map());
  // Photo seule à relier à une pose : choix de la pose ouvert.
  const [linking, setLinking] = useState<MediaItem | null>(null);
  // « Qui décide ? » (point 85) : ouvert d'office la première fois, puis par le « ? » de l'en-tête.
  const [help, setHelp] = useState(() => !helpSeen());
  const shownAt = useRef(Date.now());
  const startedAt = useRef(Date.now());
  const task = tasks[index];

  // Nouvelle pose : sélection reprise (si déjà validée) ou proposition de l'app.
  useEffect(() => {
    if (!task) return;
    // Pose complétée depuis sa validation (photo reliée) : on repart de la proposition.
    const done = results.get(task.key);
    const same = done && done.task.items.length === task.items.length ? done : undefined;
    setKept(new Set(same?.kept ?? task.proposed));
    setTie(same?.tie ?? false);
    setWhy(same?.why ?? []);
    setNote(same?.note ?? '');
    setWriting(Boolean(same?.note));
    setWeak(same?.weak ?? false);
    setZoom(null);
    setLinking(null);
    shownAt.current = Date.now();
    // La pose affichée peut changer sans changer de place (photo reliée : la pose complétée prend sa place).
  }, [index, task?.key, task?.items.length]);

  const url = (id: string) => previews.get(id) ?? thumbnails.get(id);
  const toggle = (id: string) =>
    setKept((set) => {
      const next = new Set(set);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const validate = () => {
    if (!task) return;
    // Raisons gardées seulement si la proposition a été corrigée (sinon elles n'expliquent rien).
    const corrected = task.items.some((it) => kept.has(it.id) !== task.proposed.has(it.id));
    const result = { task, kept: new Set(kept), ms: Date.now() - shownAt.current, tie, why: corrected && !tie ? why : [], note: corrected && !tie ? note.trim() : '', weak };
    const done = new Map(results).set(task.key, result);
    setResults(done);
    onValidate(result);
    setIndex(nextIndex(index, done));
  };

  // Pose suivante encore à trancher (point 87) : celles déjà validées, ici ou avant, sont sautées (« ‹ » y revient).
  function nextIndex(from: number, done: ReadonlyMap<string, EclairResult> = results): number {
    for (let j = from + 1; j < tasks.length; j++) if (!done.has(tasks[j]!.key) && (!isPending || isPending(tasks[j]!))) return j;
    return tasks.length;
  }

  const summary = useMemo(() => {
    const list = [...results.values()];
    // Justesse de l'app elle-même (sa proposition, pas un choix que vous aviez déjà fait).
    // Mêmes règles que la justesse des Réglages : photos seules et poses validées trop vite écartées.
    const same = (r: EclairResult) => r.kept.size === r.task.appProposed.size && [...r.kept].every((id) => r.task.appProposed.has(id));
    // Acceptée trop vite sans rien changer : écartée ; une correction, même rapide, compte.
    const counted = list.filter((r) => r.task.items.length > 1 && !r.task.parts && !r.tie && (r.ms >= config.triage.minValidMs || !same(r)));
    const right = counted.filter(same).length;
    const removed = list.reduce((n, r) => n + r.task.items.filter((it) => !r.kept.has(it.id)).length, 0);
    // Photo par photo, sur les poses où Kumo avait un avis : l'app (sa proposition) et Kumo face à vos choix.
    const duel = { photos: 0, app: 0, kumo: 0 };
    for (const r of counted) {
      const k = kumoChoice(r.task, kumo);
      if (!k) continue;
      for (const it of r.task.items) {
        duel.photos++;
        if (r.task.appProposed.has(it.id) === r.kept.has(it.id)) duel.app++;
        if (k.has(it.id) === r.kept.has(it.id)) duel.kumo++;
      }
    }
    return { poses: list.length, counted: counted.length, right, removed, duel };
  }, [results, kumo]);

  if (!task) {
    const seconds = Math.round((Date.now() - startedAt.current) / 1000);
    return (
      <div className="eclair" role="dialog" aria-label="Tri éclair terminé">
        <header className="eclair-haut">
          <button className="vis-fermer" onClick={onClose} aria-label="Fermer">
            <IconFermer size={17} />
          </button>
          <span />
          <span />
        </header>
        <section className="eclair-fin">
          <span className="heros-icone vert">
            <IconCoche size={30} />
          </span>
          <h2>Tri terminé</h2>
          <p className="doux">
            {plural(summary.poses, 'pose')} en {seconds < 90 ? `${seconds} s` : `${Math.round(seconds / 60)} min`}.
          </p>
          {summary.counted > 0 && (
            <p className="eclair-score">
              L’app avait vu juste sur <strong>{summary.right}</strong> {summary.right > 1 ? 'poses' : 'pose'} sur {summary.counted} (
              {Math.round((summary.right / summary.counted) * 100)} %). Chaque pose validée lui apprend vos goûts.
            </p>
          )}
          {summary.duel.photos > 0 && (
            <div className="eclair-duel" aria-label="Photo par photo">
              <div>
                <strong>{Math.round((summary.duel.app / summary.duel.photos) * 100)} %</strong>
                <span>l’app (sa formule)</span>
              </div>
              <div className="kumo">
                <strong>{Math.round((summary.duel.kumo / summary.duel.photos) * 100)} %</strong>
                <span>Kumo (en essai)</span>
              </div>
              <p>des photos jugées comme vous, sur {summary.duel.photos}</p>
            </div>
          )}
          <button className="bouton danger grand" onClick={onFinish}>
            Supprimer dans Photos <IconFleche size={18} />
          </button>
          <button className="lien" onClick={onClose}>
            Revenir au tri
          </button>
        </section>
      </div>
    );
  }

  const removeCount = task.items.length - task.items.filter((it) => kept.has(it.id)).length;
  const keepCount = task.items.length - removeCount;
  // Écran « Photos seules » (point 74) : chaque photo vient de sa propre pose, et souvent d'un autre paquet.
  const singles = Boolean(task.parts);
  const packOf = (id: string) => task.parts?.find((p) => p.items.some((it) => it.id === id))?.pack ?? task.pack;
  const best = [...task.items].sort((a, b) => (task.pack.scores.get(b.id)?.score ?? 0) - (task.pack.scores.get(a.id)?.score ?? 0))[0]!;
  const zoomItem = zoom ? task.items.find((it) => it.id === zoom) ?? null : null;
  const corrected = task.items.some((it) => kept.has(it.id) !== task.proposed.has(it.id));
  const several = task.items.length > 1 && !singles;
  // Qui dit quoi, photo par photo (point 85) : l'app (sa formule, dont la proposition est cochée au départ) et Kumo (le
  // juge en essai, qui ne coche rien). Toujours affichés tous les deux, pour voir d'un coup d'œil où ils divergent.
  const kumoKeep = kumoChoice(task, kumo);
  const appKeeps = (id: string) => task.appProposed.has(id);
  const differ = (id: string) => Boolean(kumoKeep) && kumoKeep!.has(id) !== appKeeps(id);
  const appView = (it: MediaItem): JudgeView => {
    const pack = packOf(it.id);
    const d = pack.decisions.get(it.id);
    return {
      keep: appKeeps(it.id),
      detail: d ? decisionText(d, numberOf, (id) => packOf(id).scores.get(id)?.score, it.id) : '',
    };
  };
  const kumoView = (it: MediaItem): JudgeView | null => {
    if (!kumoKeep) return null;
    const p = kumo?.get(photoKey(it));
    return { keep: kumoKeep.has(it.id), detail: p === undefined ? '' : `chances d’être gardée : ${Math.round(p * 100)} %` };
  };

  // « Pourquoi ? », « se valent », « aucune n'est vraiment bonne » : sous la pose et sur la photo en grand (utilisateur,
  // 28/11 : « je ne retourne jamais à la vue de la pose globale, je ne peux pas commenter »).
  const avis = several ? (
    <Avis
      count={task.items.length}
      corrected={corrected}
      tie={tie}
      onTie={() => setTie((t) => !t)}
      weak={weak}
      onWeak={() => setWeak((w) => !w)}
      why={why}
      onWhy={(r) => setWhy((list) => (list.includes(r) ? list.filter((x) => x !== r) : [...list, r]))}
      writing={writing}
      onWriting={() => setWriting((w) => !w)}
      note={note}
      onNote={setNote}
    />
  ) : null;

  return (
    <div className="eclair" role="dialog" aria-label="Tri éclair">
      <header className="eclair-haut">
        <button className="vis-fermer" onClick={onClose} aria-label="Fermer">
          <IconFermer size={17} />
        </button>
        <span className="eclair-titre">
          <strong>
            Pose {index + 1} sur {tasks.length}
          </strong>
          <span>
            {singles ? `Photos seules · ${plural(task.items.length, 'photo')}` : `Paquet ${task.packNumber} · ${plural(task.items.length, 'photo')}`}
            {!kumo && kumoPending && !singles && ' · Kumo calcule…'}
          </span>
        </span>
        <span className="eclair-droite">
          <button className="rond eclair-aide-bouton" onClick={() => setHelp(true)} aria-label="Qui décide ?">
            ?
          </button>
          <button className="lien" onClick={() => setIndex(nextIndex(index))}>
            Passer
          </button>
        </span>
      </header>
      <div className="eclair-progres" aria-hidden="true">
        <div style={{ width: `${(index / tasks.length) * 100}%` }} />
      </div>

      <div className={singles ? 'eclair-grille seules' : `eclair-grille n${Math.min(task.items.length, 5)}`}>
        {/* Paysage : toute la largeur (les photos s'empilent) ; portrait : deux par ligne (24/11). */}
        {task.items.map((it) => {
          const keep = kept.has(it.id);
          const src = url(it.id);
          return (
            <button
              key={it.id}
              className={`eclair-photo ${keep ? 'garde' : 'jete'} ${singles ? 'vignette-seule' : isLandscape(it) || task.items.length === 1 ? 'paysage' : 'portrait'}`}
              onClick={() => toggle(it.id)}
              aria-label={`Photo n° ${numberOf(it.id) ?? ''} : ${keep ? 'gardée' : 'supprimée'}. Toucher pour changer.`}
            >
              {src && <img src={src} alt="" decoding="async" draggable={false} />}
              <span className="numero">{numberOf(it.id)}</span>
              <span className="eclair-juges" aria-hidden="true">
                <span className={`juge ${appKeeps(it.id) ? 'garde' : 'jete'}${differ(it.id) ? ' differe' : ''}`}>
                  App{' '}
                  {appKeeps(it.id) && it.id === best.id && several ? <IconEtoile size={10} /> : <i>{appKeeps(it.id) ? '✓' : '✕'}</i>}
                </span>
                {kumoKeep && (
                  <span className={`juge kumo ${kumoKeep.has(it.id) ? 'garde' : 'jete'}${differ(it.id) ? ' differe' : ''}`}>
                    Kumo <i>{kumoKeep.has(it.id) ? '✓' : '✕'}</i>
                  </span>
                )}
              </span>
              {task.review.has(it.id) && (
                <span className="eclair-presque">{packOf(it.id).decisions.get(it.id)?.code === 'presque' ? 'à trancher' : 'par erreur ?'}</span>
              )}
              <span className={`eclair-etat ${keep ? 'garde' : 'jete'}`}>{keep ? <IconCoche size={15} /> : <IconCroix size={13} />}</span>
              <span
                className="eclair-loupe"
                role="button"
                aria-label="Voir en grand"
                onClick={(e) => {
                  e.stopPropagation();
                  setZoom(it.id);
                }}
              >
                ⤢
              </span>
            </button>
          );
        })}
      </div>

      <footer className="eclair-bas">
        {avis}
        {/* Rangée « Pourquoi ? » affichée : l'aide est masquée, pour laisser la place aux photos. */}
        {singles ? (
          <p className="note centre">
            Photos restées seules : touchez celles à supprimer, puis Valider. Une photo va avec une pose ? ⤢, puis « Relier à une
            pose ».
          </p>
        ) : (
          !(several && corrected && !tie) && <p className="note centre">Touchez une photo pour la garder ou la supprimer · ⤢ pour la voir en grand ou la relier à une autre pose</p>
        )}
        <div className="eclair-actions">
          <button className="bouton eclair-retour" disabled={index === 0} onClick={() => setIndex((i) => Math.max(0, i - 1))} aria-label="Pose précédente">
            ‹
          </button>
          <button className="bouton principal grand eclair-valider" onClick={validate}>
            <span>Valider</span>
            <small>
              {keepCount} gardée{keepCount > 1 ? 's' : ''}
              {removeCount > 0 ? ` · ${removeCount} à supprimer` : ''}
            </small>
          </button>
        </div>
      </footer>

      {zoomItem && (
        <Loupe
          items={task.items}
          start={zoomItem.id}
          url={url}
          kept={kept}
          numberOf={numberOf}
          onToggle={toggle}
          onClose={() => setZoom(null)}
          onValidate={() => {
            setZoom(null);
            validate();
          }}
          keepCount={keepCount}
          removeCount={removeCount}
          avis={avis}
          onLinkRequest={(item) => setLinking(item)}
          appView={appView}
          kumoView={kumoView}
        />
      )}

      {help && (
        <QuiDecide
          kumo={Boolean(kumo) || Boolean(kumoPending)}
          onClose={() => {
            markHelpSeen();
            setHelp(false);
          }}
        />
      )}

      {linking && (
        <ChoixPose
          item={linking}
          number={numberOf(linking.id)}
          targets={linkTargets(linking.id)}
          url={url}
          numberOf={numberOf}
          onPick={(target) => {
            onLink(linking, target);
            setLinking(null);
            setZoom(null);
          }}
          onClose={() => setLinking(null)}
        />
      )}
    </div>
  );
}

/** Photo en grand dans le tri éclair : double toucher pour zoomer (puis glisser), flèches pour les autres photos. */
function Loupe({
  items,
  start,
  url,
  kept,
  numberOf,
  onToggle,
  onClose,
  onValidate,
  keepCount,
  removeCount,
  avis,
  onLinkRequest,
  appView,
  kumoView,
}: {
  items: PoseTask['items'];
  start: string;
  url: (id: string) => string | undefined;
  kept: Set<string>;
  numberOf: (id: string) => number | null;
  onToggle: (id: string) => void;
  onClose: () => void;
  /** Valider la pose sans revenir à la grille (utilisateur, 25/11). */
  onValidate: () => void;
  keepCount: number;
  removeCount: number;
  /** Raisons et « se valent », comme sous la pose. */
  avis: ReactNode;
  /** Écran « Photos seules » : relier la photo affichée à une pose. */
  onLinkRequest?: (item: MediaItem) => void;
  /** Ce que l'app propose pour cette photo, et pourquoi (point 85). */
  appView: (item: MediaItem) => JudgeView;
  /** Avis de Kumo, s'il en a un (point 85). */
  kumoView: (item: MediaItem) => JudgeView | null;
}) {
  const [at, setAt] = useState(() => Math.max(0, items.findIndex((it) => it.id === start)));
  const [big, setBig] = useState(false);
  const area = useRef<HTMLDivElement | null>(null);
  const lastTap = useRef(0);
  const item = items[at]!;
  const keep = kept.has(item.id);

  useEffect(() => setBig(false), [at]);

  // Toutes les photos de la pose décodées d'avance : passer de l'une à l'autre est immédiat.
  useEffect(() => {
    for (const it of items) {
      const src = url(it.id);
      if (!src) continue;
      const img = new Image();
      img.src = src;
      void img.decode().catch(() => {});
    }
  }, [items]);

  // Glisser le doigt : à gauche ou à droite pour la photo suivante ou précédente, vers le bas pour revenir à la pose.
  const touch = useRef<{ x: number; y: number } | null>(null);
  const onTouchStart = (e: TouchEvent<HTMLDivElement>) => {
    const t = e.touches[0];
    touch.current = !big && t && e.touches.length === 1 ? { x: t.clientX, y: t.clientY } : null;
  };
  const onTouchEnd = (e: TouchEvent<HTMLDivElement>) => {
    const start = touch.current;
    touch.current = null;
    const t = e.changedTouches[0];
    if (!start || !t || big) return;
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) {
      lastTap.current = 0;
      setAt((i) => Math.min(items.length - 1, Math.max(0, i + (dx < 0 ? 1 : -1))));
    } else if (dy > 90 && dy > Math.abs(dx) * 1.5) {
      onClose();
    }
  };

  const tap = (e: MouseEvent<HTMLDivElement>) => {
    const now = Date.now();
    if (now - lastTap.current > 320) {
      lastTap.current = now;
      return;
    }
    lastTap.current = 0;
    const el = area.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const fx = (e.clientX - rect.left) / rect.width;
    const fy = (e.clientY - rect.top) / rect.height;
    setBig((b) => {
      const next = !b;
      // Zoom centré sur le point touché.
      requestAnimationFrame(() => {
        if (!next || !area.current) return;
        area.current.scrollLeft = fx * area.current.scrollWidth - rect.width / 2;
        area.current.scrollTop = fy * area.current.scrollHeight - rect.height / 2;
      });
      return next;
    });
  };

  return (
    <div className="loupe" role="dialog" aria-label="Photo en grand">
      <header className="vis-haut">
        <button className="bouton loupe-retour" onClick={onClose} aria-label="Revenir à la pose">
          ‹ Pose
        </button>
        <span>
          Photo n° {numberOf(item.id)} · {at + 1} sur {items.length}
        </span>
        <span />
      </header>
      <div className={`loupe-image${big ? ' grande' : ''}`} ref={area} onClick={tap} onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
        {url(item.id) && <img src={url(item.id)} alt="" draggable={false} />}
      </div>
      <Juges app={appView(item)} kumo={kumoView(item)} />
      {items.length > 1 && (
        <div className="loupe-points" aria-hidden="true">
          {items.map((it, i) => (
            <span key={it.id} className={`${i === at ? 'actif ' : ''}${kept.has(it.id) ? 'garde' : 'jete'}`} />
          ))}
        </div>
      )}
      {onLinkRequest && (
        <button className="bouton loupe-relier" onClick={() => onLinkRequest(item)}>
          🔗 Relier à une pose
        </button>
      )}
      {avis ?? <p className="note centre">Glissez pour changer de photo · deux touchers pour zoomer · vers le bas pour revenir</p>}
      <div className="eclair-actions loupe-actions">
        <button className="bouton eclair-retour" disabled={at === 0} onClick={() => setAt((i) => i - 1)} aria-label="Photo précédente">
          ‹
        </button>
        <button className={`bouton grand ${keep ? 'choisi-garder' : 'choisi-supprimer'}`} onClick={() => onToggle(item.id)}>
          {keep ? (
            <>
              <IconCoche size={16} /> Gardée
            </>
          ) : (
            <>
              <IconCroix size={15} /> À supprimer
            </>
          )}
        </button>
        <button className="bouton eclair-retour" disabled={at === items.length - 1} onClick={() => setAt((i) => i + 1)} aria-label="Photo suivante">
          ›
        </button>
      </div>
      <div className="loupe-actions">
        <button className="bouton principal grand eclair-valider" onClick={onValidate}>
          <span>Valider la pose</span>
          <small>
            {keepCount} gardée{keepCount > 1 ? 's' : ''}
            {removeCount > 0 ? ` · ${removeCount} à supprimer` : ''}
          </small>
        </button>
      </div>
    </div>
  );
}

/** Sous la photo en grand : ce que proposent l'app et Kumo, chacun sur sa ligne (point 85). Vous : le gros bouton. */
function Juges({ app, kumo }: { app: JudgeView; kumo: JudgeView | null }) {
  const differ = kumo !== null && kumo.keep !== app.keep;
  return (
    <div className="loupe-juges">
      <p>
        <b>L’app</b> <span className={app.keep ? 'vert' : 'rouge'}>{app.keep ? 'garde' : 'supprime'}</span>
        {app.detail && <small> · {app.detail}</small>}
      </p>
      {kumo && (
        <p className={differ ? 'differe' : ''}>
          <b className="kumo">Kumo</b> <span className={kumo.keep ? 'vert' : 'rouge'}>{kumo.keep ? 'garderait' : 'supprimerait'}</span>
          {differ && <span className="desaccord"> · pas d’accord avec l’app</span>}
          {kumo.detail && <small> · {kumo.detail}</small>}
        </p>
      )}
    </div>
  );
}

/** « Qui décide ? » (point 85) : trois lignes, ouvertes d'office au premier tri éclair, puis par le « ? ». */
function QuiDecide({ kumo, onClose }: { kumo: boolean; onClose: () => void }) {
  return (
    <div className="eclair-aide" role="dialog" aria-label="Qui décide ?" onClick={onClose}>
      <div className="eclair-aide-carte" onClick={(e) => e.stopPropagation()}>
        <h3>Qui décide ?</h3>
        <ol>
          <li>
            <span className="juge garde">
              App <i>✓</i>
            </span>
            <span>
              <strong>L’app</strong> propose : les photos qu’elle garde sont déjà cochées en vert. C’est sa formule (ses notes) qui
              décide.
            </span>
          </li>
          {kumo && (
            <li>
              <span className="juge kumo jete differe">
                Kumo <i>✕</i>
              </span>
              <span>
                <strong>Kumo</strong>, le juge en essai, donne seulement son avis. Il ne coche rien. Encadré en jaune : il n’est pas
                d’accord avec l’app.
              </span>
            </li>
          )}
          <li>
            <span className="eclair-etat garde mini">
              <IconCoche size={12} />
            </span>
            <span>
              <strong>Vous</strong> avez le dernier mot : touchez une photo pour la garder ou la supprimer, puis « Valider ». ⤢ montre
              la photo en grand, avec la raison de l’app.
            </span>
          </li>
        </ol>
        <button className="bouton principal grand" onClick={onClose}>
          Compris
        </button>
      </div>
    </div>
  );
}

/**
 * Gestes facultatifs qui apprennent le plus à l'app (points 65, 66). « Pourquoi ? » n'apparaît que si la proposition
 * a été corrigée ; « se valent » retire la pose des mesures (ni juste, ni faux).
 */
function Avis({
  count,
  corrected,
  tie,
  onTie,
  weak,
  onWeak,
  why,
  onWhy,
  writing,
  onWriting,
  note,
  onNote,
}: {
  count: number;
  corrected: boolean;
  tie: boolean;
  onTie: () => void;
  weak: boolean;
  onWeak: () => void;
  why: string[];
  onWhy: (reason: string) => void;
  writing: boolean;
  onWriting: () => void;
  note: string;
  onNote: (text: string) => void;
}) {
  return (
    <div className="eclair-avis">
      {corrected && !tie && (
        <>
          {/* Une seule ligne qui défile de côté : les photos gardent leur place (point 66). */}
          <div className="eclair-pourquoi" role="group" aria-label="Pourquoi ce choix ? (facultatif)">
            <span className="doux">Pourquoi ?</span>
            {WHY_REASONS.map((r) => (
              <button key={r} className={`puce${why.includes(r) ? ' active' : ''}`} aria-pressed={why.includes(r)} onClick={() => onWhy(r)}>
                {WHY_LABELS[r]}
              </button>
            ))}
            <button className={`puce${writing ? ' active' : ''}`} aria-pressed={writing} onClick={onWriting}>
              Autre…
            </button>
          </div>
          {writing && (
            <input
              className="eclair-note"
              type="text"
              maxLength={200}
              placeholder="En quelques mots (facultatif)"
              value={note}
              onChange={(e) => onNote(e.target.value)}
              enterKeyHint="done"
              onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
            />
          )}
        </>
      )}
      <div className="eclair-liens">
        <button className={`lien eclair-valent${tie ? ' actif' : ''}`} aria-pressed={tie} onClick={onTie}>
          {tie ? '✓ ' : ''}
          {count > 2 ? 'Elles se valent' : 'Les deux se valent'}
        </button>
        <button className={`lien eclair-valent${weak ? ' actif' : ''}`} aria-pressed={weak} onClick={onWeak}>
          {weak ? '✓ ' : ''}
          Aucune n’est vraiment bonne
        </button>
      </div>
    </div>
  );
}

/** Temps entre la photo et la pose, dit simplement. */
function ecart(seconds: number | null): string {
  if (seconds === null) return '';
  const abs = Math.abs(seconds);
  const text = abs < 60 ? `${Math.round(abs)} s` : abs < 3600 ? `${Math.round(abs / 60)} min` : `${Math.round(abs / 3600)} h`;
  return abs < 1 ? 'même instant' : `${text} ${seconds < 0 ? 'avant' : 'après'}`;
}

/**
 * « Relier à une pose » (point 76) : toutes les poses de la séance, les plus proches dans le temps d'abord, une photo
 * par pose. Toucher une pose y met la photo ; l'app garde l'exemple pour mieux découper les poses.
 */
function ChoixPose({
  item,
  number,
  targets,
  url,
  numberOf,
  onPick,
  onClose,
}: {
  item: MediaItem;
  number: number | null;
  targets: LinkTarget[];
  url: (id: string) => string | undefined;
  numberOf: (id: string) => number | null;
  onPick: (target: MediaItem) => void;
  onClose: () => void;
}) {
  const [all, setAll] = useState(false);
  const shown = all ? targets : targets.slice(0, 8);
  return (
    <div className="choix-pose" role="dialog" aria-label="Relier à une pose">
      <header className="vis-haut">
        <button className="bouton loupe-retour" onClick={onClose} aria-label="Annuler">
          ‹ Retour
        </button>
        <span>Relier la photo n° {number}</span>
        <span />
      </header>
      <div className="choix-pose-photo">{url(item.id) && <img src={url(item.id)} alt="" />}</div>
      <p className="note centre">Avec quelle pose va-t-elle ? Les plus proches dans le temps d’abord.</p>
      <div className="choix-pose-liste">
        {shown.map((t) => (
          <button key={t.key} className="choix-pose-carte" onClick={() => onPick(t.best)}>
            {url(t.best.id) && <img src={url(t.best.id)} alt="" />}
            <span>
              n° {numberOf(t.best.id)} · {t.items.length} photo{t.items.length > 1 ? 's' : ''}
              <small>{ecart(t.seconds)}</small>
            </span>
          </button>
        ))}
      </div>
      {!all && targets.length > shown.length && (
        <button className="lien centre-bloc" onClick={() => setAll(true)}>
          Voir les {targets.length} poses
        </button>
      )}
    </div>
  );
}
