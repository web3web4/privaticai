// The artifact preview: Markdown into HTML, made by markdown-it and cleaned by DOMPurify. Both are
// vendored here as dependency-free browser bundles, so the board stays offline and serves them under
// its own content security policy.
//
// Three rules are the board's own, because they are how a card reads rather than how CommonMark
// reads: a task marker leads its item with a tick instead of a checkbox, a link the reader cannot
// follow is shown as a path instead of pointed at, and a picture is named instead of fetched.
//
// Without a window there is nothing to clean raw HTML with, so raw HTML is escaped instead and the
// server sends no images either way. The three rules run in both modes, which is what lets
// `node --test engineering-standards/task-plans/board.test.mjs` check them without a browser.

import MarkdownIt from "./markdown-it.mjs";
import DOMPurify from "./purify.mjs";
import { esc } from "./view.mjs";

const TICKS = { done: "☑", open: "☐" };
const BOXES = { done: ["x", "X"], open: [" "] };
const ALIGN = { left: "left", center: "center", right: "right" };

// What an artifact may ask the browser to draw. Anything outside these lists is dropped, so no
// script, no style attribute, no event handler and no form survives the preview.
const SHARED = {
  ALLOWED_ATTR: ["href", "title", "target", "rel", "class", "data-align"],
  ALLOW_DATA_ATTR: false,
  KEEP_CONTENT: true,
};
const INLINE_TAGS = ["a", "br", "code", "del", "em", "kbd", "s", "span", "strong"];
const CLEAN = {
  ...SHARED,
  ALLOWED_TAGS: [
    ...INLINE_TAGS, "blockquote", "details", "div", "h1", "h2", "h3", "h4", "h5", "h6", "hr", "li", "ol", "p", "pre",
    "summary", "table", "tbody", "td", "tfoot", "th", "thead", "tr", "ul",
  ],
};
// One line of text (a note, a Plan step) sits inside a block of the page, so it may not bring its own.
const CLEAN_INLINE = { ...SHARED, ALLOWED_TAGS: INLINE_TAGS };
const FOLLOWABLE = /^https?:\/\//i;

// The classes the board itself puts on the preview: a path the reader cannot open, a named picture,
// the box a wide table scrolls in.
// An artifact's own class names are dropped, so a document cannot borrow the page's layout.
const BOARD_CLASSES = new Set(["linktext", "path", "image", "tablewrap"]);

/** A column alignment arrives from markdown-it as a style attribute; it leaves as a data attribute. */
function alignColumns(state) {
  for (const token of state.tokens) {
    if (token.tag !== "th" && token.tag !== "td") continue;
    const style = token.attrGet("style") || "";
    const match = /text-align:\s*(left|center|right)/.exec(style);
    token.attrs = (token.attrs || []).filter(([name]) => name !== "style");
    if (match) token.attrSet("data-align", ALIGN[match[1]]);
  }
}

/** http(s) opens in a new tab; anything the browser cannot follow from here is shown as a path. */
function linkPolicy(state) {
  for (const token of state.tokens) {
    if (token.type !== "inline" || !token.children) continue;
    const children = token.children;
    for (let i = 0; i < children.length; i++) {
      const open = children[i];
      if (open.type !== "link_open") continue;
      const href = open.attrGet("href") || "";
      if (FOLLOWABLE.test(href)) {
        open.attrSet("target", "_blank");
        open.attrSet("rel", "noopener noreferrer");
        continue;
      }
      // The board serves no repository file, so a relative link is shown as its own text and path.
      let depth = 1;
      let end = i + 1;
      while (end < children.length && depth > 0) {
        depth += children[end].nesting;
        if (depth) end++;
      }
      open.type = "span_open";
      open.tag = "span";
      open.attrs = [["class", "linktext"]];
      if (end < children.length) {
        children[end].type = "span_close";
        children[end].tag = "span";
        children[end].attrs = [];
      }
      const gap = new state.Token("text", "", 0);
      gap.content = " ";
      const path = new state.Token("code_inline", "code", 0);
      path.attrs = [["class", "path"]];
      path.content = href;
      children.splice(end + 1, 0, gap, path);
      i = end + 1;
    }
  }
}

