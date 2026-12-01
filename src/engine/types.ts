// Types du moteur. Aucun accès au navigateur ici : ce dossier doit rester réutilisable (Expo, PC).

/** Une photo aujourd'hui, une vidéo plus tard. */
export type MediaKind = 'photo' | 'video';

export type MediaFormat = 'HEIC' | 'JPEG' | 'PNG' | 'DNG' | 'RAW' | 'VIDEO' | 'AUTRE';

/** D'où vient la date utilisée : des métadonnées de la photo (fiable), du fichier (douteux), ou nulle part. */
export type DateSource = 'exif' | 'fichier' | 'absente';

/** Rectangle en proportions de l'image (0 = bord gauche ou haut, 1 = bord droit ou bas). */
export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Couleur moyenne d'une zone, composantes entre 0 et 255. */
export type Rgb = readonly [number, number, number];

/** Objet ou personne repéré par le détecteur d'objets. */
export interface DetectedObject {
  /** Nom anglais de la catégorie (« person », « bottle »…). */
  label: string;
  score: number;
  box: Box;
}

/** Ce que le détecteur de visages fournit, brut, pour un visage. */
export interface FaceObservation {
  box: Box;
  /** Mesures d'expression entre 0 et 1 (clignement, sourire, direction des yeux…). */
  blendshapes: Readonly<Record<string, number>>;
  /** Matrice 4 x 4 (par colonnes) donnant l'orientation de la tête, si disponible. */
  matrix: readonly number[] | null;
}

/** Mesures d'un visage, toutes entre 0 (mauvais) et 1 (bon) sauf mention contraire. */
/** Émotions d'un visage (modèle HSEmotion) : probabilités de Colère, Mépris, Dégoût, Peur, Joie, Neutre, Tristesse,
 *  Surprise ; valence (négatif → positif, environ -1 à 1) et éveil. */
export interface FaceEmotion {
  probs: number[];
  valence: number;
  arousal: number;
}

export interface FaceMetrics {
  box: Box;
  /** Part de l'image occupée par le visage. */
  areaRatio: number;
  eyesOpen: number;
  gaze: number;
  expression: number;
  smile: number;
  /** Netteté brute mesurée dans la boîte du visage (ne se compare qu'à l'intérieur d'un paquet). */
  sharpness: number;
  /** Le visage touche le bord de l'image. */
  cut: boolean;
  /** Rotation de la tête en degrés : gauche-droite, puis haut-bas. */
  yawDeg: number;
  pitchDeg: number;
  /** Écart (degrés) entre la direction de la tête et la direction de l'objectif : horizontal, puis vertical. */
  offAxisHDeg: number;
  offAxisVDeg: number;
  /** Direction des yeux dans la tête, entre -1 et 1 : horizontale, puis verticale. */
  eyeH: number;
  eyeV: number;
  /** Bouche ouverte sans sourire (en train de parler), et moue, entre 0 et 1. */
  talking: number;
  pout: number;
  /** Couleur moyenne du haut (yeux) et du bas (bouche, menton) du visage, si mesurée.
   *  Sert à repérer un objet devant le visage, par comparaison avec la même personne sur les autres photos. */
  upperColor: Rgb | null;
  lowerColor: Rgb | null;
  /** Couleur moyenne juste sous le visage (cou, buste) : un objet tenu devant la personne la change. */
  bodyColor: Rgb | null;
  /** Émotions mesurées par le « nouvel œil » (HSEmotion), en coulisse ; absent si non calculé. */
  emotion?: FaceEmotion | null;
  /** Empreinte SigLIP 2 du visage recadré (tête et épaules), normalisée (jalon 8, point 63) ; absente si non calculée. */
  clip?: number[] | null;
}

/** Mesures tirées de la silhouette des personnes (modèle de segmentation : fond, cheveux, peau du corps,
 *  peau du visage, vêtements, accessoires). */
export interface SegmentationMetrics {
  /** Part des bandes de bord (bas, gauche, droite) couverte par de la peau du corps : main, bras ou jambe coupés. */
  edgeBodySkin: number;
  /** Pour chaque visage de `faces` (même ordre) : part de sa boîte couverte par de la peau du visage
   *  (baisse quand un objet ou une main passe devant). */
  faceSkin: (number | null)[];
}

/** Catégorie de scène ou d'objet reconnue par le modèle de classement (catégories ImageNet). */
export interface SceneLabel {
  index: number;
  name: string;
  score: number;
}

/** Exposition d'une image : parts de pixels brûlés (blanc pur) et bouchés (noir pur), luminosité moyenne (0 à 255). */
export interface Exposure {
  highlights: number;
  shadows: number;
  mean: number;
}

