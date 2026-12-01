// Choix de l'utilisateur (garder / supprimer), enregistrés sur l'appareil dans IndexedDB.
// Seules des mesures chiffrées sont enregistrées, jamais d'image. Rien ne quitte l'iPhone.
// Copie de secours dans le stockage local du navigateur (sans les empreintes, plus lourdes) : si la base IndexedDB
// est perdue ou illisible, les choix sont retrouvés au lancement suivant.

import { decodeBackup, encodeBackup, mergeChoices, type ChoiceRecord } from '../../engine';
import { openDb, runStore, STORES } from './db';

const run = <T,>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> =>
  runStore(STORES.choices, mode, action);

const MIRROR_KEY = 'photo-triage.choix-secours';

// Si IndexedDB est indisponible (navigation privée…), les choix restent en mémoire le temps de la session.
const memory = new Map<string, ChoiceRecord>();

/** État du stockage des choix, pour le rapport. */
export const choiceStorage = { database: 'non vérifiée' as 'ok' | 'erreur' | 'non vérifiée', recoveredFromMirror: 0 };

// Copie de secours écrite au plus une fois par seconde (elle contient tous les choix : la réécrire à chaque photo
// d'une pose ralentissait le tri éclair, 25/11), et tout de suite si l'app passe en arrière-plan.
let mirrorTimer: ReturnType<typeof setTimeout> | null = null;
function writeMirror(): void {
  if (mirrorTimer) return;
  mirrorTimer = setTimeout(flushMirror, 1000);
}
if (typeof document !== 'undefined')
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && mirrorTimer) flushMirror();
  });

function flushMirror(): void {
  if (mirrorTimer) clearTimeout(mirrorTimer);
  mirrorTimer = null;
  try {
    const rows = [...memory.values()].map((r) => ({ ...r, embedding: undefined, clip: undefined, fclip: undefined, rclip: undefined, rdino: undefined, rface: undefined }));
    localStorage.setItem(MIRROR_KEY, JSON.stringify(encodeBackup(rows, Date.now())));
  } catch {
    // Copie de secours facultative (stockage plein ou indisponible).
  }
}

function readMirror(): ChoiceRecord[] {
  try {
    const text = localStorage.getItem(MIRROR_KEY);
    return text ? decodeBackup(JSON.parse(text)).records : [];
  } catch {
    return [];
  }
}

export async function loadChoices(): Promise<ChoiceRecord[]> {
  let stored: ChoiceRecord[] = [];
  try {
    stored = await run('readonly', (store) => store.getAll() as IDBRequest<ChoiceRecord[]>);
    choiceStorage.database = 'ok';
  } catch {
    choiceStorage.database = 'erreur';
  }
  // Choix présents dans la copie de secours mais plus dans la base : on les reprend, et on les réécrit dans la base.
  const { merged } = mergeChoices(stored, readMirror());
  const known = new Set(stored.map((r) => r.key));
  const recovered = merged.filter((r) => !known.has(r.key));
  choiceStorage.recoveredFromMirror = recovered.length;
  for (const r of merged) memory.set(r.key, r);
  for (const r of recovered) {
    try {
      await run('readwrite', (store) => store.put(r));
    } catch {
      // La base reste indisponible : les choix restent en mémoire et dans la copie de secours.
    }
  }
  writeMirror();
  return [...memory.values()];
}

export async function saveChoice(record: ChoiceRecord): Promise<void> {
  memory.set(record.key, record);
  writeMirror();
  try {
    await run('readwrite', (store) => store.put(record));
  } catch {
    choiceStorage.database = 'erreur';
  }
}

/** Plusieurs choix d'un coup, dans une seule écriture (complément des mesures du nouvel œil sur des centaines de choix). */
export async function saveChoices(records: readonly ChoiceRecord[]): Promise<void> {
  if (records.length === 0) return;
  for (const r of records) memory.set(r.key, r);
  writeMirror();
  try {
    const db = await openDb();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORES.choices, 'readwrite');
        const store = tx.objectStore(STORES.choices);
        for (const r of records) store.put(r);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      });
    } finally {
      db.close();
    }
  } catch {
    choiceStorage.database = 'erreur';
  }
}

export async function removeChoice(key: string): Promise<void> {
  memory.delete(key);
  writeMirror();
  try {
    await run('readwrite', (store) => store.delete(key));
  } catch {
    choiceStorage.database = 'erreur';
  }
}

export async function clearChoices(): Promise<void> {
  memory.clear();
  writeMirror();
  try {
    await run('readwrite', (store) => store.clear());
  } catch {
    choiceStorage.database = 'erreur';
  }
}
