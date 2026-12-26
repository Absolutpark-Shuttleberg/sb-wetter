// Baut aus der Wetterwarte-HTML (Dropbox, einzige Quelle) das Einbau-Skript web/light/wetterwarte.js
// für die interne Seite auf shuttleberg.com. Keine zweite Codekopie: CSS, Markup und Skript kommen 1:1 aus der HTML,
// hier wird nur für den Einbau umgeschrieben (Shadow DOM, Container Queries, Daten vom Worker).
// Aufruf: node scripts/build-wetterwarte.mjs [Pfad zur Wetterwarte-HTML]   (oder scripts/sync.sh für Engine + Einbau)
//
// Einbau (XMS-HTML-Block, als normaler HTML-Absatz, nicht in einem Spalten-Block):
//   <div id="sb-wetterwarte"></div>
//   <script src="https://sb-wetter.max-27c.workers.dev/wetterwarte.js" defer></script>
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const cfg = JSON.parse(readFileSync(join(root, 'config.json'), 'utf8'));
const src = resolve(root, process.argv[2] || cfg.sourceHtml);   // liegt außerhalb des Repos (Dropbox)
const html = readFileSync(src, 'utf8');
const outFile = join(root, 'web/light/wetterwarte.js');

// Jede Ersetzung muss genau so oft greifen wie erwartet. Ändert sich die HTML an diesen Stellen, bricht der Build ab
// (statt still ein kaputtes Skript zu bauen) und das Skript hier muss nachgezogen werden.
function sub(text, find, repl, times = 1, what = String(find)) {
  const re = typeof find === 'string' ? new RegExp(find.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g') : new RegExp(find.source, find.flags.includes('g') ? find.flags : find.flags + 'g');
  const n = (text.match(re) || []).length;
  if (times === '+' ? n < 1 : n !== times) throw new Error(`Build-Wetterwarte: „${what}“ ${n}× gefunden, erwartet ${times}`);
  return text.replace(re, repl);
}
function between(text, a, b, from = 0) {
  const i = text.indexOf(a, from); if (i < 0) throw new Error('Marker fehlt: ' + a);
  const j = text.indexOf(b, i + a.length); if (j < 0) throw new Error('Marker fehlt: ' + b);
  return [text.slice(i + a.length, j), j + b.length];
}

/* ---------- 1. CSS: :root → :host, Seiten-Regeln raus, Breiten-Abfragen → Container Queries ---------- */
let [css] = between(html, '<style>', '</style>');
css = sub(css, '@media (prefers-reduced-motion:reduce){html{scroll-behavior:auto}}', '');
css = sub(css, /html\{[^}]*\}/, '', 1, 'html{…}');
css = sub(css, /body::before\{[^}]*\}/, '', 1, 'body::before{…}');
css = sub(css, /(^|\})body\{/m, '$1.sbw{', 1, 'body{');
css = sub(css, /(^|\})main\{/m, '$1.main{', 1, 'main{');
css = sub(css, ':root[data-theme="dark"]', ':host([data-theme="dark"])', '+');
css = sub(css, ':root:not([data-theme="light"])', ':host(:not([data-theme="light"]))', '+');
css = sub(css, ':root', ':host', '+');
css = sub(css, /@media \((max|min)-width:(\d+)px\)/, '@container sbw ($1-width:$2px)', '+', '@media (…-width)');
css = sub(css, 'clamp(32px,5vw,50px)', 'clamp(32px,5cqi,50px)');
const leftover = [...css.matchAll(/@media \(([a-z-]+)/g)].map(m => m[1]).filter(k => !k.startsWith('prefers-') && k !== 'max-height');   // max-height = Handy quer, gilt fürs Fenster
if (leftover.length || /(^|[\s,}])(html|body)\b/.test(css)) throw new Error('Build-Wetterwarte: unbehandelte Seiten-Regeln im CSS: ' + leftover.join(', '));
css = `/* Einbau: Seiten-CSS bleibt draußen, nur Schrift-Variablen und Farben gelten hier */
:host{all:initial;display:block;--sbw-z:4}
${css}
.sbw{container:sbw/inline-size;-webkit-text-size-adjust:100%;text-align:left}
`;

/* ---------- 2. Markup: <body> ohne Skripte, Tooltip außerhalb des Containers ---------- */
let [body] = between(html, '<body>', '<script src=');
body = sub(body, '<div id="tip" hidden></div>', '');
body = sub(body, '<main class="wrap">', '<div class="wrap main">');
body = sub(body, '</main>', '</div>');
body = body.replace(/\n{3,}/g, '\n\n').trim();

