/**
 * SVG Motion Studio — Exporter utilities
 * Clean SVG, capture PNG, export standalone HTML
 */

/**
 * Remove unnecessary metadata, comments, empty tags and Inkscape/Adobe leftovers.
 * @param {string} svgString
 * @returns {string}
 */
export function cleanSVG(svgString) {
  if (!svgString || typeof svgString !== 'string') return '';

  let s = svgString;

  // Remove XML declaration and DOCTYPE
  s = s.replace(/<\?xml[^?]*\?>/gi, '');
  s = s.replace(/<!DOCTYPE[^>]*>/gi, '');

  // Remove HTML comments
  s = s.replace(/<!--[\s\S]*?-->/g, '');

  // Remove common editor namespaces and attributes
  s = s.replace(/\s+xmlns:(inkscape|sodipodi|sketch|adobe|i|graph)="[^"]*"/gi, '');
  s = s.replace(/\s+(inkscape|sodipodi|sketch|adobe):[a-zA-Z0-9_-]+="[^"]*"/gi, '');
  s = s.replace(/\s+sodipodi:[a-zA-Z0-9_-]+="[^"]*"/gi, '');

  // Remove empty <defs>, <metadata>, <title>, <desc> that are empty or only whitespace
  s = s.replace(/<(metadata|title|desc)[^>]*>[\s]*<\/\1>/gi, '');
  s = s.replace(/<(metadata|title|desc)[^>]*\/>/gi, '');

  // Remove empty groups
  s = s.replace(/<g[^>]*>\s*<\/g>/gi, '');

  // Collapse multiple whitespace / newlines
  s = s.replace(/\n\s*\n/g, '\n');
  s = s.replace(/[ \t]{2,}/g, ' ');

  // Trim
  s = s.trim();

  return s;
}

/**
 * Capture the current visual state of an SVG element as a PNG data URL.
 * @param {SVGElement} svgEl
 * @param {number} [scale=2]
 * @returns {Promise<string>} data:image/png;base64,...
 */
export function captureSVGToPNG(svgEl, scale = 2) {
  return new Promise((resolve, reject) => {
    if (!svgEl || !(svgEl instanceof SVGElement)) {
      reject(new Error('Élément SVG invalide'));
      return;
    }

    try {
      const clone = svgEl.cloneNode(true);

      // Ensure dimensions
      let width = svgEl.viewBox?.baseVal?.width || svgEl.clientWidth || 800;
      let height = svgEl.viewBox?.baseVal?.height || svgEl.clientHeight || 450;

      if (!width || !height) {
        const bbox = svgEl.getBBox();
        width = bbox.width || 800;
        height = bbox.height || 450;
      }

      clone.setAttribute('width', width);
      clone.setAttribute('height', height);
      if (!clone.getAttribute('xmlns')) {
        clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
      }

      const serializer = new XMLSerializer();
      const svgStr = serializer.serializeToString(clone);
      const svgBlob = new Blob([svgStr], { type: 'image/svg+xml;charset=utf-8' });
      const url = URL.createObjectURL(svgBlob);

      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = width * scale;
        canvas.height = height * scale;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#0c1228';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        URL.revokeObjectURL(url);
        try {
          const dataUrl = canvas.toDataURL('image/png');
          resolve(dataUrl);
        } catch (e) {
          reject(e);
        }
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error('Échec du chargement de l\'image SVG'));
      };
      img.src = url;
    } catch (err) {
      reject(err);
    }
  });
}

/**
 * Build a standalone HTML file containing the SVG + GSAP CDN + animation code.
 * @param {string} svgMarkup
 * @param {string} gsapCode
 * @param {string} [title='SVG Animation']
 * @returns {string} full HTML document
 */
export function buildStandaloneHTML(svgMarkup, gsapCode, title = 'SVG Animation') {
  const safeTitle = (title || 'SVG Animation').replace(/[<>&"]/g, '');
  const code = (gsapCode || '').trim();

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${safeTitle}</title>
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    html, body { height: 100%; background: #0c1228; display: flex; align-items: center; justify-content: center; }
    #stage { width: 100%; max-width: 960px; padding: 20px; }
    #stage svg { width: 100%; height: auto; display: block; }
  </style>
  <script src="https://cdn.jsdelivr.net/npm/gsap@3.12.5/dist/gsap.min.js"><\/script>
</head>
<body>
  <div id="stage">
${svgMarkup}
  </div>
  <script>
    document.addEventListener('DOMContentLoaded', function () {
      const tl = gsap.timeline({ repeat: -1, defaults: { ease: 'power2.out' } });
${code.split('\n').map(l => '      ' + l).join('\n')}
    });
  <\/script>
</body>
</html>`;
}

/**
 * Trigger a file download in the browser.
 * @param {string} content
 * @param {string} filename
 * @param {string} [mime='text/html']
 */
export function downloadFile(content, filename, mime = 'text/html') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
