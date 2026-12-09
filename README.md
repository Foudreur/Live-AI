# IA Live

Une petite fenêtre flottante pour Mac. Elle :

- **ne se voit pas quand tu partages ton écran** (Zoom, Google Meet, Teams, enregistrements…) ;
- **écoute la visio** (le son du Mac, et ton micro si tu veux) et **transcrit en local** avec Whisper ;
- **détecte les questions** et demande la réponse à **Claude avec ton abonnement** (Pro ou Max), **sans clé API** ;
- affiche la réponse en direct, en quelques puces faciles à lire.

---

## 1. Installation sur le Mac (une seule fois)

Il te faut macOS 13 ou plus récent (14+ recommandé) et un abonnement Claude Pro ou Max.

1. **Installe Node.js** (version 20 ou plus) depuis https://nodejs.org (bouton LTS).
2. **Copie le dossier `IA Live`** sur le Mac, **sans** le dossier `node_modules`.
3. Ouvre le **Terminal** dans ce dossier, puis lance :

   ```bash
   npm install
   ```

4. **Connecte ton compte Claude** (c'est ce qui remplace la clé API) :

   ```bash
   npm run login
   ```

   Dans la session Claude qui s'ouvre, tape `/login`, choisis la connexion avec ton **compte Claude (abonnement Pro/Max)** — pas la Console/API —, valide dans le navigateur, puis tape `/exit`.
   Si tu as déjà Claude Code installé et connecté sur ce Mac, tu peux sauter cette étape : la connexion est partagée.

5. **Lance l'app :**

   ```bash
   npm start
   ```

6. **Autorisations macOS** (à la première utilisation) : dans **Réglages Système › Confidentialité et sécurité**, autorise l'app (en mode `npm start`, c'est « Electron » ou ton Terminal qui apparaît) dans :
   - **Micro** ;
   - **Enregistrement de l'écran et audio système** (sert à capter le son de la visio et à analyser l'écran).

   Ensuite, quitte et relance l'app.

Au premier lancement, le modèle de transcription (≈ 500 Mo pour Whisper small) est téléchargé une seule fois. L'avancement s'affiche dans la barre de l'overlay.

### Faire une vraie app `.app` (facultatif)

```bash
npm run build:mac
```

Le `.dmg` est créé dans `dist/`. L'app n'est pas signée : au premier lancement, fais clic droit › **Ouvrir**. Pense à refaire les autorisations micro / enregistrement de l'écran pour « IA Live ».

---

## 2. Utilisation

| Raccourci | Action |
|---|---|
| **⌃⌥L** (Control + Option + L) | Démarrer / arrêter l'écoute |
| **⌃⌥↩** | Répondre maintenant à ce qui vient d'être dit |
| **⌃⌥S** | Analyser l'écran (exercice de code, question écrite, schéma…) |
| **⌃⌥T** | Taper une question au clavier |
| **⌃⌥Espace** | Afficher / masquer l'overlay |
| **⌃⌥ ← ↑ → ↓** | Déplacer l'overlay |
| **⌃⌥⇧ ↑ / ↓** | Faire défiler la réponse |
| **⌃⌥R** | Nouvelle conversation (efface tout) |
| **⌃⌥,** | Réglages |

Les raccourcis utilisent **Control + Option** pour ne pas entrer en conflit avec Zoom, Meet, Teams ou un éditeur de code en ligne.

Par défaut, la **réponse automatique** est activée : dès que l'interlocuteur finit une phrase qui ressemble à une question, Claude répond. Tu peux la désactiver dans les réglages et n'utiliser que **⌃⌥↩**.

L'overlay **ne prend jamais le focus** : tu peux continuer à cliquer et taper dans ta visio. Il n'a pas d'icône dans le Dock ; un petit **◉** dans la barre des menus permet de le retrouver ou de quitter.

### Conseils

- Dans **Réglages › Contexte pour Claude**, colle **ton CV** et **l'offre** : les réponses seront personnalisées (« Dans mon poste chez X, j'ai… »).
- **Sonnet + réflexion faible** est le meilleur compromis vitesse/qualité (premiers mots en ~1 s). Passe en **Opus** pour des questions techniques difficiles.
- Si tu es **au casque**, garde la source « Son de la visio » : c'est elle qui entend l'interlocuteur. Choisis « Son de la visio + mon micro » si tu veux que Claude sache aussi ce que tu as répondu.

---

