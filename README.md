# Nexus — animations SVG

Nexus est une application statique (HTML, CSS et JavaScript natif) pour importer un SVG, demander une animation à une IA, la prévisualiser, gérer des discussions récentes et exporter un fichier HTML autonome. Aucun compte ni serveur Nexus n’est requis.

## Utilisation

1. Ouvre l’application et importe un fichier `.svg`, dépose-le dans la fenêtre ou colle son code.
2. Décris l’animation souhaitée ou choisis une suggestion, puis lance la génération.
3. Utilise les commandes de lecture/pause, de rejeu, de copie du code et de téléchargement HTML sous la réponse.
4. Les discussions sont enregistrées localement dans IndexedDB. Elles peuvent être rouvertes, renommées ou supprimées depuis « Récents ».
5. Les paramètres IA s’ouvrent depuis la barre latérale. Le modèle Gemini par défaut est `gemini-3.6-flash`; une ancienne configuration `gemini-2.0-flash` est migrée automatiquement.

La clé Gemini est enregistrée dans le stockage local de ce navigateur et envoyée directement à l’API Google. Nexus ne fournit ni proxy ni coffre-fort de secrets : protège l’accès à ton profil de navigateur. Une option de fournisseur local compatible avec l’API OpenAI est également disponible.

## Lancer en local

Depuis la racine du dépôt, démarre un serveur HTTP, par exemple :

```bash
python3 -m http.server 8000
```

Puis ouvre `http://localhost:8000/`. Un serveur est nécessaire pour les modules JavaScript, le service worker et la PWA. Le fournisseur IA local peut aussi imposer une configuration CORS du serveur Ollama ou LM Studio.

## GitHub Pages et PWA

Pour publier, configure GitHub Pages sur la branche `main`, dossier `/ (root)`. Une fois les fichiers chargés en ligne, l’application peut être installée depuis le navigateur. Le service worker précache l’interface, GSAP, DOMPurify, les polices et les icônes; l’IA et les autres appels réseau restent indisponibles hors ligne. Une mise à jour installée est proposée dans l’interface avant le rechargement.

## Sécurité et aperçu

Les SVG importés sont assainis avec DOMPurify 3.5.2 (profil SVG), puis filtrés pour écarter les gestionnaires d’événements, `foreignObject` et les ressources ou CSS externes. Les aperçus et le code GSAP généré s’exécutent dans des iframes sandboxées à origine opaque, sans accès au document ou au stockage de l’application et sans connexion réseau. Le code reste du code exécutable : relis-le avant de le télécharger ou de le partager.

GSAP 3.12.5, DOMPurify 3.5.2 et les polices WOFF2 sont hébergés dans le dépôt pour éviter les CDN à l’exécution. Les licences des polices sont dans `fonts/`.

## Structure

- `index.html`, `css/style.css` — interface et styles
- `js/` — application, génération IA, stockage local et export HTML
- `preview-frame.html` — aperçu sandboxé
- `sw.js`, `manifest.json`, `icons/` — PWA, cache et icônes
- `vendor/`, `fonts/` — dépendances locales et polices
