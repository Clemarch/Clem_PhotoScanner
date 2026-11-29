// Modèles du « nouvel œil » (111 Mo) : téléchargés par l'app elle-même à l'ouverture, une seule fois, avec une
// progression visible, vérifiés (taille et empreinte SHA-256), puis gardés sur l'iPhone (Cache Storage). Ils viennent
// de la même adresse que l'app, jamais d'un autre site. Tant qu'ils ne sont pas là, l'analyse marche sans eux.
// (Ils ne passent plus par la mise à jour de l'app : une mise à jour de 170 Mo échouait ou traînait — audit du 24/11.)

export interface ModelFile {
  file: string;
  bytes: number;
  sha256: string;
}

export const EYE_MODELS: readonly ModelFile[] = [
  { file: 'siglip2_base_int8.onnx', bytes: 94_553_333, sha256: '0dd31785a2713f1113ef2272472165c69d580473dae38d7b47568ac587795e70' },
  { file: 'hsemotion_b0_va.onnx', bytes: 16_049_834, sha256: 'c43e056ad388d4a8dc911832b8291435b2af537f967e5870ebd731574ec7e812' },
];

/** Nom versionné : un modèle changé un jour aura un nouveau cache, l'ancien sera effacé. */
export const MODEL_CACHE = 'nouvel-oeil-v2';
const setTotal = (set: ModelSet): number => set.files.reduce((n, m) => n + m.bytes, 0);

/** Un ensemble de modèles téléchargés ensemble, rangés dans leur propre cache. */
export interface ModelSet {
  cache: string;
  /** Début du nom des anciennes versions de ce cache, effacées au téléchargement. */
  family: string;
  files: readonly ModelFile[];
}

export const EYE_SET: ModelSet = { cache: MODEL_CACHE, family: 'nouvel-oeil-', files: EYE_MODELS };

/** Kumo Tabular découpé en 11 étapes (jalon 9, licence OpenMDW-1.1), 60 Mo. */
const KUMO_FILES: readonly ModelFile[] = [
    { file: 'kumo/kumo_embed.onnx', bytes: 428_333, sha256: 'bd64e962c88c9350f86da86a6d8f2c49714d150c48fea53d19b00507cdcc6f44' },
    { file: 'kumo/kumo_addy.onnx', bytes: 10_545, sha256: '001f7f8dcd87eb8ed3c5b34a0cad0acabcf2cc243b3036e592429ab755906c7f' },
    { file: 'kumo/kumo_induce0.onnx', bytes: 498_300, sha256: 'e8cead1414095e1cf0c0b1026426a3372bc898c39d2099d01c0e4d7c9f4c6e29' },
    { file: 'kumo/kumo_induce1.onnx', bytes: 498_300, sha256: '31efb417103205214469ae4f16343398a58be1d7bc74ac639316e035192b46fe' },
    { file: 'kumo/kumo_induce2.onnx', bytes: 498_300, sha256: '5a72140b23641ae3b3ec464499368365aff0523c786ae7b25f3fc2d204fdb4b1' },
    { file: 'kumo/kumo_induce3.onnx', bytes: 498_300, sha256: '3491c60cb7fa36caaf35e17040fddeacfd6bd157ab943ae79102a229afe87368' },
    { file: 'kumo/kumo_layerh0.onnx', bytes: 920_913, sha256: '66eb6bc65a70e100a34ef984c151ab449f444534bfa026decdff9434165ee8a6' },
    { file: 'kumo/kumo_layerh1.onnx', bytes: 920_913, sha256: '8db82d73c17cfb811cc3a736a3a8b66ff474a157a26aea3817bb77e776415849' },
    { file: 'kumo/kumo_layerh2.onnx', bytes: 920_913, sha256: '05e7ab865b7875a07125db9554e4226ebabc2a26872ed018e52e91dbdc7137a1' },
    { file: 'kumo/kumo_layerh3.onnx', bytes: 919_743, sha256: 'f626312f66dd43b51b1d951ec1794ba33805f5a60200605e054582c5230b75a6' },
    { file: 'kumo/kumo_head.onnx', bytes: 55_726_848, sha256: '021c07b690c538fd5ff2042533c874a55171d04b997a1edb244c2b3c2fba3b19' },
];