/* ---------- 3. Skript: Haken-Zeile durch Parameter ersetzen, API-Weg sperren ---------- */
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
if (scripts.length !== 1) throw new Error('Build-Wetterwarte: erwartet genau ein Inline-Skript, gefunden ' + scripts.length);
let js = scripts[0][1];
js = sub(js, 'const ROOT=document,HOST=document.documentElement,CFG={};', '/* ROOT, HOST, CFG kommen aus boot() */');
js = sub(js, "const viaKey=()=>!!(S.omKey||'').trim();", 'const viaKey=()=>false; /* Einbau: nie die Open-Meteo-API */');
for (const bad of ['document.getElementById', 'document.querySelector', "L.map('"]) {
  if (js.includes(bad)) throw new Error('Build-Wetterwarte: im Skript steht noch ' + bad + ' (im Shadow DOM nicht nutzbar, ROOT bzw. $() verwenden)');
}

/* ---------- 4. Einbau-Skript schreiben ---------- */
const FONTS = [['Barlow', '400', 'barlow-latin-400'], ['Barlow', '500', 'barlow-latin-500'], ['Barlow', '600', 'barlow-latin-600'],
  ['Barlow Condensed', '500', 'barlow-condensed-latin-500'], ['Barlow Condensed', '600', 'barlow-condensed-latin-600'], ['Barlow Condensed', '700', 'barlow-condensed-latin-700'],
  ['IBM Plex Mono', '400', 'ibm-plex-mono-latin-400'], ['IBM Plex Mono', '500', 'ibm-plex-mono-latin-500']];

