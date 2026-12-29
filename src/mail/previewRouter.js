import express from "express";
import { LOGO_CID, LOGO_FILENAME, MAIL_ASSETS_DIR } from "./mailConfig.js";
import { escapeHtml, renderTemplate } from "./templateEngine.js";
import { PREVIEW_TEMPLATE_LIST, getPreviewFixture } from "./previewFixtures.js";

export const isMailPreviewEnabled = () => {
  const flag = String(process.env.MAIL_PREVIEW_ENABLED || "")
    .trim()
    .toLowerCase();
  if (flag === "false" || flag === "0") {
    return false;
  }

  const devEnv = String(process.env.DEV || "")
    .trim()
    .toUpperCase();
  const nodeEnv = String(process.env.NODE_ENV || "")
    .trim()
    .toLowerCase();

  if (devEnv === "PRODUCTION" || nodeEnv === "production") {
    return false;
  }

  return true;
};

export const rewriteCidAssetsForPreview = (html, baseUrl = "") => {
  const cleanBase = String(baseUrl || "").replace(/\/+$/, "");
  const assetUrl = `${cleanBase}/assets/${LOGO_FILENAME}`;
  return String(html || "").replaceAll(`cid:${LOGO_CID}`, assetUrl);
};

export const applyPreviewTheme = (html, theme = "light") => {
  const normalized = String(theme || "light").trim().toLowerCase();
  const darkMediaRegex = /@media\s*\(\s*prefers-color-scheme\s*:\s*dark\s*\)/gi;

  if (normalized === "dark") {
    return String(html || "").replace(darkMediaRegex, "@media all");
  }
  if (normalized === "light") {
    return String(html || "").replace(darkMediaRegex, "@media not all");
  }
  return String(html || "");
};

