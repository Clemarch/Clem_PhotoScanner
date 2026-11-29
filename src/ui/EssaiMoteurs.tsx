import { useEffect, useRef, useState } from 'react';
import { deleteModelSet, ensureModels, ENGINE_TEST_SET, modelsState, type ModelsState } from '../platform/storage/models';
import { describeEngineTest, readEngineTest, runEngineTest, stopEngineTest, clearEngineTest, type EngineTestReport } from '../platform/vision/engineTest';
import { keepScreenAwake } from '../platform/device';
import { copyText } from './report';
import { APP_VERSION } from './version';

const mo = (bytes: number) => Math.round(bytes / 1_000_000);

type Phase = { kind: 'idle' } | { kind: 'download'; state: ModelsState } | { kind: 'run'; text: string };

/** Texte à copier pour Claude : version de l'app, appareil, une ligne par moteur. */
export function engineTestText(report: EngineTestReport): string {
  return [
    `=== Photo Triage — essai des nouveaux moteurs (${new Date(report.at).toLocaleString('fr-FR')}) ===`,
    `Version : ${APP_VERSION} · ${navigator.userAgent}`,
    ...describeEngineTest(report),
  ].join('\n');
}

/**
 * Essai des nouveaux moteurs (jalon 9, étape 0, point 78) : à la main, sans rien changer au tri. Télécharge les
 * fichiers d'essai (207 Mo, une fois), fait tourner Kumo puis C-RADIO sur des données fabriquées, montre le résultat.
 * `busy` : analyse ou nouvel œil en cours (un seul gros calcul à la fois).
 */
export function EssaiMoteurs({ busy }: { busy: boolean }) {
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' });
  const [report, setReport] = useState<EngineTestReport | null>(() => readEngineTest());
  const [files, setFiles] = useState<ModelsState | null>(null);
  const [copied, setCopied] = useState(false);
  const download = useRef<AbortController | null>(null);

  useEffect(() => {
    void modelsState(ENGINE_TEST_SET).then(setFiles);
    return () => download.current?.abort();
  }, []);

  // Une analyse ou le nouvel œil commence : le téléchargement s'arrête (l'essai, lui, est arrêté par l'app).
  useEffect(() => {
    if (busy && phase.kind === 'download') download.current?.abort();
  }, [busy, phase.kind]);

  const start = async () => {
    const total = mo(files?.total ?? 207_000_000);
    if (!files?.ready && !window.confirm(`L’essai télécharge ${total} Mo (une seule fois). Wi-Fi conseillé. Continuer ?`)) return;
    const awake = keepScreenAwake();
    try {
      if (!files?.ready) {
        const controller = new AbortController();
        download.current = controller;
        setPhase({ kind: 'download', state: files ?? { ready: false, done: 0, total: 0, error: null } });
        const state = await ensureModels((s) => setPhase({ kind: 'download', state: s }), controller.signal, ENGINE_TEST_SET);
        download.current = null;
        setFiles(state);
        if (!state.ready) {
          setPhase({ kind: 'idle' });
          window.alert(`Téléchargement interrompu${state.error ? ` (${state.error})` : ''}. Touchez à nouveau « Lancer l’essai » : il reprendra où il s’était arrêté.`);
          return;
        }
      }
      setPhase({ kind: 'run', text: 'Préparation' });
      const result = await runEngineTest((text) => setPhase({ kind: 'run', text }));
      setReport(result);
    } finally {
      awake.release();
      setPhase({ kind: 'idle' });
    }
  };

  const lines = report ? describeEngineTest(report) : [];
  const pct = phase.kind === 'download' && phase.state.total ? Math.round((phase.state.done / phase.state.total) * 100) : 0;
  return (
    <section className="groupe">
      <p className="note">
        Vérifie que votre iPhone sait faire tourner les deux moteurs prévus pour la suite : <strong>Kumo</strong> (un
        juge qui apprend de vos choix) et <strong>C-RADIO</strong> (un œil plus puissant). Il calcule sur des données
        fabriquées, pas sur vos photos, et ne change rien au tri. Comptez 1 à 3 minutes, app ouverte, écran allumé.
      </p>
      {phase.kind === 'download' && (
        <>
          <p className="note">
            Téléchargement : {pct} % ({mo(phase.state.done)} / {mo(phase.state.total)} Mo)
          </p>
          <div className="barre" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
            <div style={{ width: `${pct}%` }} />
          </div>
        </>
      )}
      {phase.kind === 'run' && <p className="note">En cours : {phase.text}…</p>}
      {phase.kind === 'idle' && (
        <button className="bouton principal" disabled={busy} onClick={() => void start()}>
          {report ? 'Relancer l’essai' : 'Lancer l’essai'}
        </button>
      )}
      {phase.kind !== 'idle' && (
        <button
          className="bouton discret"
          onClick={() => {
            download.current?.abort();
            stopEngineTest();
          }}
        >
          Arrêter
        </button>
      )}
      {busy && phase.kind === 'idle' && <p className="note">Possible une fois l’analyse et le nouvel œil terminés.</p>}
      {lines.length > 0 && (
        <>
          <ul className="note liste-essai">
            {lines.map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
          <button
            className="bouton discret"
            onClick={() =>
              void copyText(engineTestText(report!)).then((ok) => {
                setCopied(ok);
                if (!ok) window.alert('Copie impossible : faites une capture d’écran de ce résultat.');
              })
            }
          >
            {copied ? 'Résultat copié ✓' : 'Copier le résultat'}
          </button>
        </>
      )}
      {phase.kind === 'idle' && files && files.done > 0 && (
        <button
          className="bouton discret rouge"
          onClick={() => {
            if (!window.confirm(`Effacer les fichiers d’essai (${mo(files.done)} Mo) ? Le résultat reste affiché.`)) return;
            void deleteModelSet(ENGINE_TEST_SET).then(() => modelsState(ENGINE_TEST_SET).then(setFiles));
          }}
        >
          Effacer les fichiers d’essai ({mo(files.done)} Mo)
        </button>
      )}
      {phase.kind === 'idle' && report && (
        <button
          className="lien"
          onClick={() => {
            clearEngineTest();
            setReport(null);
            setCopied(false);
          }}
        >
          Oublier ce résultat
        </button>
      )}
    </section>
  );
}