/** Couleurs et contraste d'une image (mesurés sur l'image réduite). */
export interface ColorStats {
  /** Saturation moyenne, entre 0 et 1. */
  saturation: number;
  /** Vivacité des couleurs (mesure de Hasler et Süsstrunk), environ 0 (gris) à 1 (très vives). */
  colorfulness: number;
  /** Part des pixels orange ou jaune saturés, entre 0 et 1, et leur intensité moyenne (saturation × luminosité). */
  warmFraction: number;
  warmStrength: number;
  /** Contraste : écart type de la luminosité, ramené entre 0 et 1. */
  contrast: number;
  /** Luminosité moyenne, entre 0 et 1. */
  mean: number;
}

export interface MediaItem {
  id: string;
  kind: MediaKind;
  fileName: string;
  format: MediaFormat;
  /** Les RAW sont mis de côté (traités dans Lightroom). */
  isRaw: boolean;
  sizeBytes: number;
  /** Date de prise de vue en millisecondes, ou null si inconnue. */
  capturedAt: number | null;
  /** Instant absolu de la prise de vue (fuseau horaire de l'appareil photo pris en compte), en millisecondes ; sert à
   *  retrouver la photo dans Photos depuis le raccourci. Égal à `capturedAt` si le fuseau est inconnu. */
  instant?: number | null;
  dateSource: DateSource;
  /** Largeur et hauteur d'origine, si connues. */
  width: number | null;
  height: number | null;
  /** Orientation EXIF (1 à 8), si connue. */
  orientation: number | null;
  /** Format à l'écran, d'après l'image décodée (déjà tournée) : vrai si paysage. Absent des séances d'avant le 24/11. */
  landscape?: boolean;
  /** Focale de l'objectif en « équivalent 35 mm » (23 pour la caméra selfie, 24 pour la principale…), si connue. */
  focal35: number | null;
  /** Netteté globale (plus grand = plus net). Ne se compare qu'entre photos d'un même paquet. */
  sharpness: number | null;
  /** Visages trouvés ; null si la recherche de visages n'a pas pu tourner. */
  faces: FaceMetrics[] | null;
  /** Objets et personnes repérés ; null si la détection n'a pas pu tourner. */
  objects: DetectedObject[] | null;
  /** Inclinaison des grandes lignes droites de l'image (horizon, bâtiments), en degrés,
   *  et force de cette mesure entre 0 (aucune ligne nette) et 1. */
  tiltDeg: number | null;
  tiltStrength: number | null;
  /** Flou de bougé (point 67) : alignement des contours et direction des traînées ; absent pour les anciennes séances. */
  motion?: { coherence: number; local: number; angleDeg: number } | null;
  /** Exposition mesurée sur l'image réduite ; null si non mesurée. */
  exposure: Exposure | null;
  /** Couleurs et contraste ; null si non mesurés. */
  color: ColorStats | null;
  /** Empreinte de l'image : vignette de 8 x 8 pixels en couleur (192 nombres de 0 à 255), pour comparer les poses. */
  signature: number[] | null;
  /** Silhouette des personnes ; null si non analysée. */
  segmentation: SegmentationMetrics | null;
  /** Empreinte fine de l'image (modèle d'empreinte, vecteur normalisé) ; null si non calculée. */
  embedding: number[] | null;
  /** Empreinte CLIP (« nouvel œil », en coulisse), normalisée ; absente si non calculée. */
  clip?: number[] | null;
  /** Version du passage du nouvel œil (`config.ranker.eyeVersion`) : 2 = visages regardés un par un (point 63). */
  eyeV?: number;
  /** Empreinte C-RADIO (point 84), déjà codée sur 8 bits comme dans les choix ; absente si C-RADIO n'a pas regardé la photo. */
  rclip?: string;
  /** C-RADIO, 2e version (point 86) : part « DINOv2 » de l'image entière (8 bits, base64). */
  rdino?: string;
  /** C-RADIO, 2e version : vue de chaque visage principal, du plus grand au plus petit (8 bits, base64). */
  rface?: string[];
  /** Catégories de scène les plus probables ; null si non classée. */
  labels: SceneLabel[] | null;
  /** Part de l'image envahie depuis les bords par une zone sombre et uniforme (hublot, doigt), entre 0 et 1. */
  obstruction: number | null;
  /** Prise par un appareil photo (marque ou focale dans les métadonnées) ; false pour une capture d'écran ou une image
   *  enregistrée ; null si inconnu. */
  camera: boolean | null;
  /** Mains et gestes repérés ; null si non analysés. */
  hands: HandGesture[] | null;
}