const renderPreviewShellHtml = ({ baseUrl, selectedKey }) => {
  const cleanBase = String(baseUrl || "").replace(/\/+$/, "");
  const initialTemplate = PREVIEW_TEMPLATE_LIST.some(
    (item) => item.key === selectedKey,
  )
    ? selectedKey
    : PREVIEW_TEMPLATE_LIST[0].key;

  const listItemsHtml = PREVIEW_TEMPLATE_LIST.map((item) => {
    const isActive = item.key === initialTemplate;
    return `
      <a
        href="${escapeHtml(`${cleanBase}/?template=${encodeURIComponent(item.key)}`)}"
        data-key="${escapeHtml(item.key)}"
        class="tpl-item${isActive ? " active" : ""}"
      >
        <div class="tpl-title">${escapeHtml(item.label)}</div>
        <div class="tpl-key">${escapeHtml(item.key)}</div>
        <div class="tpl-desc">${escapeHtml(item.description)}</div>
      </a>`;
  }).join("\n");

  const safeBaseJson = JSON.stringify(cleanBase).replace(/</g, "\\u003c");
  const safeInitialJson = JSON.stringify(initialTemplate).replace(/</g, "\\u003c");

  return `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Visor de Correos - Seguros Constitución</title>
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; font-family: system-ui, -apple-system, 'Segoe UI', Roboto, Arial, sans-serif; background: #0f172a; color: #e2e8f0; height: 100vh; display: flex; overflow: hidden; }
    .sidebar { width: 320px; background: #111c32; border-right: 1px solid #23324d; display: flex; flex-direction: column; flex-shrink: 0; }
    .sidebar-header { padding: 18px 20px; border-bottom: 1px solid #23324d; }
    .sidebar-header h1 { margin: 0 0 4px 0; font-size: 16px; color: #f8fafc; }
    .sidebar-header p { margin: 0; font-size: 12px; color: #94a3b8; }
    .tpl-list { padding: 12px; overflow-y: auto; flex: 1; display: flex; flex-direction: column; gap: 8px; }
    .tpl-item { display: block; text-decoration: none; color: inherit; padding: 12px; border-radius: 8px; border: 1px solid #23324d; background: #16233d; transition: border-color 0.15s, background 0.15s; }
    .tpl-item:hover { border-color: #3b82f6; background: #1c2c4c; }
    .tpl-item.active { border-color: #60a5fa; background: #1e3a5f; }
    .tpl-title { font-size: 13px; font-weight: 600; color: #f8fafc; margin-bottom: 2px; }
    .tpl-key { font-family: monospace; font-size: 11px; color: #93c5fd; margin-bottom: 4px; }
    .tpl-desc { font-size: 11px; color: #94a3b8; line-height: 1.4; }
    .main { flex: 1; display: flex; flex-direction: column; min-width: 0; background: #e2e8f0; transition: background 0.2s ease; }
    .main.dark-canvas { background: #090f1a; }
    .toolbar { background: #1e293b; border-bottom: 1px solid #334155; padding: 10px 16px; display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
    .btn-group { display: flex; gap: 6px; align-items: center; }
    .group-label { font-size: 11px; color: #94a3b8; margin-right: 2px; }
    button, .link-btn { background: #334155; color: #f1f5f9; border: 1px solid #475569; padding: 6px 11px; border-radius: 6px; font-size: 12px; font-weight: 600; cursor: pointer; text-decoration: none; display: inline-flex; align-items: center; white-space: nowrap; }
    button:hover, .link-btn:hover { background: #475569; }
    button.active { background: #2563eb; border-color: #3b82f6; color: #ffffff; }
    .canvas { flex: 1; overflow: auto; display: flex; justify-content: center; align-items: flex-start; padding: 20px; }
    .device-shell { width: 860px; max-width: 100%; height: 100%; min-height: 540px; display: flex; flex-direction: column; border-radius: 10px; border: 1px solid #cbd5e1; overflow: hidden; background: #f4f6fa; box-shadow: 0 12px 30px rgba(15, 23, 42, 0.18); transform-origin: top center; transition: width 0.2s ease, border-radius 0.2s ease, transform 0.2s ease, box-shadow 0.2s ease; }
    .main.dark-canvas .device-shell { border-color: #24344d; background: #0b1220; box-shadow: 0 16px 36px rgba(0, 0, 0, 0.5); }
    .device-shell.mobile { width: 412px; max-width: 412px; height: 780px; min-height: 780px; flex-shrink: 0; border-radius: 28px; border: 10px solid #0f172a; box-shadow: 0 22px 48px rgba(15, 23, 42, 0.45); }
    .device-shell.scaled { transform: scale(0.85); margin-bottom: -117px; }
    .device-statusbar { display: none; align-items: center; justify-content: space-between; padding: 8px 18px; background: #0f172a; color: #cbd5e1; font-size: 11px; font-weight: 600; flex-shrink: 0; }
    .device-shell.mobile .device-statusbar { display: flex; }
    .device-notch { width: 64px; height: 5px; background: #334155; border-radius: 999px; }
    iframe { width: 100%; flex: 1; border: 0; background: #f4f6fa; }
    .main.dark-canvas iframe { background: #0b1220; }
    @media (max-width: 900px) {
      body { flex-direction: column; height: auto; min-height: 100vh; overflow: auto; }
      .sidebar { width: 100%; border-right: none; border-bottom: 1px solid #23324d; }
      .canvas { padding: 12px; }
      .device-shell { min-height: 680px; }
    }
  </style>
</head>
<body>
  <aside class="sidebar">
    <div class="sidebar-header">
      <h1>Visor de Correos</h1>
      <p>Recarga en vivo sin caché · ${PREVIEW_TEMPLATE_LIST.length} plantillas</p>
    </div>
    <nav class="tpl-list">
      ${listItemsHtml}
    </nav>
  </aside>
  <main class="main" id="main-area">
    <div class="toolbar">
      <div class="btn-group">
        <button type="button" id="btn-desktop" class="active">Desktop (860px)</button>
        <button type="button" id="btn-mobile">Mobile (412px)</button>
      </div>
      <div class="btn-group">
        <button type="button" id="btn-light" class="active">Claro</button>
        <button type="button" id="btn-dark">Oscuro</button>
      </div>
      <div class="btn-group">
        <button type="button" id="btn-html" class="active">HTML</button>
        <button type="button" id="btn-txt">Texto plano</button>
      </div>
      <div class="btn-group">
        <span class="group-label">Escala:</span>
        <button type="button" id="btn-scale-100" class="active">100%</button>
        <button type="button" id="btn-scale-85">85%</button>
      </div>
      <div class="btn-group">
        <button type="button" id="btn-reload">Recargar</button>
        <a id="open-raw" class="link-btn" href="${escapeHtml(`${cleanBase}/${encodeURIComponent(initialTemplate)}?theme=light`)}" target="_blank" rel="noopener">Abrir solo correo</a>
      </div>
    </div>
    <div class="canvas">
      <div class="device-shell" id="device-shell">
        <div class="device-statusbar">
          <span>9:41</span>
          <span class="device-notch"></span>
          <span>Vista móvil</span>
        </div>
        <iframe id="preview-frame" title="Previsualización de correo" src="${escapeHtml(`${cleanBase}/${encodeURIComponent(initialTemplate)}?theme=light`)}"></iframe>
      </div>
    </div>
  </main>
  <script>
    (function () {
      const baseUrl = ${safeBaseJson};
      let currentKey = ${safeInitialJson};
      let currentFormat = 'html';
      let currentTheme = 'light';
      let currentDevice = 'desktop';
      let currentScale = '100';

      const mainArea = document.getElementById('main-area');
      const deviceShell = document.getElementById('device-shell');
      const frame = document.getElementById('preview-frame');
      const openRaw = document.getElementById('open-raw');
      const btnDesktop = document.getElementById('btn-desktop');
      const btnMobile = document.getElementById('btn-mobile');
      const btnLight = document.getElementById('btn-light');
      const btnDark = document.getElementById('btn-dark');
      const btnHtml = document.getElementById('btn-html');
      const btnTxt = document.getElementById('btn-txt');
      const btnScale100 = document.getElementById('btn-scale-100');
      const btnScale85 = document.getElementById('btn-scale-85');
      const btnReload = document.getElementById('btn-reload');
      const items = document.querySelectorAll('.tpl-item');

      function buildSrc(bustCache) {
        const params = new URLSearchParams();
        if (currentFormat === 'txt') {
          params.set('format', 'txt');
        } else {
          params.set('theme', currentTheme);
        }
        if (bustCache) params.set('t', String(Date.now()));
        const qs = params.toString();
        return baseUrl + '/' + encodeURIComponent(currentKey) + (qs ? '?' + qs : '');
      }

      function applyShellState() {
        deviceShell.classList.toggle('mobile', currentDevice === 'mobile');
        deviceShell.classList.toggle('scaled', currentScale === '85');
        mainArea.classList.toggle('dark-canvas', currentTheme === 'dark' && currentFormat === 'html');
        btnDesktop.classList.toggle('active', currentDevice === 'desktop');
        btnMobile.classList.toggle('active', currentDevice === 'mobile');
        btnLight.classList.toggle('active', currentTheme === 'light');
        btnDark.classList.toggle('active', currentTheme === 'dark');
        btnHtml.classList.toggle('active', currentFormat === 'html');
        btnTxt.classList.toggle('active', currentFormat === 'txt');
        btnScale100.classList.toggle('active', currentScale === '100');
        btnScale85.classList.toggle('active', currentScale === '85');
        items.forEach(function (el) {
          el.classList.toggle('active', el.getAttribute('data-key') === currentKey);
        });
      }

      function updateView(bustCache) {
        applyShellState();
        frame.src = buildSrc(bustCache);
        openRaw.href = buildSrc(false);
      }

      items.forEach(function (el) {
        el.addEventListener('click', function (ev) {
          ev.preventDefault();
          currentKey = el.getAttribute('data-key');
          const nextUrl = baseUrl + '/?template=' + encodeURIComponent(currentKey);
          window.history.replaceState(null, '', nextUrl);
          updateView(true);
        });
      });

      btnDesktop.addEventListener('click', function () {
        currentDevice = 'desktop';
        currentScale = '100';
        applyShellState();
      });

      btnMobile.addEventListener('click', function () {
        currentDevice = 'mobile';
        currentScale = '85';
        applyShellState();
      });

      btnLight.addEventListener('click', function () {
        currentTheme = 'light';
        updateView(true);
      });

      btnDark.addEventListener('click', function () {
        currentTheme = 'dark';
        updateView(true);
      });

      btnHtml.addEventListener('click', function () {
        currentFormat = 'html';
        updateView(true);
      });

      btnTxt.addEventListener('click', function () {
        currentFormat = 'txt';
        updateView(true);
      });

      btnScale100.addEventListener('click', function () {
        currentScale = '100';
        applyShellState();
      });

      btnScale85.addEventListener('click', function () {
        currentScale = '85';
        applyShellState();
      });

      btnReload.addEventListener('click', function () {
        updateView(true);
      });
    })();
  </script>
</body>
</html>`;
};

