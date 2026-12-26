# SVG Motion Studio

**PWA zéro-backend** pour créer, éditer, prévisualiser et exporter des animations SVG de niveau studio, assistées par IA (Gemini ou modèles locaux via Ollama / LM Studio).

Stack : HTML / CSS / Vanilla JS (ES Modules) · GSAP 3.12 · Service Worker · localStorage.

---

## Déploiement sur GitHub Pages

1. Créez un dépôt GitHub (ex. `svg-motion-studio`).
2. Poussez **tout le contenu de ce dossier** à la racine du dépôt (ou dans le dossier configuré pour Pages).
3. Dans le dépôt → **Settings → Pages** :
   - Source : **Deploy from a branch**
   - Branch : `main` (ou `master`) → folder **/ (root)**
4. Attendez 1–2 minutes. L’app sera disponible à :
   `https://<username>.github.io/<repo>/`

> **Important** : les chemins relatifs (`./js/...`, `./css/...`) fonctionnent automatiquement sur GitHub Pages.

### Installation en tant que PWA

- **Desktop (Chrome / Edge)** : icône d’installation dans la barre d’adresse.
- **Mobile** : « Ajouter à l’écran d’accueil ».

Le Service Worker met en cache le shell de l’application pour un usage hors-ligne (hors appels API).

---

## Configuration de l’IA

Ouvrez **Paramètres** (engrenage) dans l’app.

### Option A — Google AI Studio (Gemini)

1. Allez sur [https://aistudio.google.com/apikey](https://aistudio.google.com/apikey)
2. Créez une clé API (free tier).
3. Collez la clé dans le champ **Clé API Gemini**.
4. Choisissez un modèle, par ex. :
   - `gemini-2.0-flash` (rapide, recommandé)
   - `gemini-2.5-flash-preview-05-20`
   - `gemini-1.5-pro`
5. Enregistrez.

La clé est stockée **uniquement** dans `localStorage` de votre navigateur. Elle n’est jamais envoyée ailleurs que vers l’API Google.

### Option B — Modèle local (Ollama / LM Studio)

#### Ollama

```bash
# Installation : https://ollama.com
ollama pull gemma2:9b
ollama serve
```

Par défaut Ollama écoute sur `http://localhost:11434`.

**CORS** : pour autoriser les requêtes depuis GitHub Pages (ou un autre domaine), lancez Ollama avec :

```bash
OLLAMA_ORIGINS="*" ollama serve
```

Dans l’app :
- URL : `http://localhost:11434/v1/chat/completions`
- Modèle : `gemma2:9b`

#### LM Studio

1. Chargez un modèle et démarrez le serveur local (OpenAI-compatible).
2. Port par défaut : `1234`.
3. Dans l’app :
   - URL : `http://localhost:1234/v1/chat/completions`
   - Modèle : le nom affiché par LM Studio.

> Les navigateurs bloquent les requêtes cross-origin vers `localhost` depuis un site HTTPS (GitHub Pages).  
> Solutions :
> - Servir l’app en local (`npx serve .` ou `python -m http.server`) pendant le développement.
> - Ou utiliser une extension / proxy CORS si vous devez absolument appeler Ollama depuis Pages.

---

## Utilisation rapide

1. **Importer** un fichier `.svg` (drag & drop, fichier, ou collage de code).
2. **Nettoyer** le SVG si besoin (supprime métadonnées Inkscape/Adobe, commentaires, groupes vides).
3. **Sélectionner un calque** dans la liste (ou laisser « Scène entière »).
4. Écrire un **prompt** dans l’onglet Assistant IA, optionnellement cocher « Inclure la capture visuelle ».
5. Cliquer **Générer l’animation** → le code GSAP apparaît et s’applique immédiatement.
6. Ajuster dans l’onglet **Code GSAP** puis **Appliquer**.
7. Contrôler la lecture (Play / Pause / Restart / Boucle / vitesse / scrubber).
8. **Exporter HTML/SVG** → un fichier `.html` autonome (SVG + CDN GSAP + script) prêt à héberger.

---

## Structure des fichiers

```
svg-motion-studio/
├── index.html
├── css/style.css
├── js/
│   ├── app.js
│   ├── ai.js
│   └── exporter.js
├── icons/
│   ├── icon.svg
│   ├── icon-192.png
│   └── icon-512.png
├── manifest.json
├── sw.js
└── README.md
```

---

## Raccourcis

| Touche | Action        |
|--------|---------------|
| Espace | Play / Pause  |

---

## Licence

Code fourni tel quel, libre d’usage et de modification.