/** Une main repérée et son geste (noms du modèle : Victory, Thumb_Up, ILoveYou, Open_Palm, None…). */
export interface HandGesture {
  gesture: string;
  score: number;
  box: Box;
}

/** Pourquoi un fichier est mis de côté, sans analyse ni proposition de suppression. */
export type AsideKind = 'raw' | 'video' | 'capture' | 'document';

/** Type de photo, décidé pour un paquet entier. */
export type SceneType = 'selfie' | 'portrait' | 'groupe' | 'coucher' | 'paysage' | 'nourriture' | 'animal' | 'document';

export interface PoseGroup {
  id: string;
  /** Lettre affichée (A, B, C…). */
  label: string;
  items: MediaItem[];
}

export type DecisionCode =
  | 'meilleure'
  | 'aussi-bonne'
  | 'seule'
  | 'minimum'
  | 'trop-proche'
  | 'moins-bonne'
  | 'plafond'
  | 'veto'
  | 'ratee'
  | 'a-verifier'
  | 'differente'
  /** Presque aussi bonne et un peu différente : proposée à la suppression, à repêcher d'un toucher (25/11). */
  | 'presque'
  /** Ancien code (point 56, retiré au point 57) : n'est plus produit, gardé pour relire les anciennes séances. */
  | 'grande-serie';

export interface Decision {
  keep: boolean;
  code: DecisionCode;
  /** Photo de référence (« trop proche de la n° 4 », « moins bonne que la n° 3 »). */
  refId?: string;
  /** Photos gardées à sa place, mieux notées (pour expliquer un refus par comparaison). */
  keptIds?: string[];
  /** Groupe de pose de la photo. */
  pose: string;
  /** Presque aussi bonne que la meilleure : l'utilisateur tranche (gardée tant qu'il n'a rien dit). */
  review?: boolean;
  /** Ce qui distingue cette photo de celles déjà gardées dans sa pose (photo gardée en plus de la meilleure). */
  differences?: DifferenceKind[];
}

/** Ce qui peut distinguer deux photos d'une même pose. */
export type DifferenceKind = 'tete' | 'expression' | 'regard' | 'geste' | 'personnes' | 'cadrage';

/** Critères dont l'importance s'ajuste aux choix de l'utilisateur. Valeurs entre 0 et 1, relatives au paquet. */
export const FEATURE_NAMES = [
  'expression',
  'sourire',
  'pose',
  'regard',
  'netteteVisage',
  'masquage',
  'devant',
  'arrierePlan',
  'objets',
  'penchee',
  'membres',
  'bords',
  'couleurs',
  'chaud',
  'contraste',
  'equilibre',
  'nettete',
  'geste',
] as const;
export type FeatureName = (typeof FEATURE_NAMES)[number];
export type Features = Record<FeatureName, number>;
export type LearnedWeights = Partial<Record<FeatureName, number>>;

/** Choix de l'utilisateur sur une photo, tel qu'il est enregistré sur l'appareil (jamais l'image). */
export interface ChoiceRecord {
  /** Identifiant stable de la photo : nom de fichier et date de prise de vue. */
  key: string;
  /** Paquet dans lequel le choix a été fait (date de début du paquet). */
  packKey: string;
  choice: 'garder' | 'supprimer';
  features: Features;
  baseScore: number;
  at: number;
  /** Commentaire de l'utilisateur sur ce choix (facultatif), repris dans le rapport de diagnostic. */
  comment?: string;
  /** Version des critères au moment du choix (`FEATURES_VERSION`) ; absente pour les choix d'avant le 18/11.
   *  Permet plus tard d'écarter ou de recalculer des choix dont les critères ont changé de sens. */
  v?: number;
  /** Empreinte de l'image (8 bits par valeur, base64), pour apprendre les goûts sur le contenu de l'image.
   *  Absente pour les choix d'avant le 19/11. */
  embedding?: string;
  /** Accord silencieux (utilisateur, 19/11 : « quand je clique pas c'est que je suis d'accord ») : la photo est partie
   *  à la suppression, ou est restée, sans que l'utilisateur touche à la décision de l'app. */
  implicit?: boolean;
  /** Choix fait en validant toute une pose dans le tri éclair (21/11) : exemple complet et non biaisé. */
  via?: 'pose';
  /** Proposition de l'app au moment du choix : mesure honnête de sa justesse. */
  app?: 'garder' | 'supprimer';
  /** « Nouvel œil » (21/11) : empreinte CLIP (8 bits, base64) et résumé des émotions des visages (`emotionSummary`). */
  clip?: string;
  emo?: number[];
  /** Empreintes SigLIP 2 des visages principaux recadrés (8 bits, base64), les plus grands d'abord (point 63). */
  fclip?: string[];
  /** C-RADIO (jalon 9, étape 3, point 81) : empreinte de l'image dans l'espace du grand SigLIP 2 (1152 valeurs, 8 bits,
   *  base64), en essai. */
  rclip?: string;
  /** Fiche des défauts vus par la formule (point 86, `learning/defects.ts`) : entiers 0-1000, -1 si absent. */
  dfx?: number[];
  /** C-RADIO, 2e version (point 86) : ce que sa part « DINOv2 » voit de l'image entière (768 valeurs, 8 bits, base64). */
  rdino?: string;
  /** C-RADIO, 2e version : sa vue de chaque visage principal (zones de l'image sous le visage, du plus grand au plus petit). */
  rface?: string[];
  /** Chance d'être gardée donnée par Kumo au moment du choix (0-1), s'il avait donné son avis. */
  kumo?: number;
}

