import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, test, expect, beforeEach, afterEach } from "vitest";
import {
  escapeHtml,
  htmlToPlainText,
  clearTemplateCache,
  renderString,
  renderTemplate,
} from "../../src/mail/templateEngine.js";

describe("templateEngine - motor de plantillas de correo", () => {
  let tmpDir;

  beforeEach(() => {
    clearTemplateCache();
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "portal-mail-tpl-"));
    fs.mkdirSync(path.join(tmpDir, "layouts"), { recursive: true });
    fs.mkdirSync(path.join(tmpDir, "partials"), { recursive: true });
  });

  afterEach(() => {
    clearTemplateCache();
    if (tmpDir && fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test("[S001-TPL] debería escapar HTML por defecto (XSS) y permitir raw con {{{...}}}", () => {
    const xss = `<script>alert("xss")</script> & 'test'`;
    expect(escapeHtml(xss)).toBe(
      "&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt; &amp; &#39;test&#39;",
    );

    const rendered = renderString(
      "<p>{{unsafe}}</p><div>{{{trusted}}}</div>",
      {
        unsafe: xss,
        trusted: "<strong>OK</strong>",
      },
    );
    expect(rendered).toBe(
      "<p>&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt; &amp; &#39;test&#39;</p><div><strong>OK</strong></div>",
    );
  });

  test("[S002-TPL] debería soportar bloques {{#if}}, {{else}} y {{#unless}} anidados", () => {
    const tpl =
      "{{#if show}}{{#if vip}}VIP{{else}}STD{{/if}}{{else}}NONE{{/if}}|{{#unless hidden}}VISIBLE{{else}}HIDDEN{{/unless}}";

    expect(renderString(tpl, { show: true, vip: true, hidden: false })).toBe(
      "VIP|VISIBLE",
    );
    expect(renderString(tpl, { show: true, vip: false, hidden: true })).toBe(
      "STD|HIDDEN",
    );
    expect(renderString(tpl, { show: false, vip: true, hidden: false })).toBe(
      "NONE|VISIBLE",
    );
  });

  test("[S003-TPL] debería soportar {{#each}} con objetos, primitivos, meta (@index/@first/@last), {{else}} y scope padre", () => {
    const tplObj =
      "{{#each items}}[{{@index}}:{{@first}}:{{@last}}:{{../prefix}}-{{name}}]{{else}}VACIO{{/each}}";

    expect(
      renderString(tplObj, {
        prefix: "P",
        items: [{ name: "A" }, { name: "B" }],
      }),
    ).toBe("[0:true:false:P-A][1:false:true:P-B]");

    expect(renderString(tplObj, { prefix: "P", items: [] })).toBe("VACIO");

    const tplPrim = "{{#each tags}}#{{this}} {{/each}}";
    expect(renderString(tplPrim, { tags: ["hcm", "funerario"] })).toBe(
      "#hcm #funerario ",
    );
  });

  test("[S004-TPL] debería ignorar comentarios {{!...}} y soportar partials con parámetros", () => {
    fs.writeFileSync(
      path.join(tmpDir, "partials", "button.html"),
      `<a href="{{url}}" style="color:{{color}}">{{label}}</a>`,
      "utf8",
    );

    const out = renderString(
      `{{! comentario interno }}{{> button url=resetUrl label="Ir ahora" color="#1f3c6e"}}`,
      { resetUrl: "https://ejemplo.com/reset?a=1&b=2" },
      { templatesDir: tmpDir },
    );

    expect(out).toBe(
      `<a href="https://ejemplo.com/reset?a=1&amp;b=2" style="color:#1f3c6e">Ir ahora</a>`,
    );
  });

  test("[S005-TPL] renderTemplate debería envolver con layout base y renderizar .txt sin escapar HTML", () => {
    fs.writeFileSync(
      path.join(tmpDir, "layouts", "base.html"),
      `<html><body><img src="{{logoSrc}}"/>{{{body}}}<footer>{{currentYear}}</footer></body></html>`,
      "utf8",
    );
    fs.writeFileSync(
      path.join(tmpDir, "welcome.html"),
      `<p>Hola {{nombre}}</p>`,
      "utf8",
    );
    fs.writeFileSync(
      path.join(tmpDir, "welcome.txt"),
      `Hola {{nombre}} & bienvenido <aqui>`,
      "utf8",
    );

    const result = renderTemplate(
      "welcome",
      { nombre: `Ana "O'Neill" & Co` },
      { templatesDir: tmpDir },
    );

    expect(result.html).toContain(`<img src="cid:logo-constitucion"/>`);
    expect(result.html).toContain(
      `<p>Hola Ana &quot;O&#39;Neill&quot; &amp; Co</p>`,
    );
    expect(result.html).toContain(
      `<footer>${new Date().getFullYear()}</footer>`,
    );
    expect(result.text).toBe(`Hola Ana "O'Neill" & Co & bienvenido <aqui>`);
  });

  test("[S006-TPL] debería rechazar intentos de path traversal", () => {
    expect(() =>
      renderTemplate("../secret", {}, { templatesDir: tmpDir }),
    ).toThrow(/inválido/i);

    expect(() =>
      renderString("{{> ../secret}}", {}, { templatesDir: tmpDir }),
    ).toThrow(/inválido/i);
  });

  test("[S007-TPL] debería usar caché por defecto y recargar con noCache: true", () => {
    const tplPath = path.join(tmpDir, "live.html");
    fs.writeFileSync(tplPath, "v1:{{msg}}", "utf8");

    const first = renderTemplate(
      "live",
      { msg: "ok" },
      { templatesDir: tmpDir, layout: false },
    );
    expect(first.html).toBe("v1:ok");

    fs.writeFileSync(tplPath, "v2:{{msg}}", "utf8");

    const cached = renderTemplate(
      "live",
      { msg: "ok" },
      { templatesDir: tmpDir, layout: false },
    );
    expect(cached.html).toBe("v1:ok");

    const fresh = renderTemplate(
      "live",
      { msg: "ok" },
      { templatesDir: tmpDir, layout: false, noCache: true },
    );
    expect(fresh.html).toBe("v2:ok");
  });

  test("[S008-TPL] debería generar texto plano automáticamente desde HTML cuando no existe .txt", () => {
    fs.writeFileSync(
      path.join(tmpDir, "auto-txt.html"),
      `<!DOCTYPE html><html><head><style>body{color:red;}</style></head><body><div style="display: none;">Preheader oculto</div><h1>Hola &amp; bienvenido</h1><p>Visita <a href="https://ejemplo.com/emitir">Emitir ahora</a> o <a href="https://ejemplo.com">https://ejemplo.com</a>.</p></body></html>`,
      "utf8",
    );

    const rendered = renderTemplate(
      "auto-txt",
      {},
      { templatesDir: tmpDir, layout: false },
    );

    expect(rendered.text).not.toContain("color:red");
    expect(rendered.text).not.toContain("Preheader oculto");
    expect(rendered.text).toContain("Hola & bienvenido");
    expect(rendered.text).toContain("Emitir ahora (https://ejemplo.com/emitir)");
    expect(rendered.text).toContain("https://ejemplo.com");
    expect(rendered.text).not.toContain("https://ejemplo.com (https://ejemplo.com)");

    expect(htmlToPlainText("")).toBe("");
  });
});
