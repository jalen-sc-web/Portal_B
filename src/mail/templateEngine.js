import fs from "node:fs";
import path from "node:path";
import { MAIL_TEMPLATES_DIR, getEmailLogoSource } from "./mailConfig.js";

const SAFE_TEMPLATE_NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9/_-]*$/;
const HTML_ESCAPE_MAP = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

const templateCache = new Map();

const decodeHtmlEntities = (value) =>
  String(value || "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&middot;/gi, "·")
    .replace(/&copy;/gi, "©")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&amp;/gi, "&");

export const htmlToPlainText = (html) => {
  if (!html) return "";

  let cleaned = String(html)
    .replace(/<head[\s\S]*?<\/head>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(
      /<div[^>]*style="[^"]*display\s*:\s*none[^"]*"[^>]*>[\s\S]*?<\/div>/gi,
      "",
    );

  cleaned = cleaned.replace(
    /<a\b[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi,
    (_match, rawHref, rawLabel) => {
      const href = decodeHtmlEntities(rawHref).trim();
      const label = decodeHtmlEntities(rawLabel.replace(/<[^>]+>/g, ""))
        .replace(/\s+/g, " ")
        .trim();
      if (!href) return label;
      if (!label || label === href) return href;
      return `${label} (${href})`;
    },
  );

  cleaned = cleaned
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(td|th)>/gi, " | ")
    .replace(/<\/(p|div|h[1-6]|tr|li)>/gi, "\n")
    .replace(/<[^>]+>/g, "");

  cleaned = decodeHtmlEntities(cleaned);

  return cleaned
    .split(/\r?\n/)
    .map((line) =>
      line
        .replace(/[ \t\f\v]+/g, " ")
        .replace(/\s*\|\s*/g, " | ")
        .replace(/^(?:\|\s*)+|(?:\s*\|)+$/g, "")
        .trim(),
    )
    .filter((line) => line.length > 0)
    .join("\n")
    .trim();
};

export const escapeHtml = (value) => {
  if (value === null || value === undefined) {
    return "";
  }
  return String(value).replace(/[&<>"']/g, (char) => HTML_ESCAPE_MAP[char]);
};

export const clearTemplateCache = () => {
  templateCache.clear();
};

const assertSafeTemplateName = (name) => {
  if (typeof name !== "string" || !name.trim()) {
    throw new Error("El nombre de la plantilla es obligatorio.");
  }
  const normalized = name.trim().replace(/\\/g, "/");
  if (
    normalized.includes("..") ||
    normalized.startsWith("/") ||
    !SAFE_TEMPLATE_NAME_RE.test(normalized)
  ) {
    throw new Error(`Nombre de plantilla inválido: '${name}'.`);
  }
  return normalized;
};

const resolveSafeFilePath = (templatesDir, relativePath) => {
  const baseDir = path.resolve(templatesDir);
  const fullPath = path.resolve(baseDir, relativePath);
  const prefix = baseDir.endsWith(path.sep) ? baseDir : `${baseDir}${path.sep}`;
  if (!fullPath.startsWith(prefix)) {
    throw new Error(`Ruta de plantilla fuera del directorio permitido: '${relativePath}'.`);
  }
  return fullPath;
};

const readTemplateFile = (filePath, { noCache = false } = {}) => {
  if (!noCache && templateCache.has(filePath)) {
    return templateCache.get(filePath);
  }
  const content = fs.readFileSync(filePath, "utf8");
  if (!noCache) {
    templateCache.set(filePath, content);
  }
  return content;
};

const resolvePartialPath = (partialName, templatesDir, extension) => {
  const safeName = assertSafeTemplateName(partialName);
  const ext = `.${extension}`;

  const candidates = safeName.includes("/")
    ? [safeName.endsWith(ext) ? safeName : `${safeName}${ext}`]
    : [
        `partials/${safeName}${ext}`,
        `${safeName}${ext}`,
      ];

  for (const candidate of candidates) {
    const resolved = resolveSafeFilePath(templatesDir, candidate);
    if (fs.existsSync(resolved)) {
      return resolved;
    }
  }

  throw new Error(
    `Partial '${partialName}' (.${extension}) no encontrado en '${templatesDir}'.`,
  );
};

const isTruthy = (value) => {
  if (Array.isArray(value)) {
    return value.length > 0;
  }
  return Boolean(value);
};

const getByPath = (target, segments) => {
  let current = target;
  for (const segment of segments) {
    if (current === null || current === undefined) {
      return undefined;
    }
    if (typeof current === "object" && Object.hasOwn(current, segment)) {
      current = current[segment];
    } else {
      return undefined;
    }
  }
  return current;
};

const parseLiteral = (expr) => {
  if (
    (expr.startsWith('"') && expr.endsWith('"') && expr.length >= 2) ||
    (expr.startsWith("'") && expr.endsWith("'") && expr.length >= 2)
  ) {
    return {
      isLiteral: true,
      value: expr
        .slice(1, -1)
        .replace(/\\(["'\\])/g, "$1"),
    };
  }
  if (expr === "true") return { isLiteral: true, value: true };
  if (expr === "false") return { isLiteral: true, value: false };
  if (expr === "null") return { isLiteral: true, value: null };
  if (/^-?\d+(\.\d+)?$/.test(expr)) {
    return { isLiteral: true, value: Number(expr) };
  }
  return { isLiteral: false, value: undefined };
};

const resolveExpression = (rawExpr, scopes) => {
  const expr = String(rawExpr || "").trim();
  if (!expr) return undefined;

  const literal = parseLiteral(expr);
  if (literal.isLiteral) {
    return literal.value;
  }

  if (expr === "this" || expr === ".") {
    return scopes.length > 0 ? scopes[scopes.length - 1].data : undefined;
  }

  if (expr === "@index" || expr === "@first" || expr === "@last") {
    const metaKey = expr.slice(1);
    for (let i = scopes.length - 1; i >= 0; i -= 1) {
      const meta = scopes[i].meta;
      if (meta && Object.hasOwn(meta, metaKey)) {
        return meta[metaKey];
      }
    }
    return undefined;
  }

  let workingExpr = expr;
  let upCount = 0;
  while (workingExpr.startsWith("../")) {
    upCount += 1;
    workingExpr = workingExpr.slice(3);
  }

  if (upCount > 0) {
    const targetIndex = scopes.length - 1 - upCount;
    if (targetIndex < 0) return undefined;
    if (!workingExpr || workingExpr === "this" || workingExpr === ".") {
      return scopes[targetIndex].data;
    }
    const segments = workingExpr.split(".").filter(Boolean);
    return getByPath(scopes[targetIndex].data, segments);
  }

  const segments = workingExpr.split(".").filter(Boolean);
  if (segments.length === 0) return undefined;

  const firstKey = segments[0];
  for (let i = scopes.length - 1; i >= 0; i -= 1) {
    const scopeData = scopes[i].data;
    if (
      scopeData !== null &&
      typeof scopeData === "object" &&
      Object.hasOwn(scopeData, firstKey)
    ) {
      return getByPath(scopeData, segments);
    }
  }

  return undefined;
};

const parsePartialArgs = (argsRaw, scopes) => {
  const args = {};
  const input = String(argsRaw || "").trim();
  if (!input) return args;

  let i = 0;
  while (i < input.length) {
    while (i < input.length && /\s/.test(input[i])) i += 1;
    if (i >= input.length) break;

    const eqIndex = input.indexOf("=", i);
    if (eqIndex === -1) break;

    const key = input.slice(i, eqIndex).trim();
    i = eqIndex + 1;

    while (i < input.length && /\s/.test(input[i])) i += 1;
    if (i >= input.length) break;

    let rawValue = "";
    const quote = input[i];
    if (quote === '"' || quote === "'") {
      let j = i + 1;
      while (j < input.length) {
        if (input[j] === "\\" && j + 1 < input.length) {
          j += 2;
          continue;
        }
        if (input[j] === quote) {
          break;
        }
        j += 1;
      }
      rawValue = input.slice(i, j + 1);
      i = j + 1;
    } else {
      let j = i;
      while (j < input.length && !/\s/.test(input[j])) j += 1;
      rawValue = input.slice(i, j);
      i = j;
    }

    if (key) {
      args[key] = resolveExpression(rawValue, scopes);
    }
  }

  return args;
};

const parseTemplate = (template) => {
  const root = { type: "root", body: [] };
  const stack = [root];

  const pushNode = (node) => {
    const top = stack[stack.length - 1];
    if (top.inElse) {
      top.elseBody.push(node);
    } else {
      top.body.push(node);
    }
  };

  let cursor = 0;
  while (cursor < template.length) {
    const openIdx = template.indexOf("{{", cursor);
    if (openIdx === -1) {
      pushNode({ type: "text", value: template.slice(cursor) });
      break;
    }

    if (openIdx > cursor) {
      pushNode({ type: "text", value: template.slice(cursor, openIdx) });
    }

    if (template.startsWith("{{{", openIdx)) {
      const closeRawIdx = template.indexOf("}}}", openIdx + 3);
      if (closeRawIdx === -1) {
        pushNode({ type: "text", value: template.slice(openIdx) });
        break;
      }
      const rawExpr = template.slice(openIdx + 3, closeRawIdx).trim();
      pushNode({ type: "raw", expr: rawExpr });
      cursor = closeRawIdx + 3;
      continue;
    }

    const closeIdx = template.indexOf("}}", openIdx + 2);
    if (closeIdx === -1) {
      pushNode({ type: "text", value: template.slice(openIdx) });
      break;
    }

    const tag = template.slice(openIdx + 2, closeIdx).trim();
    cursor = closeIdx + 2;

    if (!tag || tag.startsWith("!")) {
      continue;
    }

    if (tag.startsWith(">")) {
      const partialContent = tag.slice(1).trim();
      const firstSpace = partialContent.search(/\s/);
      const name =
        firstSpace === -1
          ? partialContent
          : partialContent.slice(0, firstSpace);
      const argsRaw =
        firstSpace === -1 ? "" : partialContent.slice(firstSpace + 1).trim();
      pushNode({ type: "partial", name, argsRaw });
      continue;
    }

    if (tag.startsWith("#if ")) {
      const node = {
        type: "if",
        expr: tag.slice(4).trim(),
        body: [],
        elseBody: [],
        inElse: false,
      };
      pushNode(node);
      stack.push(node);
      continue;
    }

    if (tag.startsWith("#unless ")) {
      const node = {
        type: "unless",
        expr: tag.slice(8).trim(),
        body: [],
        elseBody: [],
        inElse: false,
      };
      pushNode(node);
      stack.push(node);
      continue;
    }

    if (tag.startsWith("#each ")) {
      const node = {
        type: "each",
        expr: tag.slice(6).trim(),
        body: [],
        elseBody: [],
        inElse: false,
      };
      pushNode(node);
      stack.push(node);
      continue;
    }

    if (tag === "else") {
      if (stack.length <= 1) {
        throw new Error("Etiqueta {{else}} sin bloque {{#if}}/{{#unless}}/{{#each}} abierto.");
      }
      stack[stack.length - 1].inElse = true;
      continue;
    }

    if (tag === "/if" || tag === "/unless" || tag === "/each") {
      const expectedType = tag.slice(1);
      const top = stack[stack.length - 1];
      if (stack.length <= 1 || top.type !== expectedType) {
        throw new Error(`Etiqueta de cierre {{${tag}}} no coincide con el bloque abierto.`);
      }
      stack.pop();
      continue;
    }

    pushNode({ type: "var", expr: tag });
  }

  if (stack.length > 1) {
    const unclosed = stack[stack.length - 1];
    throw new Error(`Bloque {{#${unclosed.type}}} sin etiqueta de cierre.`);
  }

  return root.body;
};

const renderNodes = (nodes, scopes, options) => {
  const {
    escapeByDefault = true,
    templatesDir = MAIL_TEMPLATES_DIR,
    extension = "html",
    noCache = false,
  } = options;

  let output = "";

  for (const node of nodes) {
    switch (node.type) {
      case "text":
        output += node.value;
        break;
      case "raw": {
        const val = resolveExpression(node.expr, scopes);
        output += val === null || val === undefined ? "" : String(val);
        break;
      }
      case "var": {
        const val = resolveExpression(node.expr, scopes);
        if (val === null || val === undefined) {
          break;
        }
        output += escapeByDefault ? escapeHtml(val) : String(val);
        break;
      }
      case "if": {
        const val = resolveExpression(node.expr, scopes);
        const branch = isTruthy(val) ? node.body : node.elseBody;
        output += renderNodes(branch, scopes, options);
        break;
      }
      case "unless": {
        const val = resolveExpression(node.expr, scopes);
        const branch = !isTruthy(val) ? node.body : node.elseBody;
        output += renderNodes(branch, scopes, options);
        break;
      }
      case "each": {
        const list = resolveExpression(node.expr, scopes);
        if (Array.isArray(list) && list.length > 0) {
          for (let index = 0; index < list.length; index += 1) {
            const itemScope = {
              data: list[index],
              meta: {
                index,
                first: index === 0,
                last: index === list.length - 1,
              },
            };
            output += renderNodes(node.body, [...scopes, itemScope], options);
          }
        } else {
          output += renderNodes(node.elseBody, scopes, options);
        }
        break;
      }
      case "partial": {
        const partialPath = resolvePartialPath(
          node.name,
          templatesDir,
          extension,
        );
        const partialContent = readTemplateFile(partialPath, { noCache });
        const partialNodes = parseTemplate(partialContent);
        const args = parsePartialArgs(node.argsRaw, scopes);
        const nextScopes =
          Object.keys(args).length > 0
            ? [...scopes, { data: args, meta: null }]
            : scopes;
        output += renderNodes(partialNodes, nextScopes, options);
        break;
      }
      default:
        break;
    }
  }

  return output;
};

export const renderString = (template, data = {}, options = {}) => {
  const source = typeof template === "string" ? template : String(template || "");
  const nodes = parseTemplate(source);
  const scopes = [{ data: data || {}, meta: null }];
  return renderNodes(nodes, scopes, options);
};

export const renderTemplate = (templateName, data = {}, options = {}) => {
  const {
    layout = "base",
    templatesDir = MAIL_TEMPLATES_DIR,
    noCache = false,
  } = options;

  const safeName = assertSafeTemplateName(templateName);
  const logoInfo = getEmailLogoSource();
  const enrichedData = {
    logoSrc: logoInfo.src,
    logoIsCid: logoInfo.useCid,
    currentYear: new Date().getFullYear(),
    ...data,
  };

  const htmlFilePath = resolveSafeFilePath(templatesDir, `${safeName}.html`);
  const htmlTemplate = readTemplateFile(htmlFilePath, { noCache });
  const renderedBodyHtml = renderString(htmlTemplate, enrichedData, {
    escapeByDefault: true,
    templatesDir,
    extension: "html",
    noCache,
  });

  let html = renderedBodyHtml;
  if (layout !== false && layout !== null) {
    const safeLayout = assertSafeTemplateName(String(layout));
    const layoutPath = resolveSafeFilePath(
      templatesDir,
      `layouts/${safeLayout}.html`,
    );
    if (fs.existsSync(layoutPath)) {
      const layoutTemplate = readTemplateFile(layoutPath, { noCache });
      html = renderString(
        layoutTemplate,
        {
          ...enrichedData,
          body: renderedBodyHtml,
        },
        {
          escapeByDefault: true,
          templatesDir,
          extension: "html",
          noCache,
        },
      );
    }
  }

  let text = "";
  const txtFilePath = resolveSafeFilePath(templatesDir, `${safeName}.txt`);
  if (fs.existsSync(txtFilePath)) {
    const txtTemplate = readTemplateFile(txtFilePath, { noCache });
    text = renderString(txtTemplate, enrichedData, {
      escapeByDefault: false,
      templatesDir,
      extension: "txt",
      noCache,
    });
  } else {
    text = htmlToPlainText(html);
  }

  return { html, text };
};

export default {
  escapeHtml,
  htmlToPlainText,
  clearTemplateCache,
  renderString,
  renderTemplate,
};