## 3. Vérifier l'invisibilité (à faire avant un vrai entretien)

1. Lance une réunion test sur Zoom/Meet/Teams avec un 2ᵉ appareil (ou ton téléphone).
2. Partage **tout ton écran**.
3. Vérifie sur le 2ᵉ appareil que l'overlay **n'apparaît pas**.

L'app utilise la protection système de macOS (`NSWindowSharingNone`) qui exclut la fenêtre des captures. Elle fonctionne avec les outils de visio courants, mais **macOS ou un logiciel de visio peut changer ce comportement à une mise à jour** : refais ce test régulièrement.

---

## 4. Si le son de la visio n'est pas capté

La capture du son système passe par ScreenCaptureKit. Si rien n'est transcrit :

1. Vérifie l'autorisation **Enregistrement de l'écran et audio système**, puis relance l'app.
2. Solution de secours fiable : installe **BlackHole 2ch** (https://existential.audio/blackhole/), crée dans **Configuration audio et MIDI** un **périphérique à sorties multiples** (tes haut-parleurs/casque + BlackHole), choisis-le comme sortie du Mac, puis dans les réglages d'IA Live : Source = **Périphérique d'entrée**, Périphérique = **BlackHole 2ch**.

---

## 5. Problèmes fréquents

| Message | Solution |
|---|---|
| « Claude n'est pas connecté » | Refais `npm run login` puis `/login`. |
| « Limite d'utilisation atteinte » | Limite de ton abonnement Claude ; patiente ou passe sur Haiku. |
| La transcription invente des phrases | Monte la « Sensibilité » (ex. `0.02`) dans les réglages. |
| La transcription est lente | Choisis « Whisper base » dans les réglages. |

Test rapide hors interface (connexion Claude + Whisper) :

```bash
node scripts/selftest.js
```

---

## Tester et publier pour Mac depuis Windows (GitHub Actions)

Le fichier `.github/workflows/macos.yml` fait tourner l'app sur de **vrais Mac** (Apple Silicon et Intel) chez GitHub, à chaque push :

1. installe les dépendances macOS et vérifie les modules natifs (Claude, onnxruntime) ;
2. lance un **autotest** (`IA_LIVE_SMOKE=1`) : création de l'overlay, **capture d'écran pour vérifier que la fenêtre protégée est invisible** (avec une fenêtre témoin visible), exécution du binaire Claude, chargement de Whisper et chaîne audio avec un faux micro ;
3. fabrique le **.dmg**, puis refait l'autotest sur l'app empaquetée ;
4. met le rapport (`report.json`), la capture et le `.dmg` en téléchargement (onglet **Actions** › le run › **Artifacts**).

Pour publier une version : crée un tag `v0.1.0` et pousse-le ; le `.dmg` est attaché à une **Release** GitHub.

Ce que l'autotest ne peut pas vérifier : la connexion à ton compte Claude (aucun compte sur les Mac de test), la capture du son d'une vraie visio et le comportement dans Zoom/Meet/Teams. Ça, il faut le tester une fois sur un vrai Mac.

L'app est signée « ad hoc » (pas de compte développeur Apple) : sur le Mac, clic droit › **Ouvrir** la première fois. Pour une diffusion sans avertissement, il faudra un compte Apple Developer (99 $/an) pour la signer et la notariser.

---

## Comment ça marche

```
Son de la visio ──► détection de voix ──► Whisper (local) ──► détection de question
                                                                      │
Capture d'écran (⌃⌥S) ─────────────────────────────────────────────►  ▼
                                         Claude Agent SDK ──► ton compte Claude (abonnement)
                                                                      │
                                    Overlay protégé du partage ◄──────┘ (réponse en streaming)
```

- `main.js` — fenêtres, raccourcis, détection des questions, capture d'écran.
- `src/claude.js` — une session Claude persistante (via le Claude Agent SDK, qui utilise la connexion Claude Code de ton compte), sans aucun outil : Claude ne fait que répondre.
- `src/transcriber.js` — Whisper en local (aucun son n'est envoyé sur Internet ; seul le texte transcrit part à Claude).
- `renderer/` — l'overlay, la capture audio et la page de réglages.

**Usage personnel uniquement** : la connexion par abonnement est prévue pour ton propre usage. Ne distribue pas l'app à d'autres personnes avec ce mode de connexion. Pour certains entretiens ou examens, l'usage d'une aide extérieure peut être interdit : vérifie les règles avant de l'utiliser.
