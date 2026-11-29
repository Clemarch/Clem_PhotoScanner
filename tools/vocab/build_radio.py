"""Vocabulaire de contexte pour C-RADIO (jalon 9, étape 3, point 82) : les mêmes idées que `build.py`, converties par
la partie « texte » du grand SigLIP 2 (google/siglip2-so400m-patch16-384, Apache-2.0), l'espace dans lequel le
traducteur de C-RADIO range ses empreintes (1152 valeurs).

Lancé de mon côté une fois par changement du vocabulaire, jamais sur l'iPhone. Il faut python avec torch, transformers
et numpy, et le modèle téléchargé dans un dossier :

    python tools/vocab/build_radio.py <dossier du grand SigLIP 2>

Même recette que `build.py` : texte en minuscules, 64 jetons complétés, moyenne normalisée des formulations × gabarits,
puis 8 bits par valeur (codage de `embeddingCodec.ts`).
"""
import base64, os, sys
import numpy as np, torch
from transformers import AutoModel, AutoProcessor

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from concepts import CONCEPTS, TEMPLATES  # noqa: E402

model_dir = sys.argv[1]
model = AutoModel.from_pretrained(model_dir).eval()
proc = AutoProcessor.from_pretrained(model_dir)


def encode(phrases):
    with torch.no_grad():
        e = model.get_text_features(**proc(text=[p.lower() for p in phrases], padding='max_length', max_length=64, return_tensors='pt'))
    e = getattr(e, 'pooler_output', e).numpy()
    return e / np.linalg.norm(e, axis=1, keepdims=True)


def to_int8_base64(v):
    q = np.round(v / np.abs(v).max() * 127).astype(np.int64) & 255
    return base64.b64encode(bytes(q.tolist())).decode()


lines = []
for cid, _label, _family, descs in CONCEPTS:
    v = encode([t.format(d) for d in descs for t in TEMPLATES]).mean(0)
    v = v / np.linalg.norm(v)
    assert v.shape == (1152,), v.shape
    lines.append(f"  ['{cid}', '{to_int8_base64(v)}'],")

out = os.path.join(HERE, '..', '..', 'src', 'engine', 'learning', 'vocabRadio.generated.ts')
with open(out, 'w') as f:
    f.write('// Fichier produit par tools/vocab/build_radio.py (ne pas modifier à la main) : vocabulaire de contexte pour C-RADIO.\n')
    f.write('// Chaque idée : identifiant (mêmes idées, même ordre que vocab.generated.ts), direction du texte dans l\'espace du\n')
    f.write('// grand SigLIP 2 (1152 valeurs sur 8 bits, base64).\n\n')
    f.write('export const VOCAB_RADIO_MODEL = \'siglip2-so400m-patch16-384\';\n\n')
    f.write('export const VOCAB_RADIO: readonly (readonly [id: string, vector: string])[] = [\n')
    f.write('\n'.join(lines) + '\n];\n')
print(len(lines), 'idées ->', os.path.normpath(out))
