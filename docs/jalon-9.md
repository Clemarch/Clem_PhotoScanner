# Jalon 9 : un juge qui apprend, un œil plus puissant

Statut : étape 0 faite et réussie sur l'iPhone le 29/11 (point 78 : Kumo calcul juste en 34 s, 255 Mo ; C-RADIO
calcul juste, 2,3 s par image, 530 Mo). Étape 1 livrée le 29/11 avec l'accord de l'utilisateur (points 79, 79 bis) ; étape 2 le 29/11 (point 80).

## 1. Pourquoi

Tests du 29/11 sur la sauvegarde de 1188 choix (287 poses validées, 716 paires, 11 séances), mesure honnête du Labo
(chaque séance jugée par ce qui a été appris sur les autres) :

| Juge | Justesse |
|---|---|
| Formule actuelle | 64,4 % |
| Réseau de neurones du Labo (meilleur candidat actuel) | 66,1 % |
| Kumo Tabular petit, tout ce que voit le nouvel œil, absolu + relatif à la pose | 68,7 % (+4,1 ; [+0,8 ; +7,5]) |
| Arbres boostés, mêmes colonnes | 68,9 % (meilleur de 210 essais, donc flatté) |
| Examen dans l'ordre du temps (4 dernières séances) | formule 68,7 %, Kumo 72,0 %, arbres 70,7 % |

- Sans les idées de contexte et l'empreinte du nouvel œil, Kumo ≈ formule : la précision vient de ce que l'œil voit.
- Tailles moyenne et grande ≤ petite. Courbe d'apprentissage encore montante (65,2 → 66,6 → 68,3 % pour 3 → 6 → 10
  séances apprises).

## 2. Faisabilité (29/11) : résultats