/**
 * Kumo en coulisse (jalon 9, étape 1, point 79) : téléchargé après les modèles du nouvel œil, dans son propre cache ;
 * l'essai des moteurs garde sa copie à part (effaçable sans toucher à celle-ci).
 */
export const KUMO_SET: ModelSet = { cache: 'kumo-v1', family: 'kumo-', files: KUMO_FILES };

/** C-RADIOv3-B (NVIDIA Open Model License), image de 256 × 256, en deux morceaux (GitHub refuse plus de 100 Mo). */
const CRADIO_FILES: readonly ModelFile[] = [
    { file: 'cradio/cradio_b256.onnx.part0', bytes: 75_000_000, sha256: 'f4e615307b4bc66f005102622320d6ec6edcd3027e70e6101a909f6e993fff2c' },
    { file: 'cradio/cradio_b256.onnx.part1', bytes: 70_595_764, sha256: '3b80ac9fd1e72afd026add0e14d89a3b1c12d0d82ec3c1adb1a60dbf5b7332db' },
];

/** C-RADIO en coulisse (jalon 9, étape 3, point 81) : téléchargé après Kumo, dans son propre cache (146 Mo). */
export const CRADIO_SET: ModelSet = { cache: 'cradio-v1', family: 'cradio-', files: CRADIO_FILES };

/**
 * Essai des nouveaux moteurs (jalon 9, étape 0, point 78) : Kumo Tabular découpé en 11 étapes, C-RADIO en deux
 * morceaux (GitHub refuse les fichiers de plus de 100 Mo), et le corrigé. Téléchargés seulement quand l'utilisateur
 * lance l'essai ; effaçables d'un geste. 207 Mo.
 */
export const ENGINE_TEST_SET: ModelSet = {
  cache: 'essai-moteurs-v1',
  family: 'essai-moteurs-',
  files: [
    ...KUMO_FILES,
    ...CRADIO_FILES,
    { file: 'essai/reference.json', bytes: 12_551, sha256: 'b37d5d10ad4165eca60c9e993f9ec4cd92031420fa7668cde811e16b9eb798e2' },
  ],
};

export const modelUrl = (base: string, file: string): string => new URL(file, base).href;
export const modelsBase = (): string => new URL('./models/onnx/', document.baseURI).href;

export interface ModelsState {
  ready: boolean;
  /** Octets déjà présents ou téléchargés, et total. */
  done: number;
  total: number;
  /** Dernière erreur de téléchargement (connexion coupée…), ou null. */
  error: string | null;
}

async function present(cache: Cache, base: string, m: ModelFile): Promise<boolean> {
  const hit = await cache.match(modelUrl(base, m.file));
  return !!hit && Number(hit.headers.get('content-length') ?? '0') === m.bytes;
}

