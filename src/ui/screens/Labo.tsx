import { useEffect, useMemo, useState } from 'react';
import { kumoLabView, type KumoLabView } from '../kumoLab';
import { readKumoLab } from '../../platform/vision/kumoRunner';
import { accuracy, FEATURE_NAMES, WITNESSES, WHY_LABELS, WHY_REASONS, type ChoiceRecord, type LabResult, type LearnedWeights, type PoseLink, type PoseValidation } from '../../engine';
import type { SessionSummary } from '../../platform/storage/sessionStore';
import { runLabInBackground } from '../../platform/worker/lab';
import { tasteLine } from '../reasons';
import { formatDate, formatShortTime, plural } from '../format';
import { IconFermer } from '../icons';
import { BarreOeil } from '../BarreOeil';
import type { EyeProgress } from '../session';
import { useScrolled } from '../useScrolled';
import { justesse } from '../justesse';

/** Candidats qui ont besoin de C-RADIO. */
const RADIO_IDS: ReadonlySet<string> = new Set(['radio', 'contexte-radio', 'radio2']);

interface Props {
  validations: PoseValidation[];
  records: ChoiceRecord[];
  excluded: ReadonlySet<string>;
  learned: LearnedWeights;
  seances: SessionSummary[];
  /** Décisions de la séance ouverte que vos goûts appris changent (null : pas de séance ouverte). */
  tasteEffect: { changed: number; total: number } | null;
  /** Photos reliées à la main à une pose (point 76). */
  links: PoseLink[];
  eyeProgress: EyeProgress | null;
  onLaunchEye: () => Promise<number>;
  /** Kumo dans le Labo (étape 2, point 80) : progression du calcul en arrière-plan. */
  kumoLab: { done: number; total: number; running: boolean; error: string | null; version: number };
  /** C-RADIO en coulisse (étape 3, point 81) : progression du rattrapage. */
  radio: { done: number; total: number; running: boolean; error: string | null; msPerPhoto: number | null };
  onClose: () => void;
}

// Dernier calcul, gardé tant que les données ne changent pas (rouvrir le labo est immédiat).
let cache: { key: string; result: LabResult } | null = null;

const pct = (right: number, total: number): number | null => (total ? Math.round((right / total) * 100) : null);
const pctText = (right: number, total: number): string => (total ? `${pct(right, total)} %` : '—');

/**
 * Labo d'apprentissage (jalon 7, utilisateur, 26/11 : « suivre la progression de l'apprentissage et voir à quel point
 * tes prédictions et tes sélections sont de plus en plus performantes »). Tout est mesuré honnêtement : une séance n'est
 * jamais jugée par ce qui a été appris sur elle.
 */
