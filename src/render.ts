/**
 * SVG-Rendering. Bewusst ohne Fremdbibliothek — nur DOM.
 *
 * Optik: gefuellte, sich verjuengende Bezier-Aeste (iMindMap-Anmutung),
 * Knoten als farbige Pillen, Text mit automatischem Zeilenumbruch.
 */

import {
  MindMapDoc,
  MindNode,
  NodeShape,
  BRANCH_COLORS,
  childrenOf,
  colorOf,
  depthOf,
  rootNode,
  sideOf,
  visibleNodes,
  NodeSize,
} from "./model";
import { Size } from "./layout";

export const SVG_NS = "http://www.w3.org/2000/svg";

export function svgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number> = {}
): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  return el;
}

/* ------------------------------------------------------------------ */
/* Textmessung + Umbruch                                               */
/* ------------------------------------------------------------------ */

export interface NodeStyle {
  fontSize: number;
  fontWeight: number;
  padX: number;
  padY: number;
  maxWidth: number;
  lineHeight: number;
}

/**
 * Die vier festen Größenstufen.
 *
 * ⚠️ `normal` und `gross` sind bewusst GENAU die Werte, die bisher für Tiefe 2+
 * und Tiefe 1 galten — „die beiden aktuellen inklusive" (Ansage 29.08.2026).
 * Wer eine Karte umstellt, sieht dadurch keinen Sprung.
 */
const SIZE_STYLES: Record<NodeSize, NodeStyle> = {
  klein: { fontSize: 11.5, fontWeight: 500, padX: 9, padY: 5.5, maxWidth: 165, lineHeight: 15 },
  normal: { fontSize: 13.5, fontWeight: 500, padX: 12, padY: 7.5, maxWidth: 195, lineHeight: 18 },
  gross: { fontSize: 15.5, fontWeight: 650, padX: 15, padY: 9.5, maxWidth: 215, lineHeight: 20 },
  "sehr-gross": { fontSize: 19, fontWeight: 700, padX: 20, padY: 13, maxWidth: 260, lineHeight: 24 },
  // Seit 1.24.0 (Wunsch 22.10.2026): „Klein" echt kleiner, „Sehr groß" echt größer.
  // Eigene Werte — wer schon „klein" oder „sehr-gross" trägt, sieht aus wie immer.
  xs: { fontSize: 9.5, fontWeight: 500, padX: 7, padY: 4, maxWidth: 145, lineHeight: 12.5 },
  xl: { fontSize: 28, fontWeight: 750, padX: 28, padY: 18, maxWidth: 380, lineHeight: 35 },
};

/**
 * Aus den Plugin-Einstellungen (seit 1.24.0). `sizes: "alt"` zeichnet die neuen
 * Stufen wie die alten · `highlight: false` = wie vor 1.24 (kein Hervorheben).
 */
const LOOK = {
  highlight: true,
  sizes: "neu" as "neu" | "alt",
  /** Seit 1.25.0: Markdown in der Blase zeichnen (fett, Code, Links …). */
  md: true,
  /** Bilder in der Blase — `res` macht aus `bild.png`/URL eine ladbare Adresse. */
  img: false,
  res: undefined as ((src: string) => string | null) | undefined,
  /** Formeln `$…$` — `tex` liefert das fertige, gemessene Element (Obsidians MathJax). */
  math: false,
  tex: undefined as ((tex: string, px: number) => { el: HTMLElement; w: number; h: number } | null) | undefined,
  /** Farbpalette (seit 1.27.3), Schlüssel aus `PALETTES`. */
  palette: "standard",
};
/** Stand der Einstellungen — gehört in jeden Zwischenspeicher-Schlüssel. */
let lookVer = 0;
export function configureLook(o: Partial<typeof LOOK>): void {
  Object.assign(LOOK, o);
  lookVer++;
  segCache.clear();
  paletteMap.clear();
  const farben = PALETTES[LOOK.palette]?.farben;
  if (farben) BRANCH_COLORS.forEach((h, i) => paletteMap.set(h, farben[i]));
}

/**
 * Farbpaletten (seit 1.27.3): dieselben 10 Stellen wie `BRANCH_COLORS`, jede
 * Farbe mit derselben Helligkeit wie die Standardfarbe dort — Kontrast zu Text
 * und zwischen Nachbarn bleibt (Abweichung höchstens 0,8 %), nur der Farbton
 * ist ein anderer. Getauscht wird NUR beim Zeichnen: die Datei behält die
 * Standardfarben, „Standard“ stellt alles exakt wieder her.
 */
export const PALETTES: Record<string, { name: string; farben?: string[] }> = {
  standard: { name: "Standard" },
  trend: { name: "Trendfarben", farben: ["#e6516b", "#fd8779", "#e2cb33", "#92bb56", "#4dbbb0", "#639dd8", "#696baf", "#b061a3", "#966b58", "#696a6c"] },
  erde: { name: "Erde & Garten", farben: ["#d7624a", "#dd9c3b", "#f2c451", "#95ba5b", "#6bb8a8", "#6b9dca", "#8463a8", "#c05990", "#906e52", "#5b6f68"] },
  juwel: { name: "Juwelen", farben: ["#eb4e5b", "#f29239", "#ecc73f", "#58c27d", "#3fbcb5", "#5b97fd", "#8d53d7", "#d3449b", "#9b6a3b", "#616b7a"] },
  retro: { name: "Retro", farben: ["#e75638", "#f58f48", "#f3c450", "#a5b758", "#5eb9b4", "#6a9cd8", "#8d5daf", "#c95388", "#956c4f", "#626b75"] },
};
const paletteMap = new Map<string, string>();
/** Gespeicherte (Standard-)Farbe → Farbe der gewählten Palette; Eigene bleiben. */
export function paletteColor(hex: string): string {
  return paletteMap.size ? paletteMap.get(hex.toLowerCase()) ?? hex : hex;
}

/* ------------------------------------------------------------------ */
/* Markdown in der Blase (seit 1.25.0)                                 */
/* ------------------------------------------------------------------ */

// Auszeichnung eines Textstücks als Bits.
const B = 1, I = 2, S = 4, C = 8, M = 16, IMG = 32, MATH = 64, NUM = 128; // NUM = list number, drawn grey
/** Ein Stück Text mit EINER Auszeichnung; `sp` = Leerzeichen davor. */
export interface Seg { t: string; f: number; href?: string; src?: string; sp?: boolean; c?: string }
const MONO = 'Menlo, Consolas, "Source Code Pro", monospace';

// Gruppen: 2 fett · 3 durch · 4 markiert · 5 code · 7 kursiv · 8 ![[bild]] ·
// 9/10 ![alt](url) · <img> · 11/12 [[ziel|name]] · 13/14 [text](url) · 15 URL · 16 $formel$
const MD =
  /(\*\*|__)(.+?)\1|~~(.+?)~~|==(.+?)==|`([^`]+)`|([*_])(?![\s*_])(.*?[^\s*_])\6(?![\w*])|!\[\[([^\]|]+)(?:\|[^\]]*)?\]\]|!\[([^\]]*)\]\(([^)\s]+)[^)]*\)|<img\b[^>]*>|\[\[([^\]|]+)(?:\|([^\]]+))?\]\]|\[([^\]]+)\]\(([^)\s]+)[^)]*\)|(https?:\/\/[^\s<>()]+)|\$(?=\S)([^$\n]*?[^\s$])\$(?![\w$])|<(i|em|b|strong|s|del|mark)>(.+?)<\/\17>|<(?:span|font)\b([^>]*)>(.+?)<\/(?:span|font)>|<\/?[a-z][^>]*>/.source;
// 17/18 <i>…</i> and friends · 19/20 <span style="color:…"> or <font color> · any other tag: hidden, its text stays
const HTML_TAG = /<\/?[a-z][^>]*>/i;
/** Schneller Vorfilter: ohne diese Zeichen gibt es nichts auszuzeichnen. */
const HAT_MD = /[*_~=`[<$]|https?:/;