async function sha256(data: Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** Erreur qu'un nouvel essai ne corrigerait pas (fichier abîmé, stockage plein) : inutile de retélécharger 95 Mo. */
class FinalError extends Error {}

/** État actuel, sans rien télécharger. Ne lève jamais d'erreur : un stockage inaccessible est rendu comme une erreur. */
export async function modelsState(set: ModelSet = EYE_SET): Promise<ModelsState> {
  const TOTAL = setTotal(set);
  if (typeof caches === 'undefined') return { ready: false, done: 0, total: TOTAL, error: 'stockage indisponible' };
  try {
    const cache = await caches.open(set.cache);
    const base = modelsBase();
    let done = 0;
    for (const m of set.files) if (await present(cache, base, m)) done += m.bytes;
    return { ready: done === TOTAL, done, total: TOTAL, error: null };
  } catch (e) {
    return { ready: false, done: 0, total: TOTAL, error: message(e) };
  }
}

/**
 * Télécharge les modèles manquants, un par un, avec la progression ; 3 essais par fichier en cas de coupure. Chaque
 * fichier n'est gardé que s'il est complet et intact (empreinte vérifiée). Renvoie l'état final, sans jamais lever
 * d'erreur. `signal` : arrêt voulu par l'app (une analyse commence) ; rien n'est alors affiché comme une erreur.
 */
export async function ensureModels(onProgress: (state: ModelsState) => void, signal?: AbortSignal, set: ModelSet = EYE_SET): Promise<ModelsState> {
  const TOTAL = setTotal(set);
  if (typeof caches === 'undefined') return { ready: false, done: 0, total: TOTAL, error: 'stockage indisponible' };
  let done = 0;
  let error: string | null = null;
  try {
    // Anciennes versions des modèles : effacées.
    for (const name of await caches.keys()) if (name.startsWith(set.family) && name !== set.cache) await caches.delete(name);
    const cache = await caches.open(set.cache);
    const base = modelsBase();
    for (const m of set.files) {
      if (await present(cache, base, m)) {
        done += m.bytes;
        onProgress({ ready: done === TOTAL, done, total: TOTAL, error });
        continue;
      }
      let ok = false;
      let retry = true;
      for (let attempt = 0; attempt < 3 && !ok && retry && !signal?.aborted; attempt++) {
        try {
          // Seule exception à la règle « aucun appel réseau » : les modèles, depuis l'adresse de l'app elle-même.
          // eslint-disable-next-line no-restricted-globals -- téléchargement des modèles du nouvel œil (même adresse que l'app)
          const response = await fetch(modelUrl(base, m.file), { cache: 'no-store', signal });
          if (!response.ok || !response.body) throw new Error(`réponse ${response.status}`);
          const reader = response.body.getReader();
          // Mémoire iOS : un seul tampon de la taille du fichier, rempli au fur et à mesure.
          const data = new Uint8Array(m.bytes);
          let got = 0;
          let shownPct = -1;
          for (;;) {
            const { done: end, value } = await reader.read();
            if (end) break;
            if (got + value.byteLength > m.bytes) {
              void reader.cancel();
              throw new FinalError(`fichier trop long (plus de ${m.bytes} octets)`);
            }
            data.set(value, got);
            got += value.byteLength;
            // Progression affichée seulement quand le pourcentage change (une centaine de fois en tout) : chaque mise à
            // jour redessine toute l'app, y compris pendant le tri.
            const pct = Math.floor(((done + got) / TOTAL) * 100);
            if (pct !== shownPct) {
              shownPct = pct;
              onProgress({ ready: false, done: done + got, total: TOTAL, error: null });
            }
          }
          if (got !== m.bytes) throw new Error(`fichier incomplet (${got} octets sur ${m.bytes})`);
          if ((await sha256(data)) !== m.sha256) throw new FinalError('fichier abîmé (empreinte différente)');
          try {
            await cache.put(
              modelUrl(base, m.file),
              new Response(data, { headers: { 'content-type': 'application/octet-stream', 'content-length': String(m.bytes) } }),
            );
          } catch (e) {
            throw new FinalError(`stockage : ${message(e)}`);
          }
          ok = true;
          done += m.bytes;
          error = null;
        } catch (e) {
          error = message(e);
          if (e instanceof FinalError) retry = false;
        }
      }
      if (signal?.aborted) break;
      onProgress({ ready: false, done, total: TOTAL, error });
      if (!ok) break;
    }
  } catch (e) {
    error = message(e);
  }
  const state = { ready: done === TOTAL, done, total: TOTAL, error: done === TOTAL ? null : error };
  // Arrêt voulu (analyse en cours) : pas d'erreur affichée, le téléchargement reprendra après l'analyse.
  if (!signal?.aborted) onProgress(state);
  return state;
}

/** Octets d'un modèle gardé sur l'iPhone (utilisable dans un fil séparé), ou null s'il manque. */
export async function readModel(base: string, file: string, cacheName: string = MODEL_CACHE): Promise<Uint8Array | null> {
  if (typeof caches === 'undefined') return null;
  const hit = await (await caches.open(cacheName)).match(modelUrl(base, file));
  return hit ? new Uint8Array(await hit.arrayBuffer()) : null;
}

/** Efface un ensemble de modèles de l'iPhone (essai terminé : 207 Mo rendus). */
export async function deleteModelSet(set: ModelSet): Promise<void> {
  if (typeof caches === 'undefined') return;
  for (const name of await caches.keys()) if (name.startsWith(set.family)) await caches.delete(name);
}
