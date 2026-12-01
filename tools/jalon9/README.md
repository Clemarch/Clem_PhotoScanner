# Jalon 9, étape 0 : comment les fichiers d'essai ont été fabriqués (de mon côté, jamais sur l'iPhone)

Rien ici ne tourne dans l'app. Ces scripts permettent de refaire `public/models/onnx/essai/`.

1. `staged.py` : le cœur de Kumo Tabular (paquet `structured-data-models`, NVIDIA, licence OpenMDW-1.1) découpé en
   étapes (`Embed`, `AddY`, `Induce`, `LayerH`, `Head`) ; vérifie que le calcul par paquets égale l'original.
2. `export_v2.py` : exporte ces étapes en ONNX (`cap.pkl` : tableau d'exemple pour tracer le calcul, non fourni) (version 18, 159 colonnes fixes) puis les compresse en 8 bits.
3. `export_radio.py` : C-RADIOv3-B (NVIDIA Open Model License) + traducteur vers l'espace du grand SigLIP 2, à une
   taille fixe (`python export_radio.py 256`), puis compression 8 bits canal par canal ; le fichier est coupé en deux
   morceaux de moins de 100 Mo (limite de GitHub) : `cradio_b256.onnx.part0` et `.part1`.
4. `myprep.py` : préparation des colonnes (référence Python de `src/engine/learning/kumoPrep.ts`).
5. `make_reference.py` : tableau et image d'essai (même formule que `src/engine/learning/engineBench.ts`) et réponses
   attendues → `reference.json`.

Attention : le paquet Python `onnxruntime` tente d'envoyer des statistiques d'usage ; à couper (réseau fermé) quand on
lance ces scripts. Rien de cela n'existe dans l'app (onnxruntime-web figé, `tools/check-dist.mjs`).

## Point 86 (01/12) : Kumo à largeur libre, C-RADIO 2

6. `embedg.py` : la lecture des cases de Kumo réécrite pour recevoir des colonnes déjà regroupées (l'app fait le
   regroupement, `groupCells` dans `src/platform/vision/kumoModel.ts`) ; vérifiée égale à l'original (écart 4e-6).
7. `export_kumo2.py` : export des étapes avec un nombre de colonnes libre (`kumo2h` : petites étapes en pleine
   précision ; la dernière, `kumo_head`, reste celle de 8 bits d'origine). Avis à 0,999 de corrélation avec le Kumo
   d'origine, contre 0,93 quand toutes les étapes étaient en 8 bits.
8. `export_radio2.py 336` puis `quant_radio2.py radio2_336.onnx radio2_336_fc2.onnx fc2` : C-RADIO 2, carré de
   336, trois sorties ; couches « fc2 » gardées en pleine précision (ressemblance à l'original ≥ 0,99, contre 0,87 à
   0,98 en 8 bits partout). Puis `split -b 95000000 -d -a 1` en trois morceaux.
9. `make_reference.py <dossier kumo> <fichier C-RADIO 2>` : corrigé de l'essai des moteurs pour ces nouveaux fichiers.