export const createMailPreviewRouter = () => {
  const router = express.Router();

  router.use("/assets", express.static(MAIL_ASSETS_DIR));

  router.get("/", (req, res) => {
    const selectedKey = String(req.query.template || "").trim();
    const html = renderPreviewShellHtml({
      baseUrl: req.baseUrl || "",
      selectedKey,
    });
    return res.type("html").send(html);
  });

  router.get("/api/templates", (_req, res) => {
    return res.json({
      status: true,
      data: PREVIEW_TEMPLATE_LIST,
    });
  });

  router.get("/:templateKey", (req, res) => {
    const { templateKey } = req.params;
    const fixture = getPreviewFixture(templateKey);

    if (!fixture) {
      return res.status(404).json({
        status: false,
        message: "Plantilla no encontrada.",
        available: PREVIEW_TEMPLATE_LIST.map((item) => item.key),
      });
    }

    const { html, text } = renderTemplate(templateKey, fixture.data, {
      noCache: true,
    });

    const format = String(req.query.format || "html").toLowerCase();
    if (format === "txt" || format === "text") {
      return res.type("text/plain; charset=utf-8").send(text);
    }

    const theme = String(req.query.theme || "light").toLowerCase();
    const withLocalAssets = rewriteCidAssetsForPreview(html, req.baseUrl || "");
    const previewHtml = applyPreviewTheme(withLocalAssets, theme);
    return res.type("text/html; charset=utf-8").send(previewHtml);
  });

  return router;
};

export default {
  isMailPreviewEnabled,
  rewriteCidAssetsForPreview,
  applyPreviewTheme,
  createMailPreviewRouter,
};