/** `[x]`, `[X]`, `[ ]` and a GitHub task checkbox all lead the line with a tick. */
function taskMarkers(state) {
  for (let i = 0; i < state.tokens.length; i++) {
    const token = state.tokens[i];
    if (token.type !== "inline" || !token.children || !token.children.length) continue;
    // A task only ever leads a line: the first paragraph of a list item, or of a blockquote.
    const leads =
      token.level > 0 && state.tokens[i - 1]?.type === "paragraph_open" &&
      (state.tokens[i - 2]?.type === "list_item_open" || state.tokens[i - 2]?.type === "blockquote_open");
    if (!leads) continue;

    const children = token.children;
    const first = children[0];
    if (first?.type === "text") {
      const box = first.content.slice(0, 3);
      const tick = Object.keys(BOXES).find((key) => box[0] === "[" && box[2] === "]" && BOXES[key].includes(box[1]));
      if (tick && first.content.length > 3) {
        first.content = `${TICKS[tick]} ${first.content.slice(4).replace(/^[ \t]+/, "")}`;
        continue;
      }
    }
    const open = children.findIndex((child) => child.type === "checkbox_open");
    if (open === -1) continue;
    const close = children.findIndex((child) => child.type === "checkbox_close");
    const done = children.some((child) => child.type === "checkbox" && child.attrGet("checked") !== null);
    const tick = new state.Token("text", "", 0);
    tick.content = done ? TICKS.done : TICKS.open;
    children.splice(open, close - open + 1, tick);
  }
}

/** A picture the board cannot serve is named, with its path, so the reader knows it is missing. */
function nameImages(tokens, idx) {
  const token = tokens[idx];
  const alt = (token.content || "").trim();
  const href = (token.attrGet("src") || "").trim();
  if (!alt && !href) return "";
  return `<span class=image>${esc(alt || "image")}${href ? ` <code class=path>${esc(href)}</code>` : ""}</span>`;
}

/** A wide table scrolls in its own box, so the table keeps its own layout and its table semantics. */
function wrapTables(md) {
  md.renderer.rules.table_open = (tokens, idx, options, _env, self) =>
    `<div class=tablewrap>${self.renderToken(tokens, idx, options)}`;
  md.renderer.rules.table_close = (tokens, idx, options, _env, self) => `${self.renderToken(tokens, idx, options)}</div>`;
}

function parser(html) {
  const md = new MarkdownIt("default", { html, linkify: false, breaks: true });
  wrapTables(md);
  md.core.ruler.push("board_align", alignColumns);
  md.core.ruler.push("board_links", linkPolicy);
  md.core.ruler.push("board_tasks", taskMarkers);
  md.renderer.rules.image = nameImages;
  return md;
}

/**
 * A renderer for one window. With no window the same rules apply, but raw HTML is escaped rather
 * than cleaned, which is what the Node tests run against.
 */
export function createRenderer(win) {
  const purifier = win?.document ? DOMPurify(win) : null;
  const safe = Boolean(purifier?.isSupported);
  const md = parser(safe);
  if (safe) {
    // Raw HTML skips the Markdown link rule, so the same policy is enforced on what is left: an
    // address the page can follow opens in a new tab with no opener, and any other link is inert.
    purifier.addHook("afterSanitizeAttributes", (node) => {
      if (node.nodeName === "A" && FOLLOWABLE.test(node.getAttribute("href") ?? "")) {
        node.setAttribute("target", "_blank");
        node.setAttribute("rel", "noopener noreferrer");
      } else {
        for (const name of ["href", "target", "rel"]) node.removeAttribute(name);
      }
      if (!node.classList) return;
      for (const name of [...node.classList]) if (!BOARD_CLASSES.has(name)) node.classList.remove(name);
      if (!node.className) node.removeAttribute("class");
    });
  }
  const clean = (config) => (safe ? (html) => purifier.sanitize(html, config) : (html) => html);
  const block = clean(CLEAN);
  const line = clean(CLEAN_INLINE);
  return {
    render: (source) => block(md.render(String(source ?? ""))),
    renderInline: (source) => line(md.renderInline(String(source ?? ""))),
  };
}