/** À augmenter quand le sens d'un critère change (pas quand on en ajoute un : il vaut alors 0,5 dans les anciens). */
export const FEATURES_VERSION = 2;

export interface Pack {
  id: string;
  items: MediaItem[];
  startAt: number | null;
  endAt: number | null;
}

export interface DayGrouping {
  /** Paquets datés, dans l'ordre chronologique. */
  packs: Pack[];
  /** Photos dont la date est inconnue : impossible de les ranger dans un paquet. */
  undated: MediaItem[];
  /** RAW et vidéos, mis de côté en V1. */
  setAside: MediaItem[];
  /** Numéro de chaque photo dans la journée (1 = la première), comme dans l'app Photos. */
  dayIndex: Map<string, number>;
}

export type ReasonCode =
  | 'yeux-fermes'
  | 'yeux-plisses'
  | 'visage-coupe'
  | 'visage-cache'
  | 'visage-masque'
  | 'membre-coupe'
  | 'bords-masques'
  | 'tres-floue'
  | 'bouge'
  | 'devant'
  | 'visage-sombre'
  | 'surexposee'
  | 'sous-exposee'
  | 'aucun-visage'
  | 'visage-non-analyse'
  | 'parle'
  | 'pose'
  | 'geste'
  | 'regard-ailleurs'
  | 'erreur-probable'
  | 'couleurs-vives'
  | 'couleurs-ternes'
  | 'equilibree'
  | 'arriere-plan'
  | 'objet'
  | 'horizon'
  | 'visage-flou'
  | 'moins-nette'
  | 'sourire'
  | 'plus-nette';

export interface Reason {
  code: ReasonCode;
  /** 'veto' écarte la photo, 'moins' la pénalise, 'plus' joue en sa faveur. */
  tone: 'veto' | 'moins' | 'plus';
  /** Pour 'visage-cache' : visages visibles et visages attendus. */
  count?: number;
  expected?: number;
  /** Pour 'moins-nette' : la photo de référence. */
  refId?: string;
  /** Pour 'objet' : noms (anglais) des objets ; pour 'horizon' : l'inclinaison en degrés. */
  labels?: string[];
  degrees?: number;
}

export interface PhotoScore {
  id: string;
  /** Photo probablement prise par erreur (pas de sujet, très floue et très penchée). */
  accidental?: boolean;
  /** Note entre 0 et 1, relative au paquet. */
  score: number;
  /** 1 = la meilleure du paquet. */
  rank: number;
  vetoed: boolean;
  reasons: Reason[];
  /** Visages principaux visibles, et nombre attendu d'après le reste du paquet. */
  faceCount: number;
  expectedFaces: number;
  /** Détail de la note : visages (null s'il n'y en a pas), technique, et multiplicateurs de pénalité. */
  faceScore: number | null;
  technique: number;
  /** Mesures de contenu, pour le rapport de diagnostic. */
  background: number;
  distraction: number;
  /** Visage le plus masqué de la photo, entre 0 et 1. */
  occlusion: number;
  /** Objet devant la personne la plus concernée, entre 0 et 1. */
  front: number;
  /** Luminosité du visage le plus sombre, rapportée à la même personne sur les autres photos (1 = habituelle). */
  faceBrightness: number;
  /** Note avant l'ajustement appris des choix de l'utilisateur. */
  baseScore: number;
  /** Ajustement appris (positif : la photo ressemble à celles que l'utilisateur garde). */
  learned: number;
  /** Mesures relatives au paquet, utilisées pour l'apprentissage. */
  features: Features;
  /** Photo ratée en elle-même (défaut rédhibitoire ou très floue) : elle peut être supprimée même si c'est la seule. */
  failed: boolean;
  /** Peau du corps au bord en plus de la photo du groupe qui en a le moins, et bords masqués en plus de la plus dégagée. */
  extraEdgeSkin: number;
  extraObstruction: number;
}
