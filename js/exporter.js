function escapeHTML(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}

function jsonForScript(value) {
  return JSON.stringify(value).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}

export function buildStandaloneHTML(svgMarkup, gsapCode, title = 'Animation SVG', gsapSource = '') {
  const safeTitle = escapeHTML(title || 'Animation SVG');
  const payload = jsonForScript({ svg: svgMarkup, code: gsapCode, gsapSource });
  return `<!doctype html>
<html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${safeTitle}</title>
<style>*{box-sizing:border-box}html,body{margin:0;min-height:100%;background:#F8FAFC;color:#1A1F26;font:16px system-ui,sans-serif}main{width:min(100%,1000px);margin:auto;padding:24px}iframe{display:block;width:100%;height:min(72vh,680px);min-height:280px;border:1px solid #DDE3EA;border-radius:12px;background:#fff}</style></head>
<body><main><h1>${safeTitle}</h1><iframe title="Aperçu isolé de l’animation" sandbox="allow-scripts"></iframe></main>
<script type="application/json" id="nexus-payload">${payload}</script>
<script>
(() => {
  const payload = JSON.parse(document.getElementById('nexus-payload').textContent);
  const frame = document.querySelector('iframe');
  const childPayload = JSON.stringify(payload).replace(/</g, '\\u003c');
  const child = [
    '<!doctype html><html lang="fr"><head><meta charset="utf-8">',
    '<style>html,body{margin:0;width:100%;height:100%;display:grid;place-items:center}svg{max-width:100%;max-height:100%}</style></head><body><div id="stage"></div>',
    '<script>const payload=', childPayload,
    ';const policy=document.createElement("meta");policy.httpEquiv="Content-Security-Policy";const q=String.fromCharCode(39);policy.content="default-src "+q+"none"+q+";script-src "+q+"unsafe-inline"+q+" "+q+"unsafe-eval"+q+";style-src "+q+"unsafe-inline"+q+";img-src data: blob:;font-src data:;connect-src "+q+"none"+q+";object-src "+q+"none"+q+";base-uri "+q+"none"+q;document.head.prepend(policy);const stage=document.getElementById("stage");const xml=new DOMParser().parseFromString(payload.svg,"image/svg+xml");const svg=xml.documentElement;if(!svg||svg.localName!=="svg")throw Error("SVG invalide");document.adoptNode(svg);svg.removeAttribute("width");svg.removeAttribute("height");stage.append(svg);const engine=document.createElement("script");engine.textContent=payload.gsapSource;document.head.append(engine);const tl=gsap.timeline({repeat:-1});new Function("tl","gsap","svgRoot",payload.code)(tl,gsap,svg);',
    '</' + 'script></body></html>'
  ].join('');
  frame.srcdoc = child;
})();
</script></body></html>`;
}

export function downloadFile(content, filename, mime = 'text/html;charset=utf-8') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