function parseMd(s: string, f: number, href: string | undefined, out: Seg[], c?: string): void {
  const rx = new RegExp(MD, "g"); // eigener Zähler je Ebene (rekursiv)
  const plain = (t: string, h = href) => t && out.push({ t, f, href: h, c });
  let i = 0;
  let m: RegExpExecArray | null;
  while ((m = rx.exec(s))) {
    // *kursiv* und $Formel$ nicht direkt hinter Buchstabe/Ziffer (oder * bzw. $) — steht hier statt als Lookbehind in MD, den iOS vor 16.4 nicht kennt.
    const vor = m.index > 0 ? s[m.index - 1] : "";
    if ((m[6] !== undefined && /[\w*]/.test(vor)) || (m[16] !== undefined && /[\w$]/.test(vor))) {
      rx.lastIndex = m.index + 1;
      continue;
    }
    plain(s.slice(i, m.index));
    i = rx.lastIndex;
    if (m[2] !== undefined) parseMd(m[2], f | B, href, out, c);
    else if (m[3] !== undefined) parseMd(m[3], f | S, href, out, c);
    else if (m[4] !== undefined) parseMd(m[4], f | M, href, out, c);
    else if (m[5] !== undefined) out.push({ t: m[5], f: f | C, href, c });
    else if (m[7] !== undefined) parseMd(m[7], f | I, href, out, c);
    else if (m[17] !== undefined) {
      const tag = m[17];
      parseMd(m[18], f | (tag === "i" || tag === "em" ? I : tag === "b" || tag === "strong" ? B : tag === "mark" ? M : S), href, out, c);
    } else if (m[20] !== undefined) {
      // colour from style="color:…" or color="…" — a plain colour value only (no other CSS gets through)
      const col = /color\s*[:=]\s*["']?\s*(#[0-9a-f]{3,8}|[a-z]+|rgba?\([\d\s,.%]+\))/i.exec(m[19])?.[1];
      parseMd(m[20], f, href, out, col ?? c);
    } else if (m[0][0] === "<" && !/^<img\b/i.test(m[0])) {
      // any other tag: not drawn
    } else if (m[8] !== undefined || m[10] !== undefined || m[0][0] === "<") {
      const src = m[8] ?? m[10] ?? /src=["']([^"']+)/i.exec(m[0])?.[1];
      const url = LOOK.img && src ? LOOK.res?.(src) : null;
      if (url) out.push({ t: "", f: f | IMG, src: url });
      else if (m[8] !== undefined) {
        plain("!");
        plain(m[8], m[8]);
      } // Bilder aus: wie bisher „!name"
      else plain(m[0]);
    } else if (m[11] !== undefined) parseMd(m[12] ?? m[11], f, m[11], out, c);
    else if (m[13] !== undefined) parseMd(m[13], f, m[14], out, c);
    else if (m[15] !== undefined) plain(m[15], m[15]);
    else if (LOOK.math && LOOK.tex) out.push({ t: m[16], f: f | MATH });
    else plain(m[0]);
  }
  plain(s.slice(i));
}

const segCache = new Map<string, Seg[] | null>();
/** Auszeichnung der Blase — `null`, wenn es keine gibt (dann zeichnet alles wie bisher). */
function segsOf(node: MindNode): Seg[] | null {
  const nr = node.num ? node.num + " " : ""; // numbered list item: "1. " in front, grey
  if (!nr && (!LOOK.md || !HAT_MD.test(node.text))) return null;
  const haken = node.check === undefined ? "" : node.check ? "☑ " : "☐ ";
  const key = nr + "\u0000" + haken + node.text;
  let segs = segCache.get(key);
  if (segs === undefined) {
    const out: Seg[] = nr ? [{ t: nr, f: NUM }] : [];
    if (haken) out.push({ t: haken, f: 0 });
    if (LOOK.md) parseMd(node.text.trim(), 0, undefined, out);
    else out.push({ t: displayText({ ...node, check: undefined }), f: 0 });
    segs = out.some((s) => s.f || s.href || s.c) || (LOOK.md && HTML_TAG.test(node.text)) ? out : null;
    segCache.set(key, segs);
  }
  return segs;
}

/** Menü-Beschriftung der Stufen. */
export const SIZE_NAMES: Record<NodeSize, string> = {
  klein: "▫️ Klein",
  normal: "◽ Normal",
  gross: "◻️ Groß",
  "sehr-gross": "⬜ Sehr groß",
  xs: "▫️ Klein",
  xl: "⬜ Sehr groß",
};

export function styleForDepth(depth: number, size?: NodeSize): NodeStyle {
  // Feste Stufe schlägt die Tiefe.
  if (LOOK.sizes === "alt") size = size === "xs" ? "klein" : size === "xl" ? "sehr-gross" : size;
  if (size && SIZE_STYLES[size]) return SIZE_STYLES[size];
  if (depth === 0) return SIZE_STYLES["sehr-gross"];
  if (depth === 1) return SIZE_STYLES.gross;
  return SIZE_STYLES.normal;
}

/**
 * Ist die Blase ganz in ihrer Farbe gefüllt? Bis 1.23 hieß das: Wurzel oder
 * Ebene 1 (Hauptast, loser Zweig). Ohne Hervorhebung bleibt es genau so —
 * bestehende Karten sehen aus wie immer. Hauptäste bleiben gefüllt (Ansage 22.10.2026).
 */
export function isFilled(node: MindNode, depth: number, isRoot: boolean): boolean {
  if (!LOOK.highlight) return isRoot || depth === 1;
  if (node.hl === "fill" || isRoot) return true;
  if (depth !== 1) return false;
  return node.parent !== null || (node.hl !== "off" && node.hl !== "ring");
}

/** Roter Rand (Hervorheben, zweite Art). */
const RING = "#e03131";

/**
 * Blasen, die nur aus dem Text der Notiz stammen (`nt`) — und alles darunter,
 * wenn auch das nur von dort ist. Was in der Karte entstand, bleibt sichtbar,
 * samt dem Weg dorthin.
 */
export function noteOnly(doc: MindMapDoc): Set<string> {
  const weg = new Set<string>();
  const kids = new Map<string, MindNode[]>();
  for (const n of doc.nodes) if (n.parent) kids.set(n.parent, [...(kids.get(n.parent) ?? []), n]);
  const pruefe = (n: MindNode): boolean => {
    let alle = !!n.nt;
    for (const c of kids.get(n.id) ?? []) if (!pruefe(c)) alle = false;
    if (alle) weg.add(n.id);
    return alle;
  };
  for (const n of doc.nodes) if (!n.parent) pruefe(n); // Wurzel und lose Zweige
  weg.delete(rootNode(doc).id);
  return weg;
}

/** Sichtbarer Text: Markdown-Auszeichnung wird nicht mitgezeichnet. */
export function displayText(node: MindNode): string {
  // ⚠️ Ohne Text tritt das Zeichen an SEINE Stelle — sonst wäre die Blase leer
  // und man sähe nur „…". Wer nur ein Zeichen setzt, will genau das sehen
  // (Ansage 29.08.2026). Steht Text da, sitzt das Zeichen darüber.
  // Aufgabe: das Kaestchen steht vor dem Text und wird mitgemessen.
  const haken = node.check === undefined ? "" : node.check ? "☑ " : "☐ ";
  if (!node.text.trim() && node.icon) return haken + node.icon;
  return (
    haken +
    (node.text
      .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2")
      .replace(/\[\[([^\]]+)\]\]/g, "$1")
      .replace(/(\*\*|__)(.*?)\1/g, "$2")
      .replace(/(\*|_)(.*?)\1/g, "$2")
      .replace(/`/g, "")
      .trim() || "…")
  );
}

const FALLBACK_FAMILY = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';

export class TextMeasurer {
  private ctx: CanvasRenderingContext2D | null;
  private cache = new Map<string, { size: Size; lines: string[]; rows?: Seg[][] }>();
  /** Gemessene Breiten je Schrift + Textstück (Markdown-Weg). */
  private widths = new Map<string, number>();
  private fontFamily: string;

  constructor(preferredFamily?: string) {
    const canvas = document.createElement("canvas");
    this.ctx = canvas.getContext("2d");
    this.fontFamily = this.pickFamily(preferredFamily);
  }

  /**
   * Canvas verweigert font-Strings mit `var(…)` — die Zuweisung wird dann still
   * ignoriert und alles wird mit 10px gemessen (Text ragt aus den Knoten).
   * Deshalb: Kandidaten durchprobieren und die Zuweisung gegenpruefen.
   */
  private pickFamily(preferred?: string): string {
    const body = document.body ? getComputedStyle(document.body).fontFamily : "";
    for (const candidate of [preferred, body, FALLBACK_FAMILY]) {
      if (!candidate || candidate.includes("var(")) continue;
      if (!this.ctx) return candidate;
      this.ctx.font = "10px sans-serif";
      this.ctx.font = `400 16px ${candidate}`;
      if (this.ctx.font.includes("16px")) return candidate;
    }
    return FALLBACK_FAMILY;
  }

  /** Nach einem Theme-/Schriftwechsel neu messen. */
  refresh(): void {
    this.clear();
    this.fontFamily = this.pickFamily();
  }

  clear(): void {
    this.cache.clear();
    this.widths.clear();
  }

  /** Breite eines ausgezeichneten Stücks (fett/kursiv/Code messen anders). */
  segW(t: string, f: number, style: NodeStyle): number {
    if (f & IMG) return style.lineHeight;
    if (f & MATH) return LOOK.tex?.(t, style.fontSize)?.w ?? 0;
    const font =
      (f & I ? "italic " : "") +
      (f & B ? Math.max(700, style.fontWeight) : style.fontWeight) +
      ` ${style.fontSize}px ${f & C ? MONO : this.fontFamily}`;
    const key = font + "|" + t;
    let w = this.widths.get(key);
    if (w === undefined) {
      if (this.ctx) {
        this.ctx.font = font;
        w = this.ctx.measureText(t).width * 1.02;
      } else w = t.length * style.fontSize * 0.6;
      this.widths.set(key, w);
    }
    return w + (f & (C | M) ? 4 : 0); // Code/Markiert: Luft für den Hintergrund
  }

  /** Breite einer Zeile aus Stücken. */
  rowW(row: Seg[], style: NodeStyle): number {
    const sp = this.segW(" ", 0, style);
    let w = 0;
    for (const p of row) w += this.segW(p.t, p.f, style) + (p.sp ? sp : 0);
    return w;
  }

  /**
   * Umbruch für ausgezeichneten Text: an Leerzeichen, ein zu langes Wort hart
   * (wie `wrap`). Gleich ausgezeichnete Nachbarn werden danach zu EINEM Stück
   * zusammengelegt — weniger Elemente beim Zeichnen.
   */
  private wrapSegs(segs: Seg[], style: NodeStyle): Seg[][] {
    // 1. Wörter: Stücke ohne Leerzeichen dazwischen gehören zusammen.
    const words: Seg[][] = [];
    let cur: Seg[] = [];
    let gap = false;
    const flush = () => {
      if (cur.length) words.push(cur);
      cur = [];
    };
    for (const s of segs) {
      if (s.f & (IMG | MATH)) {
        if (gap) flush();
        cur.push({ ...s, sp: gap });
        gap = false;
        continue;
      }
      s.t.split(/(\s+)/).forEach((part, k) => {
        if (k % 2) gap = true;
        else if (part) {
          if (gap) flush();
          cur.push({ ...s, t: part, sp: gap && words.length + cur.length > 0 });
          gap = false;
        }
      });
    }
    flush();

    // 2. Zeilen füllen; ein Wort breiter als die Blase zerfällt in Zeichen.
    const sp = this.segW(" ", 0, style);
    const rows: Seg[][] = [];
    let row: Seg[] = [];
    let rw = 0;
    const put = (word: Seg[], ww: number) => {
      let g = word[0].sp ? sp : 0;
      if (row.length && rw + g + ww > style.maxWidth) {
        rows.push(row);
        row = [];
        rw = 0;
      }
      if (!row.length) {
        g = 0;
        word[0] = { ...word[0], sp: false };
      }
      row.push(...word);
      rw += g + ww;
    };
    for (const word of words) {
      const ww = word.reduce((a, p) => a + this.segW(p.t, p.f, style), 0);
      if (ww <= style.maxWidth) put(word, ww);
      else
        for (const p of word)
          Array.from(p.f & (IMG | MATH) ? [p.t] : p.t).forEach((ch, j) =>
            put([{ ...p, t: ch, sp: j === 0 && p.sp }], this.segW(ch, p.f, style))
          );
    }
    if (row.length) rows.push(row);

    // 3. Gleich ausgezeichnete Nachbarn zusammenlegen.
    return rows.slice(0, 6).map((r) =>
      r.reduce<Seg[]>((acc, p) => {
        const q = acc[acc.length - 1];
        if (q && q.f === p.f && q.href === p.href && q.c === p.c && !(p.f & (IMG | MATH))) q.t += (p.sp ? " " : "") + p.t;
        else acc.push({ ...p });
        return acc;
      }, [])
    );
  }

  width(text: string, style: NodeStyle): number {
    if (!this.ctx) return text.length * style.fontSize * 0.6;
    this.ctx.font = `${style.fontWeight} ${style.fontSize}px ${this.fontFamily}`;
    // Kleiner Zuschlag: Emoji und Ligaturen fallen in measureText oft schmaler
    // aus als sie spaeter gezeichnet werden.
    return this.ctx.measureText(text).width * 1.02 + 2;
  }

  /** Bricht den Text an Wortgrenzen um (lange Woerter werden hart getrennt). */
  wrap(text: string, style: NodeStyle): string[] {
    const paragraphs = text.split(/\r?\n/);
    const out: string[] = [];
    for (const para of paragraphs) {
      const words = para.split(/\s+/).filter(Boolean);
      if (!words.length) continue;
      let line = "";
      for (const word of words) {
        const candidate = line ? `${line} ${word}` : word;
        if (this.width(candidate, style) <= style.maxWidth || !line) {
          if (this.width(candidate, style) > style.maxWidth && !line) {
            // Einzelwort zu lang -> hart trennen
            let chunk = "";
            for (const ch of word) {
              if (this.width(chunk + ch, style) > style.maxWidth && chunk) {
                out.push(chunk);
                chunk = ch;
              } else chunk += ch;
            }
            line = chunk;
            continue;
          }
          line = candidate;
        } else {
          out.push(line);
          line = word;
        }
      }
      if (line) out.push(line);
    }
    return out.length ? out.slice(0, 6) : ["…"];
  }

  layout(node: MindNode, depth: number): { size: Size; lines: string[]; style: NodeStyle; rows?: Seg[][] } {
    let style = styleForDepth(depth, node.size);
    const segs = segsOf(node);
    // **bold** must stand out: in bubbles drawn bold anyway (root, main branches, big sizes),
    // the plain words get a lighter weight — only when the text has bold parts (since 1.32.5).
    if (segs?.some((s) => s.f & B) && style.fontWeight >= 600) style = { ...style, fontWeight: 500 };
    const text = segs ? node.text : displayText(node);
    // ⚠️ Die Größenstufe MUSS in den Zwischenspeicher-Schlüssel. Sonst
    // liefert er für denselben Text die Maße der vorigen Stufe und die Blase
    // bleibt optisch hängen. Ebenso der Stand der Einstellungen (Markdown an/aus).
    const key = `${depth}|${node.size ?? "-"}|${segs ? lookVer + "|" + node.check + "|" + (node.num ?? "") + "|" : ""}${text}`;
    const hit = this.cache.get(key);
    if (hit) return { ...hit, style };
    if (segs) {
      const rows = this.wrapSegs(segs, style);
      const lines = rows.map((r) => r.map((p) => (p.sp ? " " : "") + p.t).join(""));
      const w = Math.max(...rows.map((r) => this.rowW(r, style) + 2), 24) + style.padX * 2;
      const h = rows.length * style.lineHeight + style.padY * 2;
      const entry = { size: { w: Math.ceil(w), h: Math.ceil(h) }, lines, rows };
      this.cache.set(key, entry);
      return { ...entry, style };
    }
    const lines = this.wrap(text, style);
    const w = Math.max(...lines.map((l) => this.width(l, style)), 24) + style.padX * 2;
    const h = lines.length * style.lineHeight + style.padY * 2;
    const entry = { size: { w: Math.ceil(w), h: Math.ceil(h) }, lines };
    this.cache.set(key, entry);
    return { ...entry, style };
  }
}

/**
 * Ausgezeichneten Text zeichnen: je Stück ein `tspan` an seiner gemessenen
 * Stelle; Code/Markiert bekommen ein Rechteck dahinter (vor dem Text in `g`),
 * Bilder ein `<image>`, Formeln ein `foreignObject`. Links tragen `data-href`.
 */
function drawRows(
  g: SVGGElement,
  text: SVGTextElement,
  rows: Seg[][],
  style: NodeStyle,
  startY: number,
  measurer: TextMeasurer,
  filled: boolean
): void {
  const sp = measurer.segW(" ", 0, style);
  const lh = style.lineHeight;
  rows.forEach((row, i) => {
    const y = startY + i * lh;
    const mitte = y - style.fontSize * 0.35; // Mitte der Zeile (siehe startY)
    let x = -measurer.rowW(row, style) / 2;
    for (const p of row) {
      if (p.sp) x += sp;
      const w = measurer.segW(p.t, p.f, style);
      if (p.f & IMG) {
        const bild = svgEl("image", { x, y: mitte - lh / 2, width: w, height: lh, preserveAspectRatio: "xMidYMid meet" });
        bild.setAttribute("href", p.src as string);
        g.appendChild(bild);
      } else if (p.f & MATH) {
        const m = LOOK.tex?.(p.t, style.fontSize);
        if (m) {
          const fo = svgEl("foreignObject", { x, y: mitte - m.h / 2, width: m.w, height: m.h, class: "mms-math" });
          fo.appendChild(m.el.cloneNode(true));
          g.appendChild(fo);
        }
      } else {
        if (p.f & (C | M))
          g.appendChild(
            svgEl("rect", { x, y: mitte - lh / 2 + 1, width: w, height: lh - 2, rx: 3, class: p.f & C ? "mms-code-bg" : "mms-mark-bg" })
          );
        const ts = svgEl("tspan", { x: x + (p.f & (C | M) ? 2 : 0), y, "text-anchor": "start" });
        ts.textContent = p.t;
        if (p.f & B) ts.setAttribute("font-weight", String(Math.max(700, style.fontWeight)));
        if (p.f & I) ts.setAttribute("font-style", "italic");
        if (p.f & C) ts.setAttribute("font-family", MONO);
        if (p.f & NUM) ts.setAttribute("fill-opacity", "0.55");
        if (p.c) ts.setAttribute("fill", p.c);
        const deko = (p.f & S ? "line-through " : "") + (p.href ? "underline" : "");
        if (deko) ts.setAttribute("text-decoration", deko.trim());
        if (p.href) {
          ts.setAttribute("class", filled ? "mms-href" : "mms-href is-accent");
          ts.dataset.href = p.href;
        }
        text.appendChild(ts);
      }
      x += w;
    }
  });
}

/* ------------------------------------------------------------------ */
/* Geometrie                                                           */
/* ------------------------------------------------------------------ */

/**
 * Schnittpunkt der Verbindung mit dem Rand eines **abgerundeten** Rechtecks.
 *
 * ⚠️ Die frühere Fassung rechnete nur mit dem rechteckigen Rand. Läuft ein Ast
 * auf eine Ecke zu, liegt dieser Punkt aber ausserhalb der gerundeten Form —
 * sichtbar als **Lücke zwischen Ast und Blase** (gemeldet 10.08.2026). Trifft
 * der Strahl eine Eckregion, wird deshalb gegen den Eckkreis gerechnet.
 *
 * `inset` zieht den Punkt zusätzlich ein paar Pixel nach innen: Die Knoten
 * werden über den Ästen gezeichnet, die Überlappung verschwindet also unter
 * der Pille und schließt auch bei Kantenglättung sauber ab.
 */
function edgePoint(
  cx: number,
  cy: number,
  w: number,
  h: number,
  tx: number,
  ty: number,
  radius = 0,
  inset = 0
) {
  const dx = tx - cx;
  const dy = ty - cy;
  if (dx === 0 && dy === 0) return { x: cx, y: cy };

  const hw = w / 2;
  const hh = h / 2;
  const r = Math.max(0, Math.min(radius, hw, hh));

  // 1. Schnitt mit dem umschliessenden Rechteck
  const sx = dx === 0 ? Infinity : hw / Math.abs(dx);
  const sy = dy === 0 ? Infinity : hh / Math.abs(dy);
  let s = Math.min(sx, sy);

  // 2. Liegt dieser Punkt in einer abgerundeten Ecke? Dann gegen den Eckkreis.
  if (r > 0.5) {
    const px = dx * s;
    const py = dy * s;
    const flatX = hw - r;
    const flatY = hh - r;
    if (Math.abs(px) > flatX && Math.abs(py) > flatY) {
      // Kreismittelpunkt der betroffenen Ecke, relativ zum Knotenmittelpunkt
      const mx = Math.sign(px) * flatX;
      const my = Math.sign(py) * flatY;
      // |t·d − m| = r  →  quadratische Gleichung in t
      const a = dx * dx + dy * dy;
      const b = -2 * (dx * mx + dy * my);
      const c = mx * mx + my * my - r * r;
      const disk = b * b - 4 * a * c;
      if (disk >= 0) {
        const t = (-b + Math.sqrt(disk)) / (2 * a);
        if (t > 0) s = t;
      }
    }
  }

  // 3. Ein Stück nach innen, damit garantiert keine Fuge bleibt
  const len = Math.hypot(dx * s, dy * s);
  if (inset > 0 && len > inset) s *= (len - inset) / len;

  return { x: cx + dx * s, y: cy + dy * s };
}

/**
 * Eckenradius einer Knotenform — muss zum gezeichneten `rx` passen.
 *
 * ⚠️ Derselbe Wert muss auch in `edgePoint()` landen, sonst rechnet der
 * Astansatz gegen eine andere Form als die gezeichnete — genau die Lücke an
 * den Ecken, die in 1.3.0 behoben wurde (Falle 8a im HANDOFF).
 *
 * `shape: "box"` ist die einzige Form, die abweicht: scharfes Rechteck,
 * Radius 0. Alle anderen Werte (auch `ellipse`, `leaf`, `none` aus Importen)
 * werden wie die runde Standardpille gezeichnet.
 */
export function cornerRadius(height: number, isRoot: boolean, shape?: NodeShape): number {
  if (shape === "box") return 0;
  // Ein Zettel hat leicht gebrochene Ecken, keine runden.
  if (shape === "sticky") return 3;
  return Math.min(height / 2, isRoot ? 26 : 15);
}

/**
 * Keeps a branch end so far inside its bubble that the branch's whole width is covered there (since 1.35.0).
 * `y` = the end, `cy`/`h` = middle and height of the bubble, `w` = width of the branch at that end.
 *
 * A branch always leaves its bubble level (to the left or right). Near a corner its end lay right at the
 * top or bottom edge, so half of it — and its blunt start — showed beside the bubble (video 16.11.2026).
 * Only the place of the end changes, never the width.
 */
export function tuck(y: number, cy: number, h: number, w: number): number {
  const room = Math.max(0, h / 2 - w / 2 - 1);
  return cy + Math.max(-room, Math.min(room, y - cy));
}

/**
 * Dicke eines Astes an einer Ebene.
 *
 * ⚠️ Untergrenze beachten: Mit `max(2.2, 13 − depth*3)` wurden Äste ab der
 * dritten Ebene nur noch 4 px bzw. 2 px dick — sie wirkten wie unterbrochen
 * (gemeldet 11.08.2026 als „Lücken"). Die Verjüngung bleibt, fällt aber
 * flacher aus und endet bei 5 px.
 */
function branchWidth(depth: number): number {
  return Math.max(4, 11 - depth * 2.4);
}

/** Line shape (since 1.32.1): markmap's thin line width, 1 + 3 / 2^depth (2.5 px for main branches). */
function lineWidth(depth: number): number {
  return 1 + 3 / 2 ** depth;
}

/**
 * Gefuellter Ast: breit am Elternteil, spitz am Kind.
 * Zwei Bezier-Kurven (Ober- und Unterkante) bilden eine geschlossene Flaeche.
 */
/**
 * Die MITTELLINIE eines Astes.
 *
 * ⚠️ `branchPath` liefert eine sich verjüngende Fläche — ein `textPath` darauf
 * liefe aussen um die Form herum statt am Ast entlang. Für Beschriftungen
 * braucht es deshalb diese eigene, unsichtbare Kurve.
 *
 * ⚠️ Läuft der Ast nach links, wird die Kurve umgedreht. Sonst stünde die
 * Schrift auf dem Kopf.
 */
export function branchCenterPath(x0: number, y0: number, x1: number, y1: number): string {
  const dx = x1 - x0;
  const len = Math.hypot(dx, y1 - y0) || 1;
  const bend = Math.min(Math.abs(dx) * 0.55 + 18, Math.max(70, len * 0.5));
  const dir = dx >= 0 ? 1 : -1;
  const c1x = x0 + dir * bend;
  const c2x = x1 - dir * bend;
  if (dx >= 0) {
    return `M ${x0.toFixed(1)} ${y0.toFixed(1)} C ${c1x.toFixed(1)} ${y0.toFixed(1)}, ${c2x.toFixed(1)} ${y1.toFixed(1)}, ${x1.toFixed(1)} ${y1.toFixed(1)}`;
  }
  return `M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${c2x.toFixed(1)} ${y1.toFixed(1)}, ${c1x.toFixed(1)} ${y0.toFixed(1)}, ${x0.toFixed(1)} ${y0.toFixed(1)}`;
}

export function branchPath(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  w0: number,
  w1: number,
  flatStart = false,
  flatEnd = false
): string {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const len = Math.hypot(dx, dy) || 1;
  // Normale (senkrecht zur Richtung)
  const nx = -dy / len;
  const ny = dx / len;
  // Kontrollpunkte: waagerecht ausgestellt = organischer Schwung
  const bend = Math.min(Math.abs(dx) * 0.55 + 18, Math.max(70, len * 0.5));
  const dir = dx >= 0 ? 1 : -1;
  const c1x = x0 + dir * bend;
  const c1y = y0;
  const c2x = x1 - dir * bend;
  const c2y = y1;
  // Edge offset: along the chord's normal — or straight up/down at an end that joins
  // a line shape (since 1.32.2): the edges then run level into the line and the end
  // is exactly as thick as the line, without a slanted cut.
  const [sx, sy] = flatStart ? [0, dir] : [nx, ny];
  const [ex, ey] = flatEnd ? [0, dir] : [nx, ny];

  const a0x = x0 + (sx * w0) / 2;
  const a0y = y0 + (sy * w0) / 2;
  const b0x = x0 - (sx * w0) / 2;
  const b0y = y0 - (sy * w0) / 2;
  const a1x = x1 + (ex * w1) / 2;
  const a1y = y1 + (ey * w1) / 2;
  const b1x = x1 - (ex * w1) / 2;
  const b1y = y1 - (ey * w1) / 2;

  return (
    `M ${a0x.toFixed(1)} ${a0y.toFixed(1)} ` +
    `C ${(c1x + (sx * w0) / 2).toFixed(1)} ${(c1y + (sy * w0) / 2).toFixed(1)}, ` +
    `${(c2x + (ex * w1) / 2).toFixed(1)} ${(c2y + (ey * w1) / 2).toFixed(1)}, ` +
    `${a1x.toFixed(1)} ${a1y.toFixed(1)} ` +
    `L ${b1x.toFixed(1)} ${b1y.toFixed(1)} ` +
    `C ${(c2x - (ex * w1) / 2).toFixed(1)} ${(c2y - (ey * w1) / 2).toFixed(1)}, ` +
    `${(c1x - (sx * w0) / 2).toFixed(1)} ${(c1y - (sy * w0) / 2).toFixed(1)}, ` +
    `${b0x.toFixed(1)} ${b0y.toFixed(1)} Z`
  );
}

/** Duenne Kurve fuer Querverbindungen. */
export function linkPath(x0: number, y0: number, x1: number, y1: number): string {
  const mx = (x0 + x1) / 2;
  const my = (y0 + y1) / 2;
  const dx = x1 - x0;
  const dy = y1 - y0;
  const len = Math.hypot(dx, dy) || 1;
  const off = Math.min(len * 0.22, 90);
  const cx = mx + (-dy / len) * off;
  const cy = my + (dx / len) * off;
  return `M ${x0.toFixed(1)} ${y0.toFixed(1)} Q ${cx.toFixed(1)} ${cy.toFixed(1)} ${x1.toFixed(1)} ${y1.toFixed(1)}`;
}

/* ------------------------------------------------------------------ */
/* Szene zeichnen                                                      */
/* ------------------------------------------------------------------ */

export interface NodeBox {
  node: MindNode;
  depth: number;
  x: number;
  y: number;
  w: number;
  h: number;
  color: string;
}

export interface RenderState {
  selected: Set<string>;
  dropTargetId: string | null;
  linkSourceId: string | null;
  hiddenId: string | null; // Knoten, der gerade inline bearbeitet wird
  /** Knoten in Bearbeitung — wird markiert, wenn er sichtbar bleibt (Touch). */
  editingId?: string | null;
  /** Fingerbedienung: groessere Trefferflaechen fuer Griffe und Knoepfe. */
  touch?: boolean;
  /** „✍️ Notiz-Blasen ausblenden": Blasen, die nur aus dem Notiztext stammen, nicht zeichnen. */
  hideFromNote?: boolean;
}

export interface Scene {
  boxes: Map<string, NodeBox>;
}

/** Kontrastfarbe fuer Text auf farbigem Grund. */
function readableInk(hex: string): string {
  const m = hex.match(/^#?([0-9a-f]{6})$/i);
  if (!m) return "var(--text-normal)";
  const int = parseInt(m[1], 16);
  const r = (int >> 16) & 255;
  const g = (int >> 8) & 255;
  const b = int & 255;
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return lum > 0.62 ? "#1d2129" : "#ffffff";
}

function withAlpha(hex: string, alpha: number): string {
  const m = hex.match(/^#?([0-9a-f]{6})$/i);
  if (!m) return hex;
  const int = parseInt(m[1], 16);
  return `rgba(${(int >> 16) & 255}, ${(int >> 8) & 255}, ${int & 255}, ${alpha})`;
}

export function renderScene(
  layers: { branches: SVGGElement; links: SVGGElement; nodes: SVGGElement },
  doc: MindMapDoc,
  measurer: TextMeasurer,
  state: RenderState
): Scene {
  layers.branches.textContent = "";
  layers.links.textContent = "";
  layers.nodes.textContent = "";

  const boxes = new Map<string, NodeBox>();
  const weg = state.hideFromNote ? noteOnly(doc) : null;
  const visible = weg ? visibleNodes(doc).filter((n) => !weg.has(n.id)) : visibleNodes(doc);
  const root = rootNode(doc);

  for (const node of visible) {
    const depth = depthOf(doc, node.id);
    const { size } = measurer.layout(node, depth);
    boxes.set(node.id, {
      node,
      depth,
      x: node.x,
      y: node.y,
      w: size.w,
      h: size.h,
      color: paletteColor(colorOf(doc, node)),
    });
  }

  // --- Aeste (unterste Ebene) ---
  // Beide Enden laufen ein Stück unter die Pillen; die Knoten werden darüber
  // gezeichnet und decken jetzt vollständig ab, es bleibt also keine Fuge.
  const INSET = 5;
  for (const box of boxes.values()) {
    if (!box.node.parent) continue;
    const parent = boxes.get(box.node.parent);
    if (!parent) continue;
    const rParent = cornerRadius(parent.h, parent.node.id === root.id, parent.node.shape);
    const rChild = cornerRadius(box.h, false, box.node.shape);
    // Line shape (since 1.32.0): the branch meets the line's near end, children
    // leave from its far end — both at the line under the text.
    const rechts = box.x >= parent.x;
    const p0 =
      parent.node.shape === "line"
        ? { x: parent.x + (rechts ? 1 : -1) * (parent.w / 2), y: parent.y + parent.h / 2 }
        : edgePoint(parent.x, parent.y, parent.w, parent.h, box.x, box.y, rParent, INSET);
    const p1 =
      box.node.shape === "line"
        ? { x: box.x + (rechts ? -1 : 1) * (box.w / 2), y: box.y + box.h / 2 }
        : edgePoint(box.x, box.y, box.w, box.h, parent.x, parent.y, rChild, INSET);
    // A branch into/out of a line shape tapers to the thin line width (markmap-like).
    // Starts at the normal thickness and narrows smoothly to the line (since 1.32.2).
    const w0 = parent.node.shape === "line" ? lineWidth(parent.depth) : branchWidth(box.depth - 1);
    const w1 = box.node.shape === "line" ? lineWidth(box.depth) : branchWidth(box.depth);
    // Since 1.35.0: no blunt branch end beside a corner — see `tuck()`. Line shapes keep their own ends.
    if (parent.node.shape !== "line") p0.y = tuck(p0.y, parent.y, parent.h, w0);
    if (box.node.shape !== "line") p1.y = tuck(p1.y, box.y, box.h, w1);
    // Line to line (since 1.32.4): one even stroke as thick as the parent's line. A filled band
    // is offset straight up/down at line ends and collapsed to a hairline where the curve runs steep.
    const lineToLine = parent.node.shape === "line" && box.node.shape === "line";
    const path = lineToLine
      ? svgEl("path", {
          d: branchCenterPath(p0.x, p0.y, p1.x, p1.y),
          style: `fill:none;stroke:${box.color}`, // inline: `.mms-branch { stroke: none }` would hide it
          "stroke-width": w0,
          "stroke-linecap": "butt",
          class: "mms-branch",
        })
      : svgEl("path", {
          d: branchPath(p0.x, p0.y, p1.x, p1.y, w0, w1, parent.node.shape === "line", box.node.shape === "line"),
          fill: box.color,
          class: "mms-branch",
        });
    path.dataset.id = box.node.id;
    layers.branches.appendChild(path);

    // ⚠️ Eigene, breite Fanglinie auf der Mittellinie. Der gezeichnete Ast
    // verjuengt sich bis auf 4 px — den trifft man weder mit der Maus noch mit
    // dem Finger zuverlaessig. Sie liegt UNTER den Knoten, damit sie keine
    // Blase abfaengt.
    const fang = svgEl("path", {
      d: branchCenterPath(p0.x, p0.y, p1.x, p1.y),
      class: "mms-branch-hit",
    });
    fang.dataset.branch = box.node.id;
    layers.branches.appendChild(fang);

    // Text auf dem Ast — folgt der Kurve.
    if (box.node.edgeText) {
      const pfadId = `mms-ast-${box.node.id}`;
      const linie = svgEl("path", {
        id: pfadId,
        d: branchCenterPath(p0.x, p0.y, p1.x, p1.y),
        fill: "none",
        stroke: "none",
      });
      layers.branches.appendChild(linie);
      const beschriftung = svgEl("text", { class: "mms-edge-label", dy: -6 });
      const laengs = svgEl("textPath", { startOffset: "50%", "text-anchor": "middle" });
      laengs.setAttribute("href", `#${pfadId}`);
      // Ältere Umgebungen kennen nur die alte Schreibweise.
      laengs.setAttributeNS("http://www.w3.org/1999/xlink", "xlink:href", `#${pfadId}`);
      laengs.textContent = box.node.edgeText;
      beschriftung.appendChild(laengs);
      layers.branches.appendChild(beschriftung);
    }
  }

  // --- Querverbindungen ---
  for (const link of doc.links) {
    const a = boxes.get(link.from);
    const b = boxes.get(link.to);
    if (!a || !b) continue;
    const p0 = edgePoint(a.x, a.y, a.w, a.h, b.x, b.y, cornerRadius(a.h, false, a.node.shape));
    const p1 = edgePoint(b.x, b.y, b.w, b.h, a.x, a.y, cornerRadius(b.h, false, b.node.shape));
    const g = svgEl("g", { class: "mms-crosslink" });
    g.dataset.from = link.from;
    g.dataset.to = link.to;
    const d = linkPath(p0.x, p0.y, p1.x, p1.y);
    // Unsichtbare, breite Fangline — eine 2 px dünne Kurve trifft man sonst nicht.
    g.appendChild(svgEl("path", { d, class: "mms-crosslink-hit" }));
    g.appendChild(
      svgEl("path", { d, class: "mms-crosslink-path", "marker-end": "url(#mms-arrow)" })
    );

    // Beschriftung auf der Mitte der Kurve (quadratische Bezier bei t = 0.5)
    const mx = (p0.x + p1.x) / 2;
    const my = (p0.y + p1.y) / 2;
    const dxL = p1.x - p0.x;
    const dyL = p1.y - p0.y;
    const lenL = Math.hypot(dxL, dyL) || 1;
    const off = Math.min(lenL * 0.22, 90);
    const cxL = mx + (-dyL / lenL) * off;
    const cyL = my + (dxL / lenL) * off;
    const bx = 0.25 * p0.x + 0.5 * cxL + 0.25 * p1.x;
    const by = 0.25 * p0.y + 0.5 * cyL + 0.25 * p1.y;

    if (link.label) {
      const t = svgEl("text", {
        x: bx,
        y: by,
        class: "mms-crosslink-label",
        "text-anchor": "middle",
        "dominant-baseline": "middle",
      });
      t.textContent = link.label;
      g.appendChild(t);
    } else {
      // Ohne Text ein dezenter Griff, damit man weiß, wo man tippen kann.
      const hint = svgEl("text", {
        x: bx,
        y: by,
        class: "mms-crosslink-add",
        "text-anchor": "middle",
        "dominant-baseline": "middle",
      });
      hint.textContent = "＋";
      g.appendChild(hint);
    }
    const tip = svgEl("title");
    tip.textContent = link.label
      ? `„${link.label}" — Doppelklick zum Ändern`
      : "Doppelklick: Text auf die Verbindung schreiben";
    g.appendChild(tip);
    layers.links.appendChild(g);
  }

  // --- Knoten ---
  // ⚠️ Ausgewaehlte Knoten zuletzt zeichnen: Ihr ＋-Griff steht seitlich neben
  // der Pille und lag sonst UNTER dem ersten Kind — auf dem Handy traf man
  // dann das Kind statt des Griffs und konnte keinen Unterzweig anlegen.
  const drawOrder = [...boxes.values()].sort((a, b) => {
    const sa = state.selected.has(a.node.id) ? 1 : 0;
    const sb = state.selected.has(b.node.id) ? 1 : 0;
    return sa - sb;
  });

  for (const box of drawOrder) {
    if (box.node.id === state.hiddenId) continue;
    const { lines, style, rows } = measurer.layout(box.node, box.depth);
    const isRoot = box.node.id === root.id;
    const g = svgEl("g", {
      class:
        "mms-node" +
        (isRoot ? " is-root" : "") +
        (box.node.shape === "box" ? " is-box" : "") +
        (state.selected.has(box.node.id) ? " is-selected" : "") +
        (state.dropTargetId === box.node.id ? " is-drop" : "") +
        (state.linkSourceId === box.node.id ? " is-linksource" : "") +
        (state.editingId === box.node.id ? " is-editing" : ""),
      transform: `translate(${box.x.toFixed(1)}, ${box.y.toFixed(1)})`,
    });
    g.dataset.id = box.node.id;

    const linie = box.node.shape === "line"; // text on a line instead of a bubble (since 1.32.0)
    const filled = !linie && isFilled(box.node, box.depth, isRoot);
    const ring = LOOK.highlight && box.node.hl === "ring";
    // Muss mit `cornerRadius()` übereinstimmen — daran hängt der Astansatz.
    const radius = cornerRadius(box.h, isRoot, box.node.shape);
    const form = {
      x: -box.w / 2,
      y: -box.h / 2,
      width: box.w,
      height: box.h,
      rx: radius,
      ry: radius,
    };

    // ⚠️ Zwei Lagen bei den blassen Pillen: Die zarte Füllung (13 %) ist fast
    // durchsichtig — der Ast, der zum sauberen Abschluss ein Stück unter die
    // Pille läuft, schien dadurch hindurch und sah aus, als rage er heraus
    // (gemeldet 12.08.2026). Die Grundlage in Hintergrundfarbe deckt ihn ab.
    if (!filled && !linie) {
      g.appendChild(
        svgEl("rect", { ...form, class: "mms-shape-base", fill: "var(--background-primary)" })
      );
    }
    // Ein Zettel sieht wie ein Zettel aus — unabhaengig von der Astfarbe, sonst
    // waere er von einer gewoehnlichen Blase nicht zu unterscheiden.
    const istZettel = box.node.shape === "sticky";
    if (istZettel) {
      // Angedeuteter Schatten: derselbe Umriss, leicht versetzt und dunkel.
      g.appendChild(
        svgEl("rect", { ...form, x: form.x + 3, y: form.y + 3, class: "mms-sticky-shadow" })
      );
    }
    const rect = svgEl("rect", {
      ...form,
      class: istZettel ? "mms-shape mms-sticky" : "mms-shape",
      // Line shape: the rect stays as an invisible tap area (select, drag, menu work as before).
      fill: linie ? "transparent" : istZettel ? "var(--mms-sticky-fill, #fff3b0)" : filled ? box.color : withAlpha(box.color, 0.13),
      stroke: linie ? (ring ? RING : "none") : istZettel ? "var(--mms-sticky-line, #d8bf5a)" : ring ? RING : box.color,
      "stroke-width": istZettel ? 1 : ring ? 3 : filled ? 0 : 2,
    });
    g.appendChild(rect);
    if (linie)
      g.appendChild(
        svgEl("line", {
          x1: -box.w / 2, y1: box.h / 2, x2: box.w / 2, y2: box.h / 2,
          // Flat ends: a round cap would overlap the branch end and leave a darker spot at the joint.
          stroke: box.color, "stroke-width": lineWidth(box.depth), "stroke-linecap": "butt", class: "mms-underline",
        })
      );
    // Ast aus einer eingebetteten Karte: gestrichelter Ring um die Blase — in
    // beiden Karten, damit man sieht, was nur zu Gast ist (Wunsch 13.10.2026).
    if (box.node.guest) {
      g.appendChild(
        svgEl("rect", {
          x: form.x - 4,
          y: form.y - 4,
          width: form.width + 8,
          height: form.height + 8,
          rx: radius + 4,
          ry: radius + 4,
          class: "mms-guest-ring",
          stroke: box.color,
        })
      );
    }

    const text = svgEl("text", {
      class: "mms-label",
      "text-anchor": "middle",
      "font-size": style.fontSize,
      "font-weight": style.fontWeight,
      fill: filled ? readableInk(box.color) : "var(--text-normal)",
    });
    const startY = -((lines.length - 1) * style.lineHeight) / 2 + style.fontSize * 0.35;
    if (rows) drawRows(g, text, rows, style, startY, measurer, filled);
    else
      lines.forEach((line, i) => {
        const tspan = svgEl("tspan", { x: 0, y: startY + i * style.lineHeight });
        tspan.textContent = line;
        text.appendChild(tspan);
      });
    g.appendChild(text);

    // Kaestchen einer Aufgabe. Das Zeichen selbst steht am Anfang der ersten
    // Zeile; hier liegt nur die Trefferflaeche darueber. INNERHALB der Blase —
    // aussen sitzen schon Griffe und Marker, und Trefferflaechen duerfen sich
    // nicht ueberdecken (Falle 16).
    if (box.node.check !== undefined) {
      if (box.node.check) text.classList.add("is-done");
      const haken = svgEl("g", {
        class: "mms-check",
        transform:
          "translate(" +
          (-measurer.width(lines[0], style) / 2 + style.fontSize * 0.55).toFixed(1) +
          ", " +
          (startY - style.fontSize * 0.35).toFixed(1) +
          ")",
      });
      haken.dataset.check = box.node.id;
      haken.appendChild(svgEl("circle", { r: state.touch ? 16 : 10, class: "mms-hit" }));
      g.appendChild(haken);
    }

    // Zeichen (Emoji) ueber der Blase.
    //
    // ⚠️ Bewusst 10 Punkt groesser als der Text und OBERHALB der Pille: Es soll
    // auffallen, ohne den Text zu verdecken oder die Blase breiter zu machen
    // (Wunsch 29.08.2026). Deshalb wird es auch nicht mitgemessen — die
    // Blasengroesse haengt allein am Text.
    // Nur ÜBER der Blase, wenn auch Text da ist — sonst steht es schon drin.
    if (box.node.icon && box.node.text.trim()) {
      const iconGroesse = style.fontSize + 10;
      const icon = svgEl("text", {
        class: "mms-icon",
        "text-anchor": "middle",
        "font-size": iconGroesse,
        y: -box.h / 2 - iconGroesse * 0.35,
      });
      icon.textContent = box.node.icon;
      g.appendChild(icon);
    }

    // Marker sitzen knapp ausserhalb der Pille, damit sie keinen Text verdecken.
    // Der Verknüpfungs-Marker ist anklickbar und öffnet die Notiz.
    // Die Wurzel traegt es auch, wenn ANDERE Notizen diese Karte einbetten.
    const eingebettetIn = isRoot ? doc.hosts?.[0] : undefined;
    if (box.node.link || eingebettetIn) {
      const pinGroup = svgEl("g", {
        class: "mms-pin-link",
        // ⚠️ UNTEN, nicht oben. Oben sitzen der Einklapp-Knopf und der
        // ＋-Griff (beide auf `knopfY`, also auf halber Hoehe ueber der
        // Mitte) — und zwar auf der Seite, zu der der Ast waechst. Bei einem
        // Ast nach rechts lagen 🔗 und Einklapp-Knopf nur 13 px auseinander,
        // bei Trefferflaechen von je 12 px. Der Knopf wird spaeter gezeichnet
        // und gewann: Ein Tipp auf 🔗 klappte den Ast ein, statt die Notiz zu
        // oeffnen (gemessen 25.08.2026). Nach links traf es 📝 genauso.
        transform: `translate(${box.w / 2 - 2}, ${box.h / 2 - 2})`,
      });
      pinGroup.dataset.link = box.node.id;
      pinGroup.appendChild(svgEl("circle", { r: state.touch ? 18 : 12, class: "mms-hit" }));
      const pin = svgEl("text", { class: "mms-pin", "text-anchor": "middle" });
      pin.textContent = "🔗";
      pinGroup.appendChild(pin);
      const title = svgEl("title");
      title.textContent = `Notiz öffnen: ${box.node.link ?? eingebettetIn}`;
      pinGroup.appendChild(title);
      g.appendChild(pinGroup);
    }
    // Das 📝 ist anklickbar und oeffnet das Notizfeld — wie das 🔗 daneben die
    // verknuepfte Notiz oeffnet. Vorher war es blosse Deko, und der einzige Weg
    // zur Notiz fuehrte ueber das Kontextmenue (gemeldet 15.08.2026).
    if ((box.node.note ?? "").trim()) {
      const noteGroup = svgEl("g", {
        class: "mms-pin-note",
        // Unten links — aus demselben Grund wie 🔗 (siehe dort).
        transform: `translate(${-box.w / 2 + 2}, ${box.h / 2 - 2})`,
      });
      noteGroup.dataset.note = box.node.id;
      noteGroup.appendChild(svgEl("circle", { r: state.touch ? 18 : 12, class: "mms-hit" }));
      const pin = svgEl("text", { class: "mms-pin", "text-anchor": "middle" });
      pin.textContent = "📝";
      noteGroup.appendChild(pin);
      const title = svgEl("title");
      title.textContent = "Notiz zum Knoten öffnen";
      noteGroup.appendChild(title);
      g.appendChild(noteGroup);
    }

    // Einklapp-Knopf, sobald der Knoten Kinder hat. Dauerhaft sichtbar nur im
    // eingeklappten Zustand (dann traegt er die Anzahl versteckter Zweige) —
    // sonst erst beim Ueberfahren, damit er nicht auf den Aesten klebt.
    // Fingerkuppen sind ~9 mm breit — die sichtbaren Knoepfe bleiben klein,
    // bekommen aber eine unsichtbare, deutlich groessere Trefferflaeche.
    const hitRadius = state.touch ? 21 : 13;
    const touchTarget = () =>
      svgEl("circle", { r: hitRadius, class: "mms-hit" });

    // Griffe und Knoepfe sitzen auf der Seite, zu der der Ast waechst.
    const dir = isRoot ? 1 : sideOf(doc, box.node) === "right" ? 1 : -1;

    // ⚠️ Knöpfe sitzen oberhalb der Mittellinie, nicht darauf: Sie haben einen
    // deckenden Hintergrund und zerschnitten sonst genau dort den Ast zum
    // nächsten Knoten — das sah aus wie eine Lücke (gemeldet 11.08.2026).
    const knopfY = -Math.max(box.h / 2, 18);

    const kids = childrenOf(doc, box.node.id);
    if (kids.length) {
      const side = dir;
      const bx = side * (box.w / 2 + (state.touch ? 17 : 11));
      const badge = svgEl("g", {
        class: "mms-collapse" + (box.node.collapsed ? " is-folded" : ""),
        transform: `translate(${bx}, ${knopfY.toFixed(1)})`,
      });
      badge.dataset.collapse = box.node.id;
      badge.appendChild(touchTarget());
      badge.appendChild(svgEl("circle", { r: 9, class: "mms-collapse-bg", fill: box.color }));
      const sign = svgEl("text", {
        class: "mms-collapse-sign",
        "text-anchor": "middle",
        y: 3.5,
        fill: readableInk(box.color),
      });
      sign.textContent = box.node.collapsed ? String(kids.length) : "−";
      badge.appendChild(sign);
      g.appendChild(badge);
    }

    // Griff zum Aufziehen eines neuen Zweigs (erscheint beim Ueberfahren bzw.
    // — auf dem Touchscreen — sobald der Knoten ausgewaehlt ist)
    // ＋ ist die Hauptsache: anderthalbmal so gross wie ⇢ (Wunsch 13.10.2026).
    // `mehr` = so viel weiter reicht seine Trefferflaeche; um so viel ruecken
    // beide Griffe hinaus, sonst verschluckt einer den anderen.
    const mehr = hitRadius / 2;
    const handleGap = (state.touch ? (kids.length ? 48 : 19) : kids.length ? 32 : 11) + mehr;
    const handle = svgEl("g", {
      class: "mms-handle",
      transform: `translate(${dir * (box.w / 2 + handleGap)}, ${knopfY.toFixed(1)}) scale(1.5)`,
    });
    handle.dataset.handle = box.node.id;
    handle.appendChild(touchTarget());
    handle.appendChild(svgEl("circle", { r: state.touch ? 11 : 9, class: "mms-handle-bg" }));
    const plus = svgEl("text", { class: "mms-handle-sign", "text-anchor": "middle", y: 4 });
    plus.textContent = "+";
    handle.appendChild(plus);
    g.appendChild(handle);

    // Zweiter Griff: zieht eine QUERVERBINDUNG statt eines neuen Astes.
    //
    // ⚠️ Bisher machte der ＋-Griff beides — neuer Zweig ins Leere, Querver-
    // bindung auf eine Blase. Das war nicht zu erraten. Jetzt gibt es einen
    // eigenen Griff dafür (Wunsch 29.08.2026).
    //
    // ⚠️ Der Abstand ist gerechnet, nicht geschätzt: Er muss größer sein als
    // die Summe der beiden Trefferradien, sonst verschluckt der eine den
    // anderen — genau der Fehler, der 1.9.1 die Marker 🔗/📝 unbrauchbar
    // gemacht hat. Eine Prüfung im Selftest hält den Abstand fest.
    const linkGap = handleGap + (state.touch ? 40 : 26) + mehr;
    const linkHandle = svgEl("g", {
      class: "mms-handle mms-handle-link",
      transform: `translate(${dir * (box.w / 2 + linkGap)}, ${knopfY.toFixed(1)})`,
    });
    linkHandle.dataset.linkhandle = box.node.id;
    linkHandle.appendChild(touchTarget());
    linkHandle.appendChild(svgEl("circle", { r: state.touch ? 11 : 9, class: "mms-handle-bg" }));
    const pfeil = svgEl("text", { class: "mms-handle-sign", "text-anchor": "middle", y: 4 });
    pfeil.textContent = "⇢";
    linkHandle.appendChild(pfeil);
    const tipp = svgEl("title");
    tipp.textContent = "Auf eine andere Blase ziehen = Querverbindung";
    linkHandle.appendChild(tipp);
    g.appendChild(linkHandle);

    layers.nodes.appendChild(g);
  }

  return { boxes };
}

/** Bounding-Box aller sichtbaren Knoten (fuer „Einpassen"). */
export function sceneBounds(scene: Scene) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const b of scene.boxes.values()) {
    minX = Math.min(minX, b.x - b.w / 2);
    minY = Math.min(minY, b.y - b.h / 2);
    maxX = Math.max(maxX, b.x + b.w / 2);
    maxY = Math.max(maxY, b.y + b.h / 2);
  }
  if (!isFinite(minX)) return { minX: -100, minY: -100, maxX: 100, maxY: 100 };
  return { minX, minY, maxX, maxY };
}