const out = `/* Shuttleberg Wetterwarte · Einbau für die interne Seite auf shuttleberg.com
   AUTOMATISCH ERZEUGT von scripts/build-wetterwarte.mjs aus ${src.split('/').slice(-2).join('/')} – nicht von Hand ändern.
   Erzeugt ${new Date().toISOString()}
   Einbau (XMS-HTML-Block):
     <div id="sb-wetterwarte"></div>
     <script src="https://sb-wetter.max-27c.workers.dev/wetterwarte.js" defer></script>
   Optional am div: data-offset="CSS-Selektor" = fixe oder klebende Kopfzeilen der Seite, unter denen die Unternavigation
   klebt (Standard: #outerHeader,#outerBreadcrumbs wie auf shuttleberg.com und absolutpark.com).
   Optional am div: data-lang="de" oder "en" = Startsprache. Ohne Angabe: Sprache der Seite (<html lang>), sonst Browsersprache.
   Umschalter DE/EN oben rechts, die Wahl merkt sich der Browser.
   Daten: Open-Meteo-Modelle stündlich vorab vom Worker (data/*.json, AWS Open Data, CC BY 4.0); GeoSphere, LAWIS, RainViewer,
   OpenTopoMap und Windy direkt aus dem Browser. Schriften (OFL) und Leaflet (BSD-2) liegen ebenfalls am Worker. */
(function () {
'use strict';
var SCRIPT = document.currentScript;
var BASE = SCRIPT && SCRIPT.src ? new URL('.', SCRIPT.src).href : 'https://sb-wetter.max-27c.workers.dev/';
var CSS = ${JSON.stringify(css)};
var HTML = ${JSON.stringify(body)};
var FONTS = ${JSON.stringify(FONTS)};

/* Schriften: @font-face wirkt im Shadow DOM nicht, deshalb über die FontFace-API am Dokument anmelden */
function loadFonts() {
  if (!window.FontFace || !document.fonts || loadFonts.done) return; loadFonts.done = true;
  FONTS.forEach(function (f) {
    try { var ff = new FontFace(f[0], 'url(' + BASE + 'vendor/fonts/' + f[2] + '.woff2) format("woff2")', { weight: f[1], style: 'normal', display: 'swap' });
      document.fonts.add(ff); ff.load().catch(function () {}); } catch (e) {}
  });
}
/* Leaflet erst laden, wenn „Karten & Radar“ geöffnet wird */
function loadLeaflet() {
  return new Promise(function (res) {
    if (window.L) return res();
    var s = document.createElement('script'); s.src = BASE + 'vendor/leaflet/leaflet.js';
    s.onload = s.onerror = function () { res(); }; document.head.appendChild(s);
  });
}
/* Unternavigation unter dem Seitenkopf der Homepage: Unterkante der fixen/klebenden Kopfzeilen laufend messen */
function trackOffset(host) {
  var sel = host.getAttribute('data-offset') || '#outerHeader,#outerBreadcrumbs', last = -1, raf = 0;
  function upd() {
    raf = 0; var b = 0;
    try {
      var els = document.querySelectorAll(sel);
      for (var i = 0; i < els.length; i++) {
        var cs = getComputedStyle(els[i]);
        if ((cs.position !== 'fixed' && cs.position !== 'sticky') || cs.display === 'none' || cs.visibility === 'hidden') continue;
        var r = els[i].getBoundingClientRect();
        if (r.height > 0 && r.top < innerHeight * 0.4 && r.bottom > b) b = r.bottom;
      }
    } catch (e) {}
    b = Math.max(0, Math.round(b));
    if (b !== last) { last = b; host.style.setProperty('--sbw-top', b + 'px'); }
  }
  function q() { if (!raf) raf = requestAnimationFrame(upd); }
  addEventListener('scroll', q, { passive: true }); addEventListener('resize', q); upd(); setTimeout(upd, 800);
  return upd;
}
/* Vollbild: blendet alles aus, was auf der Homepage neben der Wetterwarte steht (Kopf, Menü-Knopf, Titelbild, Brotkrumen, Fuß).
   Bewusst kein eigener Scroll-Bereich über der Seite: die Seite selbst scrollt weiter, nur so klappt Safari am iPhone seine Leisten ein.
   Handy quer: schaltet von selbst ein und beim Zurückdrehen wieder aus. Knopf: zusätzlich echtes Vollbild, wo der Browser es kann
   (Android, Desktop, iPad; am iPhone nicht). Cookie-Hinweise und Dialoge der Homepage bleiben sichtbar. */
function fullMode(host, measure) {
  if (document.body.classList.contains('admin')) return undefined;   // im XMS-Bearbeitungsmodus nichts ausblenden
  var KEEP = 'script,style,link,template,noscript,dialog,[role="dialog"],.tscNotification,.tscModal,.tscModalRoot,.tscModalStack,.tscModalMask';
  var phone = matchMedia('(orientation:landscape) and (min-width:560px) and (max-height:500px) and (pointer:coarse)');   // min-width: hochkant mit offener Tastatur zählt nicht
  var coarse = matchMedia('(any-pointer:coarse)'), on = false, how = '', noAuto = false /* im Querformat selbst beendet: bis zum Neuladen nicht mehr von selbst einschalten */, native = false, last = null, lastW = innerWidth, tm = 0;
  var api = { change: null, on: function () { return on; }, toggle: function () { if (on) { noAuto = phone.matches; leave(); } else enter('knopf'); } };
  var st = document.createElement('style');
  st.textContent = '[data-sbw-hide][data-sbw-hide]{display:none!important}' +
    '[data-sbw-up][data-sbw-up]{margin:0!important;padding:0!important;border:0!important;max-width:none!important;width:auto!important;min-height:0!important;transform:none!important;filter:none!important;opacity:1!important;overflow:visible!important}' +
    'body [data-sbw-up][data-sbw-up]{display:block!important}';
  document.head.appendChild(st);
  /* Lesestelle merken: welcher Bereich steht gerade oben, und wie weit ist er durchgescrollt */
  function top() { return parseFloat(host.style.getPropertyValue('--sbw-top')) || 0; }
  function anchor() {
    if (host.getBoundingClientRect().top > top()) return null;
    var y = top() + 60, secs = host.shadowRoot.querySelectorAll('section[id]'), hit = null;
    for (var i = 0; i < secs.length; i++) { var r = secs[i].getBoundingClientRect(); if (r.height && r.top <= y) hit = { el: secs[i], f: Math.min(1, (y - r.top) / r.height) }; }
    return hit || { el: host, f: 0, abs: top() - host.getBoundingClientRect().top };
  }
  function restore(a) {
    var r = (a ? a.el : host).getBoundingClientRect();
    var d = !a ? r.top - top() : a.abs != null ? r.top - top() + a.abs : r.top + a.f * r.height - top() - 60;
    if (Math.abs(d) > 1) scrollBy({ top: d, left: 0, behavior: 'instant' });
  }
  function settle(a, back) {
    measure(); if (a || !back) restore(a); if (api.change) api.change();
    clearTimeout(tm); tm = setTimeout(function () { measure(); if (a || !back) restore(a); last = anchor(); lastW = innerWidth; }, 320);   // nach dem Neuzeichnen der Diagramme
  }
  function enter(mode) {
    if (on) return; var a = Math.abs(innerWidth - lastW) > 8 ? last : anchor(); on = true; how = mode;
    for (var el = host; el.parentElement && el !== document.body; el = el.parentElement) {
      for (var sib = el.parentElement.firstElementChild; sib; sib = sib.nextElementSibling)
        if (sib !== el && !sib.matches(KEEP)) sib.setAttribute('data-sbw-hide', '');
      el.parentElement.setAttribute('data-sbw-up', '');
    }
    var de = document.documentElement, rq = mode === 'knopf' && (de.requestFullscreen || de.webkitRequestFullscreen);
    if (rq) try { var p = rq.call(de, { navigationUI: 'hide' }); if (p && p.catch) p.catch(function () {}); } catch (e) {}
    settle(a, false);
  }
  function leave() {
    if (!on) return; var a = Math.abs(innerWidth - lastW) > 8 ? last : anchor(); on = false; how = '';
    ['data-sbw-hide', 'data-sbw-up'].forEach(function (n) { document.querySelectorAll('[' + n + ']').forEach(function (e) { e.removeAttribute(n); }); });
    if (native) { native = false; var x = document.exitFullscreen || document.webkitExitFullscreen; if (x) try { var p = x.call(document); if (p && p.catch) p.catch(function () {}); } catch (e) {} }
    settle(a, true);
  }
  function fs() {
    var now = !!(document.fullscreenElement || document.webkitFullscreenElement);
    if (now && on) { native = true; settle(anchor(), false); } else if (!now && native) { native = false; if (on && how === 'knopf') leave(); }
  }
  document.addEventListener('fullscreenchange', fs); document.addEventListener('webkitfullscreenchange', fs);
  addEventListener('keydown', function (e) { if (e.key === 'Escape' && on && !native && !host.shadowRoot.querySelector('dialog[open]')) { noAuto = phone.matches; leave(); } });
  var sc = 0; addEventListener('scroll', function () { clearTimeout(sc); sc = setTimeout(function () { if (Math.abs(innerWidth - lastW) <= 8) last = anchor(); }, 120); }, { passive: true });
  var tw = 0; addEventListener('resize', function () { clearTimeout(tw); tw = setTimeout(function () {
    if (coarse.matches && last && Math.abs(innerWidth - lastW) > 8) restore(last);   // Handy gedreht: Lesestelle halten, auch ohne Vollbild
    lastW = innerWidth; last = anchor();
  }, 380); });
  function turned() { if (phone.matches) { if (!on && !noAuto) enter('quer'); } else if (on && how === 'quer') leave(); }
  if (phone.addEventListener) phone.addEventListener('change', turned); else phone.addListener(turned);
  api.start = turned;   // erst nach boot() aufrufen, damit der Knopf schon mitzieht
  return api;
}
function mount(host) {
  if (host.__sbw) return; host.__sbw = true;
  var root = host.attachShadow({ mode: 'open' });
  root.innerHTML = '<link rel="stylesheet" href="' + BASE + 'vendor/leaflet/leaflet.css"><style>' + CSS + '</style><div class="sbw">' + HTML + '</div><div id="tip" hidden></div>';
  var measure = trackOffset(host), full = fullMode(host, measure);
  boot(root, host, { data: BASE + 'data/', loadLeaflet: loadLeaflet, lang: host.getAttribute('data-lang') || undefined, full: full });
  if (full) full.start();
}
function start() {
  loadFonts();
  var hosts = document.querySelectorAll('#sb-wetterwarte,[data-sb-wetterwarte]');
  for (var i = 0; i < hosts.length; i++) { try { mount(hosts[i]); } catch (e) { console.error('Wetterwarte:', e); } }
}

/* ===== ab hier unverändert aus der Wetterwarte-HTML (nur ROOT/HOST/CFG als Parameter) ===== */
function boot(ROOT, HOST, CFG) {
${js.trim()}
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
`;
writeFileSync(outFile, out);
console.log(`web/light/wetterwarte.js geschrieben (${(out.length / 1024).toFixed(0)} KB) aus ${src}`);