export function Labo({ validations, records, excluded, learned, seances, tasteEffect, links, eyeProgress, onLaunchEye, kumoLab, radio, onClose }: Props) {
  const scrolled = useScrolled();
  const radioSeen = records.filter((r) => r.rclip).length;
  const radio2Seen = records.filter((r) => r.rdino).length;
  const key = `${radio.running ? 'radio' : `${radioSeen}:${radio2Seen}`}|${records.filter((r) => r.dfx).length}|${validations.length}|${validations.filter((v) => v.tie).length}|${records.length}|${records.filter((r) => r.clip).length}|${records.filter((r) => r.fclip?.length).length}|${[...excluded].sort().join(',')}`;
  const [result, setResult] = useState<LabResult | null>(cache?.key === key ? cache.result : null);
  const [error, setError] = useState<string | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const [selected, setSelected] = useState<number | null>(null);

  useEffect(() => {
    if (cache?.key === key) return;
    let alive = true;
    setError(null);
    runLabInBackground(validations, records, excluded)
      .then((r) => {
        cache = { key, result: r };
        if (alive) setResult(r);
      })
      .catch((e: unknown) => alive && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      alive = false;
    };
    // `key` résume les données utiles : on ne relance pas le calcul à chaque nouvel objet.
  }, [key]);

  const counted = useMemo(() => validations.filter((v) => !excluded.has(v.sessionId)), [validations, excluded]);
  const { all: app, last } = justesse(validations, excluded);
  const firstAt = new Map(seances.map((s) => [s.sessionId, s.firstAt]));
  // Une séance est nommée par le jour où elle a été triée (son identifiant), dans l'ordre du temps ; le jour des photos
  // vient en plus (utilisateur, 27/11 : « séance 7, du 14/11 » pour une séance triée le 25/11 prêtait à confusion).
  const when = (at: number) => `${formatDate(at).slice(0, 5)} ${formatShortTime(at)}`;
  const sessionName = (id: string) => (Number(id) ? when(Number(id)) : '?');
  const photosOf = (id: string) => {
    const at = firstAt.get(id);
    return at ? formatDate(at).slice(0, 5) : null;
  };
  const appBySession = [...new Set(counted.map((v) => v.sessionId))].sort().map((id) => ({ id, ...accuracy(counted.filter((v) => v.sessionId === id)).photos }));
  const eyeSeen = records.filter((r) => r.clip).length;
  const facesSeen = records.filter((r) => r.fclip?.length).length;
  const top = FEATURE_NAMES.filter((n) => learned[n] !== undefined)
    .sort((a, b) => Math.abs(learned[b]!) - Math.abs(learned[a]!))
    .slice(0, 6);

  // Kumo : ajouté aux candidats une fois toutes ses séances calculées (résultats gardés sur l'iPhone).
  const kumo = useMemo(
    () => (result ? kumoLabView(result, validations, records, excluded, readKumoLab()) : null),
    [result, kumoLab.version, validations, records, excluded],
  );
  // Candidats C-RADIO (« C-RADIO seul », « Formule + contexte (C-RADIO) ») : montrés seulement quand C-RADIO a vu des photos (sinon ce serait la formule sous un autre nom).
  const radioReady = radioSeen > 0 && !radio.running;
  const base = result ? result.candidates.filter((c) => !WITNESSES.has(c.id) && (!RADIO_IDS.has(c.id) || radioReady) && (c.id !== 'radio2' || radio2Seen > 0)) : [];
  const candidates = result ? (kumo?.candidate ? [...base, kumo.candidate] : base) : [];
  const formula = candidates.find((c) => c.id === 'formule') ?? null;
  const others = candidates.filter((c) => c.id !== 'formule');
  const rate = (s: { right: number; total: number }) => (s.total ? s.right / s.total : 0);
  const best = [...others].sort((a, b) => rate(b.honest) - rate(a.honest))[0] ?? null;
  const shown = others.find((c) => c.id === chosen) ?? best;

  return (
    <main className="page par-dessus labo">
      <div className={`barre-haut${scrolled ? ' visible' : ''}`} aria-hidden={!scrolled}>
        <strong>Labo d’apprentissage</strong>
      </div>
      <header className="grand-titre">
        <div className="grand-titre-ligne">
          <h1>Labo</h1>
          <button className="rond" onClick={onClose} aria-label="Fermer">
            <IconFermer size={16} />
          </button>
        </div>
        <p className="sous-titre">Ce que l’app apprend de vos choix, mesuré honnêtement</p>
      </header>

      <section className="groupe labo-chiffres">
        <div>
          <strong>{last ? pctText(last.photos.right, last.photos.total) : '—'}</strong>
          <span>photos où l’app a vu comme vous, dernière séance</span>
        </div>
        <div>
          <strong>{pctText(app.photos.right, app.photos.total)}</strong>
          <span>depuis le début ({plural(app.poses.total, 'pose validée', 'poses validées')})</span>
        </div>
        <div>
          <strong>{records.length}</strong>
          <span>choix appris</span>
        </div>
        <div>
          <strong>{eyeSeen}</strong>
          <span>photos vues par le nouvel œil{facesSeen ? ` (${facesSeen} avec leurs visages)` : ''}</span>
        </div>
      </section>

      <BarreOeil progress={eyeProgress} onLaunch={onLaunchEye} />

      <RadioCarte
        radio={radio}
        seen={radioSeen}
        seen2={radio2Seen}
        mine2={candidates.find((c) => c.id === 'radio2')?.honest ?? null}
        total={records.length}
        eye={result?.candidates.find((c) => c.id === 'oeil-radio')?.honest ?? null}
        mine={candidates.find((c) => c.id === 'radio')?.honest ?? null}
        eyeIdeas={result?.candidates.find((c) => c.id === 'contexte-temoin')?.honest ?? null}
        mineIdeas={candidates.find((c) => c.id === 'contexte-radio')?.honest ?? null}
      />

      {kumo && kumo.total > 0 && formula && (
        <KumoCarte
          view={kumo}
          formula={formula.honest}
          running={kumoLab.running}
          error={kumoLab.error}
          onCurve={() => {
            setChosen('kumo');
            document.getElementById('labo-courbe')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }}
        />
      )}

      <h2 className="titre-groupe" id="labo-courbe">Les prédictions s’améliorent-elles ?</h2>
      <section className="groupe">
        {!result && !error && <p className="note">Calcul en cours (quelques secondes)…</p>}
        {error && <p className="alerte">Calcul impossible : {error}</p>}
        {result && formula && shown && result.sessions.length > 0 && (
          <>
            <p className="note">
              Pour chaque séance, ce que l’app aurait prédit ce jour-là avec ce qu’elle avait appris <strong>avant</strong> :
              part des paires (une photo gardée, une supprimée, même pose) où elle met devant celle que vous gardez. 50 %,
              c’est le hasard. Une photo supprimée parce qu’elle doublait une autre photo gardée n’est comparée qu’à
              celle-ci.
            </p>
            <div className="puces" role="group" aria-label="Candidat comparé à la formule">
              {others.map((c) => (
                <button key={c.id} className={`puce${c.id === shown.id ? ' active' : ''}`} onClick={() => setChosen(c.id)}>
                  {c.label}
                </button>
              ))}
            </div>
            <Courbe
              labels={result.sessions.map((_, i) => String(i + 1))}
              series={[
                { name: 'Formule actuelle', className: 's1', points: formula.curve },
                { name: shown.label, className: 's2', points: shown.curve },
              ]}
              selected={selected ?? result.sessions.length - 1}
              onSelect={setSelected}
            />
            {(() => {
              const i = selected ?? result.sessions.length - 1;
              const f = formula.curve[i]!;
              const s = shown.curve[i]!;
              return (
                <p className="note labo-detail" role="status">
                  Séance {i + 1}, triée le {sessionName(result.sessions[i]!)}
                  {photosOf(result.sessions[i]!) ? `, photos du ${photosOf(result.sessions[i]!)}` : ''} ({plural(f.total, 'paire')}) : formule {pctText(f.right, f.total)} ·{' '}
                  {shown.label.toLowerCase()} {pctText(s.right, s.total)}
                  {excluded.has(result.sessions[i]!) ? ' · hors statistiques' : ''}
                </p>
              );
            })()}
          </>
        )}
        {result && result.sessions.length === 0 && (
          <p className="note">Pas encore de poses validées dans le tri éclair : la courbe apparaîtra après la première séance.</p>
        )}
      </section>

      {result && formula && (
        <>
          <h2 className="titre-groupe">Les candidats</h2>
          <section className="groupe">
            <p className="note">
              Chaque façon d’apprendre est testée sur chaque séance avec ce qu’elle a appris sur les autres
              ({plural(result.pairs, 'paire')} au total). Elle ne prendrait la place de la formule qu’en faisant mieux d’au
              moins 3 points sur 300 paires.
            </p>
            <ul className="labo-candidats">
              {candidates.map((c) => {
                // Au dixième de point : « +3 pt » arrondi ne doit pas contredire la règle des 3 points (27/11).
                const gain = formula.honest.total ? Math.round((rate(c.honest) - rate(formula.honest)) * 1000) / 10 : 0;
                return (
                  <li key={c.id} className={c.id === 'formule' ? 'aux-commandes' : ''}>
                    <div>
                      <strong>{c.label}</strong>
                      <span className="note bloc">{c.description}</span>
                    </div>
                    <div className="labo-score">
                      <strong>{pctText(c.honest.right, c.honest.total)}</strong>
                      <span className={gain > 0 ? 'vert' : gain < 0 ? 'rouge' : 'doux'}>
                        {c.id === 'formule' ? 'aux commandes' : `${gain > 0 ? '+' : ''}${gain.toLocaleString('fr-FR')} pt`}
                      </span>
                    </div>
                  </li>
                );
              })}
            </ul>
            <p className="note">
              {result.winner
                ? `« ${result.candidates.find((c) => c.id === result.winner)!.label} » bat nettement la formule : je vous proposerai de lui confier les décisions.`
                : kumo?.wins
                  ? ''
                  : 'Aucun candidat ne bat encore nettement la formule : elle reste aux commandes. Chaque séance validée leur donne de quoi apprendre.'}
            </p>
          </section>
        </>
      )}

      <h2 className="titre-groupe">Séance par séance</h2>
      <section className="groupe">
        <table className="progres">
          <thead>
            <tr>
              <th>Triée le (poses)</th>
              <th>App juste</th>
              {result && <th>Formule</th>}
              {result && shown && <th>{shown.id === 'oeil' ? 'Œil' : shown.label.replace('Formule + ', '+ ')}</th>}
            </tr>
          </thead>
          <tbody>
            {[...new Set(validations.map((v) => v.sessionId))].sort().map((id) => {
              const a = accuracy(validations.filter((v) => v.sessionId === id));
              const f = formula?.bySession.find((b) => b.sessionId === id);
              const s = shown?.bySession.find((b) => b.sessionId === id);
              return (
                <tr key={id} className={excluded.has(id) ? 'hors' : ''}>
                  <td>
                    {sessionName(id)}
                    <span className="doux"> ({a.poses.total})</span>
                    {photosOf(id) && <span className="note bloc">photos du {photosOf(id)}</span>}
                  </td>
                  <td>{pctText(a.photos.right, a.photos.total)}</td>
                  {result && <td>{f ? pctText(f.right, f.total) : '—'}</td>}
                  {result && shown && <td>{s ? pctText(s.right, s.total) : '—'}</td>}
                </tr>
              );
            })}
          </tbody>
        </table>
        <p className="note">
          « App juste » : photos où la proposition de l’app était la vôtre, dans le tri éclair. Les autres colonnes : paires
          bien classées, chaque séance testée avec ce qui a été appris sur les autres. En gris : séances hors statistiques.
          {appBySession.length >= 2 &&
            ` Première séance comptée : ${pctText(appBySession[0]!.right, appBySession[0]!.total)}, dernière : ${pctText(appBySession[appBySession.length - 1]!.right, appBySession[appBySession.length - 1]!.total)}.`}
        </p>
      </section>

      <h2 className="titre-groupe">Vos raisons</h2>
      <section className="groupe">
        {(() => {
          // « Pourquoi ? » et « se valent » du tri éclair (point 65) : la dernière validation de chaque pose compte.
          const last = new Map(validations.map((v) => [v.id, v]));
          const list = [...last.values()];
          const ties = list.filter((v) => v.tie).length;
          const counts = new Map<string, number>();
          for (const v of list) for (const w of v.why ?? []) counts.set(w, (counts.get(w) ?? 0) + 1);
          const weak = list.filter((v) => v.weak).length;
          const notes = list.filter((v) => v.note).slice(-5).reverse();
          const sorted = [...counts].sort((a, b) => b[1] - a[1]);
          return (
            <>
              {sorted.length > 0 ? (
                <ul className="gouts">
                  {sorted.map(([w, n]) => (
                    <li key={w}>
                      {WHY_LABELS[w] ?? w} : {n} fois
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="note">Pas encore de raison donnée.</p>
              )}
              <p className="note">
                Quand vous corrigez l’app dans le tri éclair, « Pourquoi ? » vous propose {WHY_REASONS.length} raisons et « Autre… » (facultatif, un toucher) :
                elles disent à l’app quel critère regarder. « Les deux se valent » retire une pose des mesures (ni juste, ni
                faux){ties ? ` : ${plural(ties, 'pose')} jusqu’ici` : ''}. « Aucune n’est vraiment bonne » : la pose est
                ratée mais vous en gardez quand même{weak ? ` (${plural(weak, 'pose')} jusqu’ici)` : ''}.
              </p>
              {notes.length > 0 && (
                <ul className="gouts">
                  {notes.map((v) => (
                    <li key={v.id}>« {v.note} »</li>
                  ))}
                </ul>
              )}
            </>
          );
        })()}
      </section>

      <h2 className="titre-groupe">Poses reliées à la main</h2>
      <section className="groupe">
        {links.length === 0 ? (
          <p className="note">
            Aucune pour l’instant. À la fin du tri éclair, écran « Photos seules » : ⤢ sur une photo, puis « Relier à une
            pose », si elle va avec une autre.
          </p>
        ) : (
          (() => {
            const sims = links.flatMap((l) => (l.sim === null ? [] : [l.sim]));
            const secs = links.flatMap((l) => (l.seconds === null ? [] : [l.seconds]));
            const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] ?? 0;
            return (
              <p className="note">
                {plural(links.length, 'photo reliée', 'photos reliées')} : l’app les avait laissées seules. Ressemblance
                médiane avec la pose : {median(sims).toFixed(2).replace('.', ',')} (au-dessus de 0,65, l’app les aurait
                réunies) ; écart médian : {Math.round(median(secs))} s. Ces exemples servent à régler le découpage en poses.
              </p>
            );
          })()
        )}
      </section>

      <h2 className="titre-groupe">Ce que vos choix disent</h2>
      <section className="groupe">
        {top.length === 0 ? (
          <p className="note">Pas encore assez de choix.</p>
        ) : (
          <ul className="gouts">
            {top.map((name) => (
              <li key={name} className={learned[name]! > 0 ? 'plus' : 'moins'}>
                {tasteLine(name, learned[name]!)}
              </li>
            ))}
          </ul>
        )}
        <p className="note">
          Les {top.length} critères que vos choix ont le plus déplacés. Ces goûts déplacent la note d’une photo de 0,08 au plus.
          {tasteEffect && ` Dans la séance ouverte, ils changent ${tasteEffect.changed} décision${tasteEffect.changed > 1 ? 's' : ''} sur ${tasteEffect.total} par rapport à la formule seule.`}
        </p>
      </section>
    </main>
  );
}

/** En dessous, un point de la courbe repose sur trop peu de paires pour dire quelque chose. */
const FEW = 10;

/** Courbe : une ligne par série, un point par séance ; toucher un point affiche son détail sous la courbe. */
function Courbe({
  labels,
  series,
  selected,
  onSelect,
}: {
  labels: string[];
  series: { name: string; className: string; points: { right: number; total: number }[] }[];
  selected: number;
  onSelect: (i: number) => void;
}) {
  const W = 340;
  const H = 190;
  const left = 34;
  const right = 12;
  const top = 12;
  const bottom = 26;
  const n = labels.length;
  const x = (i: number) => (n === 1 ? (left + W - right) / 2 : left + (i * (W - left - right)) / (n - 1));
  const y = (p: number) => top + ((100 - p) * (H - top - bottom)) / 100;
  // Une étiquette d'abscisse sur deux quand les séances sont nombreuses.
  const every = n > 8 ? 2 : 1;
  return (
    <figure className="courbe">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Courbe : ${series.map((s) => s.name).join(' et ')}, séance par séance`}>
        {[0, 25, 50, 75, 100].map((g) => (
          <g key={g}>
            <line className={g === 50 ? 'grille hasard' : 'grille'} x1={left} x2={W - right} y1={y(g)} y2={y(g)} />
            <text className="axe" x={left - 6} y={y(g) + 4} textAnchor="end">
              {g}
            </text>
          </g>
        ))}
        <rect className="selection" x={x(selected) - 12} y={top} width={24} height={H - top - bottom} rx={6} />
        {series.map((s) => {
          const pts = s.points.map((p, i) => ({ i, v: pct(p.right, p.total) })).filter((p): p is { i: number; v: number } => p.v !== null);
          return (
            <g key={s.name} className={s.className}>
              <polyline points={pts.map((p) => `${x(p.i)},${y(p.v)}`).join(' ')} />
              {pts.map((p) => (
                <circle key={p.i} className={s.points[p.i]!.total < FEW ? 'creux' : ''} cx={x(p.i)} cy={y(p.v)} r={p.i === selected ? 5 : 4} />
              ))}
            </g>
          );
        })}
        {labels.map((l, i) =>
          i % every === 0 || i === n - 1 ? (
            <text key={i} className="axe" x={x(i)} y={H - 8} textAnchor="middle">
              {l}
            </text>
          ) : null,
        )}
        {/* Zones de toucher plus larges que les points. */}
        {labels.map((l, i) => (
          <rect key={`t${i}`} className="cible" x={x(i) - 16} y={0} width={32} height={H} onClick={() => onSelect(i)}>
            <title>{l}</title>
          </rect>
        ))}
      </svg>
      <figcaption className="legende-courbe">
        <span className="axe-titre">En bas : séances dans l’ordre · à gauche : % de paires bien classées</span>
        {series.map((s) => (
          <span key={s.name}>
            <i className={s.className} />
            {s.name}
          </span>
        ))}
        <span>
          <i className="hasard" />
          hasard
        </span>
        {series[0]!.points.some((p) => p.total > 0 && p.total < FEW) && (
          <span>
            <i className="creux" />
            moins de {FEW} paires : peu fiable
          </span>
        )}
      </figcaption>
    </figure>
  );
}

/**
 * Kumo, le juge de NVIDIA en essai (jalon 9, étape 2, point 80) : progression bien visible pendant le calcul, puis son
 * score face à la formule, en clair (29/11, utilisateur : « pour l'instant Kumo n'est pas vraiment lisible »).
 */
function KumoCarte({
  view,
  formula,
  running,
  error,
  onCurve,
}: {
  view: KumoLabView;
  formula: { right: number; total: number };
  running: boolean;
  error: string | null;
  onCurve: () => void;
}) {
  const pctDone = view.total ? Math.round((view.done / view.total) * 100) : 0;
  const minutes = Math.max(1, Math.round(((view.total - view.done) * 60) / 60));
  const c = view.candidate;
  const rate = (x: { right: number; total: number }) => (x.total ? x.right / x.total : 0);
  const gain = c ? Math.round((rate(c.honest) - rate(formula)) * 1000) / 10 : 0;
  return (
    <section className="groupe kumo-carte">
      <div className="kumo-titre">
        <strong>Kumo, le nouveau juge</strong>
        <span className="pastille-essai">en essai</span>
      </div>
      <p className="note">
        Un juge de NVIDIA qui apprend vos choix d’un coup, sur les mesures de la formule, les défauts qu’elle a repérés et ce
        que voit C-RADIO, l’œil le plus puissant. Il ne décide rien : il est mesuré ici, séance par séance, avec ce qu’il a
        appris sur vos autres séances. Dans le tri éclair, il signale les photos où il n’est pas d’accord avec l’app.
      </p>
      {!c && (
        <>
          <div className="kumo-progres-ligne">
            <strong>{pctDone} %</strong>
            <span>
              {running
                ? `calcul en cours · ${view.done} sur ${view.total} étapes · environ ${minutes} min`
                : error
                  ? `interrompu (${error}) · il reprendra de lui-même`
                  : `en attente · ${view.done} sur ${view.total} étapes · il reprend quand l’analyse et le nouvel œil ont fini`}
            </span>
          </div>
          <div className="barre barre-kumo" role="progressbar" aria-valuenow={pctDone} aria-valuemin={0} aria-valuemax={100}>
            <div style={{ width: `${pctDone}%` }} />
          </div>
          <p className="note">Gardez l’app ouverte, écran allumé. Chaque séance calculée est gardée, même si l’app se ferme.</p>
        </>
      )}
      {c && (
        <>
          <div className="kumo-duel">
            <div>
              <strong>{rate(c.honest) ? `${Math.round(rate(c.honest) * 100)} %` : '—'}</strong>
              <span>Kumo</span>
            </div>
            <div>
              <strong>{rate(formula) ? `${Math.round(rate(formula) * 100)} %` : '—'}</strong>
              <span>formule actuelle</span>
            </div>
            <div>
              <strong className={gain > 0 ? 'vert' : gain < 0 ? 'rouge' : ''}>{`${gain > 0 ? '+' : ''}${gain.toLocaleString('fr-FR')} pt`}</strong>
              <span>d’écart</span>
            </div>
          </div>
          <p className="note">
            Part des paires (une photo gardée, une supprimée, même pose) où il met devant celle que vous avez gardée, sur{' '}
            {c.honest.total} paires.{' '}
            {view.wins
              ? 'Il bat nettement la formule (au moins 3 points sur 300 paires) : je vous proposerai la bascule, rien ne change sans votre accord.'
              : gain > 0
                ? 'Il fait mieux, mais pas encore de 3 points : la formule reste aux commandes.'
                : 'Il ne fait pas mieux que la formule pour l’instant : elle reste aux commandes.'}
            {view.fallbacks > 0 ? ` ${view.fallbacks} séance(s) sans assez d’exemples : la formule y a servi à sa place.` : ''}
          </p>
          {view.avoid && view.avoid.total > 0 && (
            <p className="note">
              Erreurs évitables : {view.avoid.errors} sur {view.avoid.total}. Ce sont les paires où la photo supprimée était ratée
              selon la formule (yeux fermés, visage coupé, bougé…) et l’autre non ; une erreur, c’est Kumo qui préfère la ratée.
            </p>
          )}
          <button className="bouton discret" onClick={onCurve}>
            Voir sa courbe séance par séance
          </button>
        </>
      )}
    </section>
  );
}

/**
 * C-RADIO, l'œil plus puissant de NVIDIA, en essai (jalon 9, étape 3, point 81) : il regarde en coulisse les photos de vos
 * choix, puis il est comparé à l'œil actuel avec exactement la même façon d'apprendre (« Nouvel œil seul »).
 */
function RadioCarte({
  radio,
  seen,
  seen2,
  mine2,
  total,
  eye,
  mine,
  eyeIdeas,
  mineIdeas,
}: {
  radio: { done: number; total: number; running: boolean; error: string | null; msPerPhoto: number | null };
  seen: number;
  /** Photos revues par la 2e version (point 86), et son score. */
  seen2: number;
  mine2: { right: number; total: number } | null;
  total: number;
  eye: { right: number; total: number } | null;
  mine: { right: number; total: number } | null;
  eyeIdeas: { right: number; total: number } | null;
  mineIdeas: { right: number; total: number } | null;
}) {
  if (!radio.running && seen === 0 && !radio.error) return null;
  const pctDone = radio.total ? Math.round((radio.done / radio.total) * 100) : 0;
  const minutes = Math.max(1, Math.round(((radio.total - radio.done) * (radio.msPerPhoto ?? 5000)) / 60000));
  const rate = (x: { right: number; total: number } | null) => (x && x.total ? Math.round((x.right / x.total) * 100) : null);
  return (
    <section className="groupe kumo-carte">
      <div className="kumo-titre">
        <strong>C-RADIO, l’œil plus puissant</strong>
        <span className="pastille-essai">en essai</span>
      </div>
      <p className="note">
        L’œil de NVIDIA regarde, en coulisse, les photos de vos choix. Il est comparé à l’œil actuel avec exactement la même
        façon d’apprendre : le meilleur des deux restera. Sa 2e version voit la photo sans la déformer, plus en détail, et
        regarde chaque visage : elle repasse sur toutes vos photos ({seen2} sur {total} pour l’instant).
      </p>
      {radio.running ? (
        <>
          <div className="kumo-progres-ligne">
            <strong>{pctDone} %</strong>
            <span>
              {radio.done} photos sur {radio.total} · environ {minutes} min
            </span>
          </div>
          <div className="barre barre-kumo" role="progressbar" aria-valuenow={pctDone} aria-valuemin={0} aria-valuemax={100}>
            <div style={{ width: `${pctDone}%` }} />
          </div>
          <p className="note">Gardez l’app ouverte, écran allumé. Chaque photo regardée est gardée, même si l’app se ferme.</p>
        </>
      ) : (
        <>
          <p className="note">Image entière, apprise sur vos choix :</p>
          <div className="kumo-duel">
            <div>
              <strong>{rate(mine) === null ? '—' : `${rate(mine)} %`}</strong>
              <span>C-RADIO</span>
            </div>
            <div>
              <strong>{rate(eye) === null ? '—' : `${rate(eye)} %`}</strong>
              <span>œil actuel</span>
            </div>
            <div>
              <strong>{seen}</strong>
              <span>photos vues sur {total}</span>
            </div>
          </div>
          {seen2 > 0 && (
            <>
              <p className="note">2e version (image entière en détail et chaque visage), même apprentissage :</p>
              <div className="kumo-duel">
                <div>
                  <strong>{rate(mine2) === null ? '—' : `${rate(mine2)} %`}</strong>
                  <span>C-RADIO 2</span>
                </div>
                <div>
                  <strong>{seen2}</strong>
                  <span>photos revues sur {total}</span>
                </div>
              </div>
            </>
          )}
          <p className="note">Formule + idées lues dans l’image (regard, émotions, cadrage, lumière) :</p>
          <div className="kumo-duel">
            <div>
              <strong>{rate(mineIdeas) === null ? '—' : `${rate(mineIdeas)} %`}</strong>
              <span>lues par C-RADIO</span>
            </div>
            <div>
              <strong>{rate(eyeIdeas) === null ? '—' : `${rate(eyeIdeas)} %`}</strong>
              <span>lues par l’œil actuel</span>
            </div>
          </div>
          <p className="note">
            Paires bien rangées, chaque séance jugée avec ce qui a été appris sur les autres.
            {radio.error ? ` Interrompu (${radio.error}) : il reprendra de lui-même.` : ''}
            {seen < total ? ' Les photos qu’il n’a pas vues (séances effacées) sont jugées par la formule.' : ''}
          </p>
        </>
      )}
    </section>
  );
}