### Kumo Tabular sur l'iPhone (juge)
| Contrôle | Résultat |
|---|---|
| Conversion ONNX d'un seul tenant | possible, mais 5,5 Go de mémoire de travail (l'astuce mémoire de NVIDIA se perd à la conversion) |
| Découpage en 11 étapes traitées par paquets (64 lignes, 16 colonnes) | résultats identiques à l'original (écart 0) |
| Poids en 8 bits | ~60 Mo au lieu de 115 ; justesse inchangée (68,7 %) |
| Préparation des colonnes | la plus simple (mise à l'échelle + écrêtage doux, une passe) vaut la recette complète de NVIDIA : 68,7 % (recette à 4 passes 68,4 %, à 8 passes 67,3 %) |
| Opérations ONNX | toutes standard (version 18), reconnues par onnxruntime-web 1.30 (déjà figé dans l'app) |
| Dans un navigateur (Chromium, onnxruntime-web 1.30, 1 fil, mémoire plafonnée à 1 Go comme le nouvel œil), préparation écrite en JavaScript | **68,7 % sur les 11 séances**, ~32 s par séance (797 lignes de contexte), 368 Mo de mémoire du moteur |

### C-RADIOv3-B sur l'iPhone (œil)
| Contrôle | Résultat |
|---|---|
| Licence | NVIDIA Open Model License : usage commercial permis, fournir le texte + la notice |
| Taille | 98 M de paramètres ; 8 bits « canal par canal » : 146 Mo (SigLIP 2 actuel : 95 Mo) |
| Ce qu'il donne | résumé (3 maîtres × 768), carte par zones, et l'empreinte dans l'espace du grand SigLIP 2 (traducteur inclus dans le fichier complet de NVIDIA) |
| Le traducteur comprend-il le texte ? | oui : 5 images d'exemple sur 5 reconnues comme par le grand SigLIP 2 ; nos 240 idées recalculées de mon côté se lisent bien (chat → « animal seul », tasse → « restaurant, café ») |
| Taille d'image | une taille fixe (la taille variable ne se convertit pas) : 256 × 256, comme SigLIP ramène l'image à un carré |
| Dans le navigateur (1 fil) | 1,06 s par image à 256 points (SigLIP 2 actuel : 0,86 s), 530 Mo de mémoire du moteur, fidélité 0,996 |

Non vérifiable ici : Safari lui-même (WebKit n'est pas installable dans mon environnement) → premier livrable = banc
d'essai sur l'iPhone (étape 0 ci-dessous).

## 3. Principes (inchangés)

1. Tout reste sur l'iPhone : modèles téléchargés une fois depuis l'adresse de l'app, comme le nouvel œil (point 44).
2. Labo d'abord : un nouveau juge ou un nouvel œil ne décide rien tant que la comparaison honnête ne montre pas +3 points
   sur au moins 300 paires ; la bascule est proposée à l'utilisateur, jamais automatique.
3. Un seul gros calcul à la fois (jamais pendant l'analyse), chaque moteur dans son propre fil, mémoire plafonnée à 1 Go.
4. Réversible : réglage « Juge : formule / Kumo » ; la formule reste le secours.

## 4. Étapes proposées (chacune livrée, testée sur l'iPhone, validée avant la suivante)

**Étape 0 — Banc d'essai sur l'iPhone (petit, sans risque), faite.** Réglages › « Essai des nouveaux moteurs » : télécharge
Kumo et C-RADIO, fait tourner Kumo sur un tableau d'essai et C-RADIO sur une image, affiche temps et réussite. Répond
aux deux inconnues (vitesse réelle, mémoire de Safari) avant tout le reste.

**Étape 1 — Kumo en coulisse, faite (point 79).**
- `public/models/onnx/kumo/` (11 fichiers, ~60 Mo, licence OpenMDW-1.1), téléchargés par `models.ts` (liste,
  SHA-256, reprise).
- Moteur pur `src/engine/learning/kumoTable.ts` : 159 colonnes fixes (note, 18 critères, 6 émotions, 21 traits du
  visage, 16 composantes des idées, 16 de l'empreinte ; absolu et relatif à la pose ; écart à la meilleure, rang,
  taille de la pose) ; ACP recalculée sur l'iPhone à partir des choix ; préparation simple.
- `src/platform/worker/kumo.ts` : les 11 étapes par paquets de 64 lignes (taille fixe), contexte = photos des poses
  validées, plafonné aux 2000 plus récentes ; sessions libérées après usage ; lancé après le nouvel œil.
- Rapport : temps, mémoire, nombre de lignes. Rien de visible ailleurs.

**Étape 2 — Kumo dans le Labo, faite (point 80).** Candidat « Kumo » (mesure honnête par séance, courbe), calculé en arrière-plan et mis
en cache séance par séance (seules les séances nouvelles sont recalculées : ~30 à 60 s chacune).

**Étape 3 — C-RADIO en coulisse, faite (points 81, 82) : il regarde les photos de vos choix, comparé à l'œil actuel
dans le Labo (image entière, et idées lues avec le vocabulaire recalculé) ; audit du 30/11 : pas mieux que l'œil actuel.
Point 84 : C-RADIO devient l'œil de Kumo (mêmes 159 colonnes, mesuré un peu meilleur que SigLIP 2 pour Kumo) ; avis de Kumo dans le tri éclair.** Fil séparé après le nouvel œil, sur les aperçus à 256 points ; empreinte SigLIP 2
(1152) et résumé gardés en 8 bits dans les choix (nouvelle colonne de la sauvegarde, retirée de la copie de secours
légère comme `fclip`) ; vocabulaire recalculé de mon côté avec le grand SigLIP 2 (`tools/vocab`) ; rattrapage des
séances gardées sur l'iPhone ; candidat « Kumo + C-RADIO » dans le Labo (nouvel export de Kumo pour les nouvelles
colonnes, ~2 min de mon côté).

**Étape 4 — Bascule (seulement après preuve et votre accord).** Dans une pose, la note devient la probabilité Kumo ;
vetos (yeux fermés, ratée, bougé), « au moins une par paquet », « Pourquoi ? », « se valent » inchangés. Si C-RADIO
fait mieux que SigLIP 2, SigLIP 2 est retiré (moins de téléchargement et de calcul).

## 5. Problèmes anticipés et parades

| Risque | Parade |
|---|---|
| Mémoire iOS (onglet tué au-delà de ~1,5 Go) | Kumo découpé (368 Mo mesurés) ; C-RADIO 530 Mo ; chacun dans son fil, l'un après l'autre, plafond 1 Go ; reprise existante si iOS ferme l'app |
| Safari ≠ Chromium | Étape 0 sur l'iPhone avant tout ; repli automatique sur la formule si un moteur échoue |
| Lenteur (un seul fil : pas d'isolation d'origine possible sur GitHub Pages) | Une passe de préparation au lieu de 16 ; calcul en arrière-plan ; Labo recalculé séance par séance, mis en cache |
| Résultat qui dépend de la taille des paquets (8 bits « dynamiques ») | Taille de paquet fixe (64) ; à l'étape 1, essai d'une compression qui ne touche que les poids |
| Colonnes figées dans les fichiers ONNX | Jeu de colonnes choisi avant l'export ; tout changement = nouvel export de mon côté |
| Contexte qui grandit (des milliers de choix) | Plafond de 2000 lignes (temps et mémoire ~ proportionnels) |
| Choix anciens sans empreinte, ou sans empreinte C-RADIO | Colonnes vides (Kumo les gère, vérifié) ; rattrapage des séances encore sur l'iPhone |
| Téléchargement (+60 Mo Kumo, +146 Mo C-RADIO) | Reprise, SHA-256, conseil Wi-Fi, jamais pendant une analyse ; stockage persistant déjà demandé (812 Mo utilisés sur 39 Go) |
| Sauvegarde plus lourde (empreinte C-RADIO : ~1,5 Ko par photo) | ~2 Mo pour 1200 photos, compressé ; colonne optionnelle, anciennes sauvegardes toujours lisibles |
| Statistiques d'usage (la bibliothèque Python de Microsoft a tenté d'en envoyer pendant mes tests) | Rien de Python sur l'iPhone ; onnxruntime-web figé en 1.30, test de garde et `check-dist` existants |
| Licences | `LICENCES.txt` complété (OpenMDW-1.1, NVIDIA Open Model License + notice), mention dans Réglages |
| Conversion C-RADIO à taille variable impossible | Taille fixe 256 × 256 |
| Visages (aujourd'hui SigLIP 2 sur chaque visage recadré) | À l'étape 3, mesurer C-RADIO sur les visages ; garder SigLIP 2 pour eux tant que ce n'est pas prouvé |
| Gain réel plus faible sur de nouvelles séances | Le Labo mesure en continu ; aucune bascule sans +3 points sur au moins 300 paires |

## 6. Place dans l'app (pensée dès l'étape 0) : l'app actuelle reste la référence jusqu'à la bascule

Principe : tant que l'utilisateur n'a pas accepté la bascule, rien de visible ne change dans Trier, le tri éclair et
Supprimer ; les nouveaux moteurs ne vivent que dans Réglages et le Labo.

| Étape | Ce que voit l'utilisateur | Où |
|---|---|---|
| 0 | Carte « Essai des nouveaux moteurs » : lancer, résultat, copier, effacer les fichiers | Réglages |
| 1 | Rien de nouveau (Kumo calcule en coulisse après le nouvel œil) ; une ligne de plus dans le rapport | Rapport |
| 2 | Carte « Kumo » dans le Labo, avec sa courbe séance par séance, à côté de la formule et du réseau de neurones | Labo |
| 3 | Téléchargement de C-RADIO annoncé comme celui du nouvel œil (barre dans Réglages) ; carte « Kumo + C-RADIO » dans le Labo | Réglages, Labo |
| 4 | Encadré « Le nouveau juge fait mieux : l'essayer ? » seulement si +3 points sur 300 paires ; réglage « Juge : formule / nouveau juge » | Réglages |

- Même rythme qu'aujourd'hui : un seul gros calcul à la fois, dans l'ordre analyse → nouvel œil → C-RADIO → Kumo ; une
  barre discrète en haut (celle du nouvel œil) dit ce qui tourne ; rien n'empêche de trier pendant ce temps.
- Après la bascule : les étiquettes « Pourquoi ? », les vetos, « au moins une par paquet » restent ; la confiance du tri
  éclair vient de la probabilité du juge ; le Labo garde la formule comme témoin.
- Retour arrière d'un geste (réglage « Juge »), sans rien perdre : les mesures restent calculées pour les deux juges.
- Si l'essai de l'étape 0 échoue sur l'iPhone (mémoire, lenteur) : rien de tout cela n'est fait ; on revoit la taille
  des modèles (Kumo en moins de lignes de contexte, C-RADIO en plus petit) avant d'aller plus loin.
