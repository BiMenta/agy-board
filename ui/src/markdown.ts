import { escapeHtml } from "./utils.js";

function renderInlineMarkdown(escapedText: string): string {
  // Protect inline code spans first so formatting inside backticks stays literal
  const codeSlots: string[] = [];
  let s = escapedText.replace(/`([^`\n]+)`/g, (_m, code: string) => {
    const idx = codeSlots.length;
    codeSlots.push(`<code>${code}</code>`);
    return `\u0000CODE${idx}\u0000`;
  });

  // Safe Markdown links: [label](https://...)
  s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_m, label: string, url: string) => {
    return `<a href="${url}" target="_blank" rel="noopener noreferrer">${label}</a>`;
  });

  // Bold, italic, strikethrough
  s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  s = s.replace(/~~([^~]+)~~/g, "<del>$1</del>");
  s = s.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, "$1<em>$2</em>");

  // Restore inline code spans
  s = s.replace(/\u0000CODE(\d+)\u0000/g, (_m, idxStr: string) => codeSlots[Number(idxStr)] || "");
  return s;
}

/**
 * Zero-dependency, XSS-safe Markdown renderer for task dossiers.
 * Escapes all raw HTML first before applying block/inline Markdown syntax.
 */
export function renderMarkdownSafe(raw: string): string {
  const src = (raw || "").replace(/\r\n?/g, "\n").trim();
  if (!src) {
    return `<div class="md-empty">暂无任务描述，点击「编辑」补充方案要点、代码块或验收清单...</div>`;
  }

  const lines = src.split("\n");
  const out: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Fenced code block
    const fence = line.match(/^\s*```([a-zA-Z0-9_-]*)\s*$/);
    if (fence) {
      const lang = fence[1] || "";
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      out.push(
        `<pre class="md-pre">${lang ? `<span class="md-lang">${escapeHtml(lang)}</span>` : ""}<code>${escapeHtml(codeLines.join("\n"))}</code></pre>`
      );
      continue;
    }

    // Blank line
    if (!line.trim()) {
      i++;
      continue;
    }

    // Horizontal rule
    if (/^\s*(?:---+|___+|\*\*\*+)\s*$/.test(line)) {
      out.push(`<hr class="md-hr" />`);
      i++;
      continue;
    }

    // Heading (# / ## / ###)
    const heading = line.match(/^\s*(#{1,4})\s+(.+)$/);
    if (heading) {
      const lvl = Math.min(4, heading[1].length);
      out.push(`<h${lvl + 1} class="md-h md-h${lvl}">${renderInlineMarkdown(escapeHtml(heading[2].trim()))}</h${lvl + 1}>`);
      i++;
      continue;
    }

    // Blockquote
    if (/^\s*>\s?/.test(line)) {
      const qLines: string[] = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        qLines.push(lines[i].replace(/^\s*>\s?/, ""));
        i++;
      }
      out.push(`<blockquote class="md-quote">${qLines.map((q) => renderInlineMarkdown(escapeHtml(q))).join("<br/>")}</blockquote>`);
      continue;
    }

    // Unordered list or checklist
    if (/^\s*[-*+]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        const body = lines[i].replace(/^\s*[-*+]\s+/, "");
        const chk = body.match(/^\[([ xX])\]\s+(.*)$/);
        if (chk) {
          const done = chk[1].toLowerCase() === "x";
          items.push(
            `<li class="md-chk ${done ? "is-done" : ""}"><span class="md-chk-box">${done ? "✓" : ""}</span><span>${renderInlineMarkdown(escapeHtml(chk[2]))}</span></li>`
          );
        } else {
          items.push(`<li>${renderInlineMarkdown(escapeHtml(body))}</li>`);
        }
        i++;
      }
      out.push(`<ul class="md-ul">${items.join("")}</ul>`);
      continue;
    }

    // Ordered list
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        const body = lines[i].replace(/^\s*\d+\.\s+/, "");
        items.push(`<li>${renderInlineMarkdown(escapeHtml(body))}</li>`);
        i++;
      }
      out.push(`<ol class="md-ol">${items.join("")}</ol>`);
      continue;
    }

    // Paragraph (collect consecutive plain lines)
    const pLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^\s*(?:```|#{1,4}\s|>\s?|[-*+]\s|\d+\.\s|---+|___+|\*\*\*+)/.test(lines[i])
    ) {
      pLines.push(lines[i]);
      i++;
    }
    out.push(`<p class="md-p">${pLines.map((pl) => renderInlineMarkdown(escapeHtml(pl))).join("<br/>")}</p>`);
  }

  return `<div class="md-preview">${out.join("")}</div>`;
}
