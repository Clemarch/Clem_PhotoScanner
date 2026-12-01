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

/**
 * Kumo Tabular découpé en 11 étapes (jalon 9, licence OpenMDW-1.1). 2e version (point 86) : largeur du tableau libre
 * (les colonnes sont regroupées par l'app) et petites étapes gardées en pleine précision (la compression 8 bits de
 * toutes les étapes écartait ses avis de ceux de l'original : ressemblance 0,93 ; 0,999 maintenant). La dernière étape,
 * 56 Mo, ne change pas : reprise de l'ancienne version sans être retéléchargée.
 */
const KUMO_FILES: readonly ModelFile[] = [
    { file: 'kumo2/kumo2_embed.onnx', bytes: 47_829, sha256: '93df33c7441f8efd0db2aa4296f632b6d37c22737d1545bddd379e415a57af4c' },
    { file: 'kumo2/kumo2_addy.onnx', bytes: 10_564, sha256: 'ad2da442eefa9cd1036c99c301b3dba8b9320564f9db44a0d3b3d42e6674db68' },
    { file: 'kumo2/kumo2_induce0.onnx', bytes: 747_914, sha256: 'be3210c934429df0f7cf76f57062c1c1a975cbf0bb8e81f232c65f690ee616a9' },
    { file: 'kumo2/kumo2_induce1.onnx', bytes: 747_914, sha256: 'f2eff5b9bd33fd26e133b768f3a0f69d74217ff548726d29f5d93d12f5c28f19' },
    { file: 'kumo2/kumo2_induce2.onnx', bytes: 747_914, sha256: 'cde8dc07d8b0b33353a37e1f8d1e81d17c35436966a6709c33b6e5005bbf83f0' },
    { file: 'kumo2/kumo2_induce3.onnx', bytes: 747_914, sha256: '822ab6718e6d83560f0d20f08c13330e3e07462b5057214841fe20eb1f11c04c' },
    { file: 'kumo2/kumo2_layerh0.onnx', bytes: 1_445_755, sha256: '81fc320f32068c8e8d5e3e28ac68b4461c49b55268b172d6d4fc0ca7bf293f50' },
    { file: 'kumo2/kumo2_layerh1.onnx', bytes: 1_445_755, sha256: '7fa3cd74db9d05714d3f420a6e3e260216bc6cf1a6658cf665d3873a76b5fed7' },
    { file: 'kumo2/kumo2_layerh2.onnx', bytes: 1_445_755, sha256: 'b3652c777bd86516e3f4c4f1a6730df1238d35ce428600a8a1ed19b4642be2e1' },
    { file: 'kumo2/kumo2_layerh3.onnx', bytes: 1_461_435, sha256: 'a700b100a82d3c4204122031d60563cae4e1309f6e52388024d277731968f42a' },
    { file: 'kumo/kumo_head.onnx', bytes: 55_726_848, sha256: '021c07b690c538fd5ff2042533c874a55171d04b997a1edb244c2b3c2fba3b19' },
];

/** Nom du fichier d'une étape de Kumo. */
export const kumoFile = (stage: string): string => (stage === 'head' ? 'kumo/kumo_head.onnx' : `kumo2/kumo2_${stage}.onnx`);

/**
 * Kumo en coulisse (jalon 9, étape 1, point 79) : téléchargé après les modèles du nouvel œil, dans son propre cache ;
 * l'essai des moteurs garde sa copie à part (effaçable sans toucher à celle-ci).
 */
export const KUMO_SET: ModelSet = { cache: 'kumo-v2', family: 'kumo-', files: KUMO_FILES };

/**
 * C-RADIOv3-B (NVIDIA Open Model License), 2e version (point 86) : image de 336 × 336 où la photo entre sans être
 * déformée, trois lectures (façon SigLIP 2, « DINOv2 », zones de l'image), compression qui garde les couches sensibles
 * en pleine précision (ressemblance à l'original 0,99 au lieu de 0,87 à 0,98). Trois morceaux (GitHub refuse plus de 100 Mo).
 */
const CRADIO_FILES: readonly ModelFile[] = [
    { file: 'cradio2/cradio2_336.onnx.part0', bytes: 95_000_000, sha256: '8652e5b40c02a7ebfd95cc344c54f97732427ef4afecbfd9b87853b33f0de3c2' },
    { file: 'cradio2/cradio2_336.onnx.part1', bytes: 95_000_000, sha256: '6f9d18a16dc148fc62e4d8ff068f17c0c3c11e7da29ad4fa5a1da776730b6c9f' },
    { file: 'cradio2/cradio2_336.onnx.part2', bytes: 40_507_705, sha256: '44a9fa5b2da7beb147f94972cfa3a1a201d45f10f7a1554077e8011129f68729' },
];

/** C-RADIO en coulisse (jalon 9, étape 3, point 81) : téléchargé après Kumo, dans son propre cache (230 Mo). */
export const CRADIO_SET: ModelSet = { cache: 'cradio-v2', family: 'cradio-', files: CRADIO_FILES };

/**
 * Essai des nouveaux moteurs (jalon 9, étape 0, point 78) : Kumo Tabular découpé en 11 étapes, C-RADIO en deux
 * morceaux (GitHub refuse les fichiers de plus de 100 Mo), et le corrigé. Téléchargés seulement quand l'utilisateur
 * lance l'essai ; effaçables d'un geste. 207 Mo.
 */
export const ENGINE_TEST_SET: ModelSet = {
  cache: 'essai-moteurs-v2',
  family: 'essai-moteurs-',
  files: [
    ...KUMO_FILES,
    ...CRADIO_FILES,
    { file: 'essai/reference.json', bytes: 12_529, sha256: '89f1c94cef7906eb126092bfe0ed2a15f244cebc3ca69684d4c569573e67d98e' },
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

/** Copie un fichier inchangé (même nom, même empreinte) d'une ancienne version du cache. */
async function reuse(old: readonly string[], cache: Cache, base: string, m: ModelFile): Promise<boolean> {
  for (const name of old) {
    try {
      const hit = await (await caches.open(name)).match(modelUrl(base, m.file));
      if (!hit || Number(hit.headers.get('content-length') ?? '0') !== m.bytes) continue;
      const data = new Uint8Array(await hit.arrayBuffer());
      if (data.length !== m.bytes || (await sha256(data)) !== m.sha256) continue;
      await cache.put(modelUrl(base, m.file), new Response(data, { headers: { 'content-type': 'application/octet-stream', 'content-length': String(m.bytes) } }));
      return true;
    } catch {
      // Ancienne copie illisible : le fichier sera téléchargé.
    }
  }
  return false;
}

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
    // Anciennes versions des modèles : un fichier qui n'a pas changé y est repris (pas retéléchargé, point 86), puis
    // elles sont effacées une fois la nouvelle version complète.
    const old = (await caches.keys()).filter((name) => name.startsWith(set.family) && name !== set.cache);
    const cache = await caches.open(set.cache);
    const base = modelsBase();
    for (const m of set.files) {
      if ((await present(cache, base, m)) || (await reuse(old, cache, base, m))) {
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
  if (done === TOTAL)
    try {
      for (const name of await caches.keys()) if (name.startsWith(set.family) && name !== set.cache) await caches.delete(name);
    } catch {
      // Effacement repris au prochain téléchargement.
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
