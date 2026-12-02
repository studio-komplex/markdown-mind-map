/**
 * Zwei-Wege-Abgleich: der TEXT einer Notiz <-> die Karte (Auftrag 11.10.2026).
 *
 *   `# 🧠 Titel`         Wurzel
 *   `#` … `######`       Aeste, je Stufe eine Ebene tiefer
 *   Absatz, `- Punkt`    Unterzweig mit diesem Text (Absatz = bis zur naechsten Leerzeile)
 *   `- [ ]` / `- [x]`     Unterzweig mit Kaestchen, offen bzw. abgehakt
 *   Liste direkt unter einer Textzeile (ohne Leerzeile) haengt AN dieser Zeile
 *   `[[Notiz]]`          die Blase ist mit der Notiz verknuepft (`![[…]]` = eingebettet)
 *   Tabellen, Code, Zitate, `@ki`-Zeilen, Bilder: keine Blase — werden nie angefasst
 *
 * ⚠️ Die Notiz gehoert dem Nutzer und wird deshalb NIE neu gebaut. `parse`
 * zerlegt sie verlustfrei in Bloecke, `emit` setzt sie aus denselben Bloecken
 * wieder zusammen — buchstabengleich, solange sich an der Karte nichts
 * geaendert hat. Neu geschrieben wird nur die Zeile, deren Blase sich aendert.
 *
 * ⚠️ Vor jedem Schreiben wird gelesen (`pullNote`). Eine Zeile, die der
 * Abgleich noch nie gesehen hat, ist neuer Text des Nutzers und wird eine
 * Blase — sie faellt nie weg.
 *
 * Wer was geaendert hat, zeigt das ABBILD (`NoteMirror`): der Baum, wie er beim
 * letzten Abgleich in der Notiz stand, mit den IDs der Karte. Weicht der Text
 * davon ab, hat der Nutzer geschrieben; weicht die Karte davon ab, hat er
 * gezeichnet. Aendern beide dieselbe Zeile, gewinnt die Notiz.
 *
 * Frei von Obsidian (wie serialize.ts) und damit ohne Geraet pruefbar.
 */

import {
  MindMapDoc,
  MindNode,
  einzeilig,
  findNode,
  isLoose,
  looseNodes,
  newId,
  removeNode,
  rootNode,
  sanitize,
} from "./model";
import { getLang } from "./i18n";

/** Ueberschrift, unter der lose Zweige stehen — in Notiz, Mermaid und Gliederung dieselbe. */
export const LOOSE_TITLE = "🌱 Lose Zweige";
/** English word (since 1.32.4). Both are read; a note keeps the word it already uses. */
export const LOOSE_TITLE_EN = "🌱 Loose branches";
/** The word for loose branches: the one `text` already contains, else the interface language. */
export function looseTitle(text: string): string {
  if (text.includes(LOOSE_TITLE)) return LOOSE_TITLE;
  if (text.includes(LOOSE_TITLE_EN)) return LOOSE_TITLE_EN;
  return getLang() === "en" ? LOOSE_TITLE_EN : LOOSE_TITLE;
}
/** Kennung des Sammelasts im Abbild. Kein Knoten der Karte heisst so. */
const LOOSE_ID = "·lose";
/** Ab dieser Laenge wird ein neues Blatt als Absatz geschrieben statt als Ueberschrift. */
const LONG = 60;

/**
 * Aus den Plugin-Einstellungen (seit 1.24.0). `looseForm`: 1 = lose Zweige
 * unter `# 🌱 Lose Zweige` (bisher, Vorgabe) · 2 = jeder lose Zweig eine eigene
 * `#`, darunter `##`. `highlight`: Hervorhebungen als `==Text==` lesen und schreiben.
 */
const OPT = { looseForm: 1 as 1 | 2, highlight: true };
export function configureNoteSync(o: Partial<typeof OPT>): void {
  Object.assign(OPT, o);
}

type Kind = "heading" | "text" | "bullet";

/** Ein Stueck Notiz — genau die Zeilen, wie sie dastehen, samt Leerzeilen danach. */
interface Block {
  /** `title` = die `# 🧠`-Zeile · `foreign` = alles, was keine Blase ist. */
  kind: Kind | "title" | "foreign";
  raw: string;
  /** Inhalt ohne Marke (`##`, `- `), einzeilig. */
  text: string;
  /** Ueberschrift: 1–6 · Aufzaehlung: Breite der Einrueckung. */
  level: number;
  /** Aufzaehlung: alles vor dem Inhalt, z. B. `\t- `. */
  lead: string;
}

/**
 * Ein Knoten im Abbild. Notiz und Karte werden in dieselbe Form gebracht — nur
 * so lassen sie sich vergleichen. Die Wurzel traegt den Kartentitel als Text.
 */
interface Item {
  kind: Kind;
  text: string;
  kids: Item[];
  parent: Item | null;
  /** ID des Knotens in der Karte. */
  id?: string;
  /** Stelle des Blocks in der Notiz (nur auf der Notiz-Seite). */
  block?: number;
  /** Number of a numbered list item ("1."), shown grey in the bubble. */
  num?: string;
  /**
   * Nur an der Wurzel: Notiz und Karte kennen sich noch nicht. Dann wird
   * zusammengelegt statt abgeglichen — nichts wird umbenannt, nichts geloescht.
   */
  union?: boolean;
}

/** Fuer Aufrufer undurchsichtig: hereinreichen, wieder herausbekommen. */
export type NoteMirror = Item;

export interface PullResult {
  /** Blasen, die aus neuem Text entstanden sind — sie brauchen noch einen Platz. */
  added: string[];
  /** Hat der Text die Karte veraendert? */
  changed: boolean;
  /** Abbild des gelesenen Texts — beim naechsten Abgleich wieder hereinreichen. */
  mirror: NoteMirror;
}

/* ------------------------------------------------------------------ */
/* Zeile <-> Knoten                                                    */
/* ------------------------------------------------------------------ */

const WHOLE_LINK = /^(!?)\[\[([^\]|]+)(?:\|([^\]]*))?\]\]$/;
const FIRST_LINK = /\[\[([^\]|]+)/;

const CHECK = /^\[([ xX])\](?:[ \t]+(.*))?$/;

/** Wie ein Knoten in der Notiz steht. */
function lineOf(node: MindNode): string {
  const box = node.check === undefined ? "" : node.check ? "[x] " : "[ ] ";
  const body = bodyOf(node);
  // Hervorgehoben: `==Text==` — ob gefuellt oder roter Rand, weiss nur die Karte.
  const mark = OPT.highlight && body && (node.hl === "fill" || node.hl === "ring") ? "==" : "";
  return (box + mark + body + mark).trim();
}

function bodyOf(node: MindNode): string {
  const text = einzeilig(node.text);
  const target = (node.link ?? "").replace(/[[\]|]/g, "").trim();
  // Steht der Link schon im Text, ist er dort der Link — nicht doppelt schreiben.
  if (!target || text.includes("[[")) return text;
  const link = `${node.embed ? "!" : ""}[[${target}`;
  if (!text || text === target) return `${link}]]`;
  // `|` und `]` wuerden den Alias zerlegen — dann steht der Link dahinter.
  return /[|\]]/.test(text) ? `${text} ${link}]]` : `${link}|${text}]]`;
}

/**
 * Was eine Zeile der Notiz fuer den Knoten bedeutet (Gegenstueck zu `lineOf`).
 * Ein Kaestchen gibt es nur in Aufzaehlungspunkten — so wie Obsidian es zeichnet.
 */
function fieldsOf(line: string, kind: Kind): Pick<MindNode, "text" | "link" | "embed" | "check" | "hl"> {
  const box = kind === "bullet" ? line.match(CHECK) : null;
  const check = box ? box[1] !== " " : undefined;
  if (box) line = box[2] ?? "";
  // `=======` (Setext, Git) ist keine Hervorhebung: innen kein `=` am Rand.
  const mark = OPT.highlight ? line.match(/^==([^=](?:.*[^=])?)==$/) : null;
  if (mark) line = mark[1];
  const hl = OPT.highlight ? { hl: mark ? ("fill" as const) : undefined } : {};
  const whole = line.match(WHOLE_LINK);
  if (whole) {
    const target = whole[2].trim();
    return { text: (whole[3] ?? "").trim() || target, link: target, embed: whole[1] ? true : undefined, check, ...hl };
  }
  const first = line.match(FIRST_LINK);
  return { text: line, link: first ? first[1].trim() : undefined, embed: undefined, check, ...hl };
}

/* ------------------------------------------------------------------ */
/* Notiz -> Bloecke -> Baum                                            */
/* ------------------------------------------------------------------ */

const HEADING = /^(#{1,6})[ \t]+(.*\S)[ \t]*$/;
const BULLET = /^([ \t]*(?:[-*+]|\d+[.)])[ \t]+)(.*\S)[ \t]*$/;
const FENCE = /^[ \t]*(`{3,}|~{3,})/;
const QUOTE = /^[ \t]*>/;
const TABLE = /^[ \t]*\|/;
const COMMENT = /^[ \t]*%%/;
const MATH = /^[ \t]*\$\$/;
/**
 * Zeilen, die fuer sich stehen und nie eine Blase werden: `@ki`-Anweisungen,
 * Bilder, HTML, Trennlinien — und Marken ohne Inhalt (`## `, `- `), wie sie
 * mitten im Tippen entstehen.
 *
 * ⚠️ `![[Notiz]]` gehoert NICHT dazu — das ist eine eingebettete Karte, also
 * eine Blase. Nur eingebettete Bilder und Medien (`![[foto.png]]`,
 * `![alt](…)`) bleiben Text. Bis 1.15.0 fiel jede Zeile mit `![` heraus: Wer
 * in der Notiz vor einen Link ein `!` setzte, dem verschwand die Blase
 * (gemeldet 12.10.2026).
 */
const ALONE = new RegExp(
  "^(?:@ki\\b|[ \\t]*(?:" +
    "!\\[(?!\\[)|" +
    "!\\[\\[[^\\]|#]*\\.(?:png|jpe?g|gif|svg|webp|bmp|avif|pdf|mp3|mp4|webm|wav|m4a|ogg|mov|mkv)\\b|" +
    "<[A-Za-z!/]|(?:[-*_][ \\t]*){3,}$|(?:#{1,6}|[-*+]|\\d+[.)])[ \\t]*$))",
  "i"
);

/** Gewoehnliche Textzeile: weder leer noch der Anfang eines anderen Blocks. */
function isPlain(line: string): boolean {
  return (
    !!line.trim() &&
    !(
      HEADING.test(line) ||
      BULLET.test(line) ||
      ALONE.test(line) ||
      FENCE.test(line) ||
      QUOTE.test(line) ||
      TABLE.test(line) ||
      COMMENT.test(line) ||
      MATH.test(line)
    )
  );
}

const bare = (line: string) => line.replace(/\r?\n$/, "");
/** Breite einer Einrueckung (Tab = 4), wie in serialize.ts. */
const width = (indent: string) => {
  let w = 0;
  for (const ch of indent) w += ch === "\t" ? 4 : 1;
  return w;
};
const indentOf = (lead: string) => (lead.match(/^[ \t]*/) as RegExpMatchArray)[0];
/** Endet der Block mit einer Leerzeile? */
const gap = (raw: string) => /\n[ \t]*\r?\n$/.test(raw);

/**
 * Zerlegt den Text in Bloecke. Verlustfrei: alle `raw` hintereinander ergeben
 * wieder genau den Text.
 *
 * `title` = erwarteter Kartentitel. Die Titelzeile ist die erste `# 🧠 …`;
 * gibt es keine, die erste `# <title>`.
 */
function parse(text: string, title: string, firstH1 = false): Block[] {
  const lines: string[] = [];
  for (let i = 0; i < text.length; ) {
    const j = text.indexOf("\n", i);
    const end = j < 0 ? text.length : j + 1;
    lines.push(text.slice(i, end));
    i = end;
  }
  /** Bis einschliesslich der Zeile, die `done` erfuellt (z. B. der schliessende Zaun). */
  const until = (from: number, done: (l: string) => boolean) => {
    let j = from;
    while (j < lines.length && !done(bare(lines[j]))) j++;
    return Math.min(j + 1, lines.length);
  };
  /** Solange die Zeilen `ok` erfuellen. */
  const run = (from: number, ok: (l: string) => boolean) => {
    let j = from;
    while (j < lines.length && ok(bare(lines[j]))) j++;
    return j;
  };
  /** Kommentar und Formel: einzeilig, wenn die Marke in derselben Zeile schliesst. */
  const paired = (line: string, mark: string, from: number) =>
    line.indexOf(mark, line.indexOf(mark) + mark.length) >= 0
      ? from + 1
      : until(from + 1, (l) => l.includes(mark));

  const blocks: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const start = i;
    const line = bare(lines[i]);
    const block: Block = { kind: "foreign", raw: "", text: "", level: 0, lead: "" };
    let m: RegExpMatchArray | null;
    if (!line.trim()) {
      // Leerzeilen ganz am Anfang — unten laufen sie mit.
    } else if ((m = line.match(FENCE))) {
      const zaun = m[1];
      i = until(i + 1, (l) => {
        const s = l.trim();
        return s.length >= zaun.length && s === zaun[0].repeat(s.length);
      });
    } else if (COMMENT.test(line)) i = paired(line, "%%", i);
    else if (MATH.test(line)) i = paired(line, "$$", i);
    else if (QUOTE.test(line)) i = run(i + 1, (l) => QUOTE.test(l));
    else if (TABLE.test(line)) i = run(i + 1, (l) => TABLE.test(l));
    else if (ALONE.test(line)) i++;
    else if ((m = line.match(HEADING))) {
      block.kind = "heading";
      block.level = m[1].length;
      block.text = m[2];
      i++;
    } else {
      if ((m = line.match(BULLET))) {
        block.kind = "bullet";
        block.lead = m[1];
        block.level = width(indentOf(m[1]));
        block.text = m[2];
      } else {
        block.kind = "text";
        block.text = line.trim();
      }
      // Folgezeilen ohne Leerzeile gehoeren dazu (so liest es auch Markdown).
      i = run(i + 1, isPlain);
      for (let j = start + 1; j < i; j++) block.text += " " + bare(lines[j]).trim();
    }
    i = run(i, (l) => !l.trim()); // Leerzeilen gehoeren zum Block davor
    block.raw = lines.slice(start, i).join("");
    blocks.push(block);
  }

  const h1 = (b: Block) => b.kind === "heading" && b.level === 1;
  const titel =
    blocks.find((b) => h1(b) && b.text.startsWith("🧠")) ??
    (title ? blocks.find((b) => h1(b) && b.text === title) : undefined) ??
    // `##` form (main branches `##`): the first `#` line is the title — with or without 🧠, any text (renames the root).
    (firstH1 ? blocks.find(h1) : undefined);
  if (titel) {
    titel.kind = "title";
    titel.text = titel.text.replace(/^🧠\s*/, "");
  }
  return blocks;
}

/** Baut aus den Bloecken den Baum, den die Ueberschriften und Einrueckungen meinen. */
function treeOf(blocks: Block[]): Item {
  const top: Item = { kind: "heading", text: "", kids: [], parent: null };
  const heads: Array<{ level: number; item: Item }> = [{ level: 0, item: top }];
  let dots: Array<{ level: number; item: Item }> = [];
  /**
   * Der Absatz, an dem die laufende Liste haengt: Punkte DIREKT unter einer
   * Textzeile gehoeren zu ihr („Einkaufen" + Liste darunter). Eine Leerzeile
   * beendet das — dieselbe Regel wie bei Absaetzen: Leerzeile = etwas Neues.
   */
  let owner: Item | null = null;
  const last = <T>(a: T[]) => a[a.length - 1];
  blocks.forEach((b, block) => {
    if (b.kind === "title") top.text = b.text;
    if (b.kind === "title" || b.kind === "foreign") return;
    const item: Item = { kind: b.kind, text: b.text, kids: [], parent: top, block };
    if (b.kind === "heading") {
      while (last(heads).level >= b.level) heads.pop();
      item.parent = last(heads).item;
      heads.push({ level: b.level, item });
      dots = [];
      owner = null;
      if (item.parent === top && (b.text === LOOSE_TITLE || b.text === LOOSE_TITLE_EN) && !top.kids.some((k) => k.id === LOOSE_ID))
        item.id = LOOSE_ID;
    } else if (b.kind === "bullet") {
      // Leerzeile: die Liste des Absatzes ist zu Ende — auch fuer eingerueckte
      // Punkte dahinter, sonst hingen sie an ihrem letzten Punkt.
      if (owner && block > 0 && gap(blocks[block - 1].raw)) {
        owner = null;
        dots = [];
      }
      while (dots.length && last(dots).level >= b.level) dots.pop();
      item.parent = dots.length ? last(dots).item : owner ?? last(heads).item;
      const nr = b.lead.trim();
      if (/^\d+[.)]$/.test(nr)) item.num = nr;
      dots.push({ level: b.level, item });
    } else {
      item.parent = last(heads).item;
      dots = []; // ein Absatz beendet die Aufzaehlung
      owner = item;
    }
    item.parent.kids.push(item);
  });
  return top;
}

/* ------------------------------------------------------------------ */
/* Karte -> Baum                                                       */
/* ------------------------------------------------------------------ */

/**
 * Die Karte in der Form der Notiz.
 *
 * `fix` schreibt zurueck, was die Notiz erzwingt: Text und Punkte stehen in
 * Markdown VOR den Unterueberschriften, unter einem Absatz und unter Stufe 6
 * gibt es nur noch Punkte, und ein Kaestchen steht immer an einem Punkt.
 *
 * Leere Blasen ohne Kinder haben keine Zeile — sie entstehen gerade erst.
 */
function project(doc: MindMapDoc, fix = false): Item {
  const root = rootNode(doc);
  // Einmal sortieren statt fuer jeden Knoten das ganze Dokument zu filtern.
  const kidsOf = new Map<string, MindNode[]>();
  for (const n of doc.nodes) {
    if (!n.parent) continue;
    const list = kidsOf.get(n.parent);
    if (list) list.push(n);
    else kidsOf.set(n.parent, [n]);
  }
  for (const list of kidsOf.values()) list.sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));

  // (Auch die Kopien aus einer eingebetteten Karte stehen im Text — beide
  // Notizen sollen dieselben Aeste zeigen, und was der Nutzer unter eine
  // Einbettung tippt, darf dort nicht wieder verschwinden.)
  const alive = (n: MindNode): boolean => !!lineOf(n) || (kidsOf.get(n.id) ?? []).some(alive);
  const add = (parent: Item, nodes: MindNode[], bullet: boolean, level: number, kopf = false): void => {
    const rows = nodes.filter(alive).map((n) => {
      const kids = (kidsOf.get(n.id) ?? []).filter(alive);
      const kind: Kind = kopf
        ? "heading" // loser Zweig in Variante 2: immer eine `#`
        : bullet || n.kind === "bullet" || n.check !== undefined
          ? "bullet"
          : n.kind === "text" && isPlain(lineOf(n))
          ? "text"
          : level + (doc.headStart === 2 ? 1 : 0) >= 6 // `##` form: one heading level less
          ? "bullet"
          : "heading";
      return { n, kids, kind };
    });
    const sorted = bullet
      ? rows
      : [...rows.filter((r) => r.kind !== "heading"), ...rows.filter((r) => r.kind === "heading")];
    sorted.forEach((r, i) => {
      if (fix) {
        r.n.kind = r.kind === "heading" ? undefined : r.kind;
        r.n.order = i;
      }
      const item: Item = { kind: r.kind, text: lineOf(r.n) || "…", kids: [], parent, id: r.n.id };
      parent.kids.push(item);
      // Unter einem Punkt UND unter einem Absatz stehen Punkte.
      add(item, r.kids, r.kind !== "heading", r.kind === "heading" ? level + 1 : level);
    });
  };

  const top: Item = { kind: "heading", text: doc.title, kids: [], parent: null, id: root.id };
  add(top, kidsOf.get(root.id) ?? [], false, 0);
  const lose = looseNodes(doc).filter(alive);
  // Form der losen Zweige: beim Schreiben (`fix`) die eingestellte — beim
  // Vergleichen die, in der sie zuletzt im Text standen.
  const zwei = fix ? OPT.looseForm === 2 : doc.looseForm === 2;
  if (fix) doc.looseForm = zwei && lose.length ? 2 : undefined;
  if (lose.length && zwei) {
    const ab = top.kids.length;
    add(top, lose, false, 0, true);
    if (fix) sortLoose(doc, top.kids.slice(ab).map((k) => k.id as string));
  } else if (lose.length) {
    const ast: Item = { kind: "heading", text: LOOSE_TITLE, kids: [], parent: top, id: LOOSE_ID };
    top.kids.push(ast);
    add(ast, lose, false, 1);
    if (fix) sortLoose(doc, ast.kids.map((k) => k.id as string));
  }
  return top;
}

/**
 * Bringt lose Zweige in die Reihenfolge `ids`. Sie kennen keine `order` —
 * ihre Reihenfolge ist die im Dokument; getauscht werden nur ihre Plaetze.
 */
function sortLoose(doc: MindMapDoc, ids: string[]): void {
  const rang = new Map(ids.map((id, i) => [id, i]));
  const plaetze: number[] = [];
  const lose: MindNode[] = [];
  doc.nodes.forEach((n, i) => {
    if (!isLoose(n) || !rang.has(n.id)) return;
    plaetze.push(i);
    lose.push(n);
  });
  lose.sort((a, b) => (rang.get(a.id) as number) - (rang.get(b.id) as number));
  plaetze.forEach((platz, i) => (doc.nodes[platz] = lose[i]));
}

/**
 * Abbild einer Karte. `union` = Notiz und Karte kennen sich noch nicht (frisch
 * geoeffnete Notiz, Abgleich gerade eingeschaltet).
 */
export function mirrorOf(doc: MindMapDoc, union = false): NoteMirror {
  const m = project(doc);
  if (union) m.union = true;
  return m;
}

/* ------------------------------------------------------------------ */
/* Zuordnen: welche Zeile ist welche Blase?                            */
/* ------------------------------------------------------------------ */

function walk(item: Item, cb: (i: Item) => void): void {
  for (const k of item.kids) {
    cb(k);
    walk(k, cb);
  }
}

/** Laengste gemeinsame Folge gleicher Texte — die Zeilen, die stehen geblieben sind. */
function lcs(a: Item[], b: Item[], hit: (x: Item, y: Item) => void): void {
  // Der haeufigste Fall zuerst: vorn und hinten ist nichts passiert.
  let s = 0;
  while (s < a.length && s < b.length && a[s].text === b[s].text) hit(a[s], b[s++]);
  let e = 0;
  while (
    e < a.length - s &&
    e < b.length - s &&
    a[a.length - 1 - e].text === b[b.length - 1 - e].text
  ) {
    hit(a[a.length - 1 - e], b[b.length - 1 - e]);
    e++;
  }
  const A = a.slice(s, a.length - e);
  const B = b.slice(s, b.length - e);
  if (!A.length || !B.length) return;
  const w = B.length + 1;
  const len = new Uint16Array((A.length + 1) * w);
  for (let i = A.length - 1; i >= 0; i--)
    for (let j = B.length - 1; j >= 0; j--)
      len[i * w + j] =
        A[i].text === B[j].text
          ? len[(i + 1) * w + j + 1] + 1
          : Math.max(len[(i + 1) * w + j], len[i * w + j + 1]);
  for (let i = 0, j = 0; i < A.length && j < B.length; ) {
    if (A[i].text === B[j].text) hit(A[i++], B[j++]);
    else if (len[(i + 1) * w + j] >= len[i * w + j + 1]) i++;
    else j++;
  }
}

/** Wie aehnlich zwei Zeilen sind: gemeinsamer Anfang und Schluss, 0 … 1. */
function alike(a: string, b: string): number {
  const n = Math.min(a.length, b.length);
  let p = 0;
  while (p < n && a[p] === b[p]) p++;
  let s = 0;
  while (s < n - p && a[a.length - 1 - s] === b[b.length - 1 - s]) s++;
  return (p + s) / Math.max(a.length, b.length, 1);
}

/**
 * Gibt den Zeilen der Notiz (`T`) die IDs des letzten bekannten Stands (`B`).
 *
 * Drei Schritte, vom Sicheren zum Vermuteten:
 *   1. gleicher Text an derselben Stelle  -> dieselbe Blase
 *   2. gleicher Text woanders             -> verschoben (samt Unterzweigen)
 *   3. anderer Text an derselben Stelle   -> umbenannt
 * Was danach uebrig ist, ist neu (Notiz) bzw. geloescht (Stand).
 *
 * Gibt die vergebenen IDs zurueck.
 */
function match(T: Item, B: Item): Set<string> {
  const used = new Set<string>();
  const pairs: Array<[Item, Item]> = [];
  let open: Array<[Item, Item]> = [];
  const pair = (t: Item, b: Item) => {
    t.id = b.id;
    used.add(b.id as string);
    pairs.push([t, b]);
    open.push([t, b]);
  };
  const frei = (b: Item) => !used.has(b.id as string) && b.id !== LOOSE_ID;

  T.id = B.id;
  pairs.push([T, B]);
  open.push([T, B]);
  const tLose = T.kids.find((k) => k.id === LOOSE_ID);
  const bLose = B.kids.find((k) => k.id === LOOSE_ID);
  if (tLose && bLose) pair(tLose, bLose);

  const gleich = () => {
    while (open.length) {
      const [t, b] = open.pop() as [Item, Item];
      lcs(t.kids.filter((k) => !k.id), b.kids.filter(frei), pair);
    }
  };

  const verschoben = (): boolean => {
    const freie = new Map<string, Item[]>();
    walk(B, (b) => {
      if (!frei(b)) return;
      const list = freie.get(b.text);
      if (list) list.push(b);
      else freie.set(b.text, [b]);
    });
    if (!freie.size) return false;
    let treffer = false;
    walk(T, (t) => {
      if (t.id) return;
      const b = freie.get(t.text)?.find(frei);
      if (!b) return;
      pair(t, b);
      treffer = true;
    });
    return treffer;
  };

  const umbenannt = (): boolean => {
    let treffer = false;
    const luecke = (ts: Item[], bs: Item[]) => {
      if (!ts.length || !bs.length) return;
      if (ts.length === 1 && bs.length === 1) {
        pair(ts[0], bs[0]);
        treffer = true;
        return;
      }
      for (const t of ts) {
        let best: Item | null = null;
        let wert = 0.5;
        for (const b of bs) {
          const a = frei(b) ? alike(t.text, b.text) : 0;
          if (a >= wert) {
            best = b;
            wert = a;
          }
        }
        if (best) {
          pair(t, best);
          treffer = true;
        }
      }
    };
    for (const [t, b] of pairs.slice()) {
      const stelle = new Map(b.kids.map((k, i) => [k.id as string, i]));
      let von = 0;
      let ts: Item[] = [];
      for (const k of t.kids) {
        if (!k.id) {
          ts.push(k);
          continue;
        }
        const i = stelle.get(k.id);
        if (i === undefined || i < von) continue; // von woanders hergezogen
        luecke(ts, b.kids.slice(von, i).filter(frei));
        ts = [];
        von = i + 1;
      }
      luecke(ts, b.kids.slice(von).filter(frei));
    }
    return treffer;
  };

  for (;;) {
    gleich();
    if (verschoben()) continue;
    // Beim Zusammenlegen wird nicht geraten: was anders heisst, ist etwas anderes.
    if (B.union || !umbenannt()) break;
  }
  return used;
}

/* ------------------------------------------------------------------ */
/* Notiz -> Karte                                                      */
/* ------------------------------------------------------------------ */

/** Uebernimmt in die Karte, was die Notiz gegenueber dem Stand `B` geaendert hat. */
function adopt(doc: MindMapDoc, T: Item, B: Item, used: Set<string>): { added: string[]; changed: boolean } {
  const root = rootNode(doc);
  const stand = new Map<string, Item>();
  walk(B, (b) => stand.set(b.id as string, b));
  const byId = new Map(doc.nodes.map((n) => [n.id, n]));
  // Blasen, die der Stand nicht kennt: in der Karte neu — oder bei einem
  // frueheren Durchgang ueber denselben Text schon angelegt.
  const eigene = doc.nodes.filter((n) => n !== root && !stand.has(n.id));
  const added: string[] = [];
  let changed = false;

  if (T.text && T.text !== B.text) {
    doc.title = root.text = T.text;
    changed = true;
  }

  const hang = (node: MindNode, parentId: string) => {
    if (parentId === LOOSE_ID) {
      node.parent = null;
      node.loose = true;
      node.side = undefined;
    } else {
      node.parent = parentId;
      node.loose = undefined;
    }
  };
  const zwei = doc.looseForm === 2; // so stehen die losen Zweige im Text, der gerade gelesen wird
  const haengtAn = (n: MindNode, parentId: string) =>
    parentId === LOOSE_ID
      ? isLoose(n)
      : n.parent === parentId || (zwei && parentId === root.id && isLoose(n));

  /** Reihenfolge der Notiz, je Elternknoten. */
  const folge = new Map<string, string[]>();
  const visit = (t: Item, parentId: string): void => {
    for (const k of t.kids) {
      if (k.id === LOOSE_ID) {
        visit(k, LOOSE_ID);
        continue;
      }
      const b = k.id ? stand.get(k.id) : undefined;
      let node: MindNode | null = null;
      if (k.id) node = byId.get(k.id) ?? null;
      else {
        // Schon angelegt? Dann dieselbe Blase nehmen statt eine zweite zu bauen.
        const i = eigene.findIndex((n) => haengtAn(n, parentId) && lineOf(n) === k.text);
        if (i >= 0) node = eigene.splice(i, 1)[0];
      }
      if (k.id && !node) {
        // In der Karte geloescht: die Zeile faellt weg. Neue Zeilen darunter
        // sind aber Text des Nutzers — sie ruecken eine Ebene hoeher.
        visit(k, parentId);
        continue;
      }
      if (!node) {
        const p = byId.get(parentId) ?? root;
        node = {
          id: newId(),
          text: "",
          parent: null,
          // Vorlaeufig — die View setzt neue Blasen ordentlich hin.
          x: p.x + 220,
          y: p.y + 44 * (folge.get(parentId)?.length ?? 0),
          order: 0,
        };
        Object.assign(node, fieldsOf(k.text, k.kind));
        node.nt = true; // aus dem Text der Notiz — „✍️ Notiz-Blasen ausblenden" kennt sie daran
        if (k.kind !== "heading") node.kind = k.kind;
        hang(node, parentId);
        doc.nodes.push(node);
        byId.set(node.id, node);
        added.push(node.id);
        changed = true;
      } else if (b) {
        // Bekannte Blase: nur uebernehmen, was die NOTIZ geaendert hat.
        if (b.text !== k.text || b.kind !== k.kind) {
          const vorher = node.hl;
          Object.assign(node, fieldsOf(k.text, k.kind));
          // `==` sagt nur „hervorgehoben" — die Art (gefuellt / roter Rand) kennt die Karte.
          // Ohne `==` wird ein loser Zweig ausdruecklich normal, sonst waere er gefuellt.
          if (OPT.highlight) {
            if (node.hl) node.hl = vorher === "ring" ? "ring" : "fill";
            else node.hl = vorher === "off" || (vorher && isLoose(node)) ? "off" : undefined;
          }
          changed = true;
        }
        if (b.kind !== k.kind) {
          node.kind = k.kind === "heading" ? undefined : k.kind;
          changed = true;
        }
        if ((b.parent as Item).id !== parentId) {
          hang(node, parentId);
          changed = true;
        }
      }
      k.id = node.id;
      node.num = k.num; // display only: the data block never stores it
      // Lose Zweige kennen keine `order` — ihre Reihenfolge fuehrt `sortLoose`.
      const reihe = isLoose(node) ? LOOSE_ID : parentId;
      const list = folge.get(reihe);
      if (list) list.push(node.id);
      else folge.set(reihe, [node.id]);
      visit(k, node.id);
    }
  };
  visit(T, root.id);

  // Was in der Notiz fehlt, wurde dort geloescht. Erst jetzt — verschobene
  // Unterzweige haengen inzwischen woanders und gehen nicht mit unter.
  if (!B.union)
    for (const id of stand.keys())
      if (id !== LOOSE_ID && !used.has(id) && findNode(doc, id)) { // findNode: der Teilbaum kann schon mit weg sein
        removeNode(doc, id);
        changed = true;
      }

  const frisch = new Set(added);
  for (const [parentId, ids] of folge) {
    const lose = parentId === LOOSE_ID;
    const jetzt = lose
      ? looseNodes(doc)
      : doc.nodes
          .filter((n) => n.parent === parentId)
          .sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
    // Was nur die Karte kennt, bleibt hinter seinem Vorgaenger. Hat es keinen,
    // kommt es ans ENDE: Der Text des Nutzers steht zuerst — sonst schoebe sich
    // beim Einschalten die ganze Karte vor seine Zeilen.
    const neu = ids.slice();
    const inNotiz = new Set(ids);
    let davor: string | null = null;
    for (const n of jetzt) {
      if (frisch.has(n.id)) continue; // eben erst angelegt — steht noch nirgends richtig
      if (!inNotiz.has(n.id)) neu.splice(davor ? neu.indexOf(davor) + 1 : neu.length, 0, n.id);
      davor = n.id;
    }
    if (jetzt.length === neu.length && jetzt.every((n, i) => n.id === neu[i])) continue;
    changed = true;
    if (lose) sortLoose(doc, neu);
    else neu.forEach((id, i) => ((byId.get(id) as MindNode).order = i));
  }

  if (changed) sanitize(doc);
  return { added, changed };
}

/* ------------------------------------------------------------------ */
/* Karte -> Notiz                                                      */
/* ------------------------------------------------------------------ */

/** Leerzeilen am Ende eines Blocks — sie bleiben, auch wenn die Zeile neu geschrieben wird. */
const tailOf = (raw: string) => raw.slice(raw.replace(/\s+$/, "").length) || "\n";
/** Wie viele Ueberschriften-Ebenen unter (und mit) diesem Knoten liegen. */
const height = (item: Item): number =>
  item.kind === "heading" ? 1 + Math.max(0, ...item.kids.map(height)) : 0;

/**
 * Schreibt die Karte in den Text — und laesst jede Zeile stehen, deren Blase
 * sich nicht geaendert hat.
 *
 * `T` ist der eben gelesene Baum der Notiz (jede Zeile kennt ihre Blase).
 * Gibt den neuen Text und sein Abbild zurueck.
 */
function emit(blocks: Block[], T: Item, doc: MindMapDoc): { text: string; mirror: Item } {
  const zeile = new Map<string, number>(); // Blase -> ihr Block
  walk(T, (t) => {
    if (t.id && t.block !== undefined) zeile.set(t.id, t.block);
  });

  // Neue Blasen aus der Karte: ein langes Blatt ist ein Satz, keine Ueberschrift.
  const eltern = new Set(doc.nodes.map((n) => n.parent));
  const wurzel = rootNode(doc);
  for (const n of doc.nodes)
    if (n !== wurzel && !n.kind && !zeile.has(n.id) && !eltern.has(n.id) && lineOf(n).length > LONG)
      n.kind = "text";

  const P = project(doc, true);
  // Loose-branches heading: keep the word the note already uses; a new heading follows the interface language.
  const pLose = P.kids.find((k) => k.id === LOOSE_ID);
  if (pLose) pLose.text = T.kids.find((k) => k.id === LOOSE_ID)?.text ?? looseTitle("");

  // Fremde Bloecke (und die Titelzeile) bleiben hinter dem Block, hinter dem
  // sie standen. Faellt der weg, ruecken sie zum naechsten davor auf.
  const lebt = new Set<number>();
  walk(P, (p) => {
    const i = zeile.get(p.id as string);
    if (i !== undefined) lebt.add(i);
  });
  const OBEN = -1;
  const danach = new Map<number, number[]>();
  let anker = OBEN;
  let titel = -1;
  blocks.forEach((b, i) => {
    if (b.kind === "title") titel = i;
    if (b.kind === "title" || b.kind === "foreign") {
      const list = danach.get(anker);
      if (list) list.push(i);
      else danach.set(anker, [i]);
    } else if (lebt.has(i)) anker = i;
  });

  /**
   * `src` = Stelle in der alten Notiz, -1 = neu.
   * `own` = gehoert zur Liste direkt unter einem Absatz — sie steht ohne
   * Leerzeile da, sonst waere sie beim naechsten Lesen keine Liste dieses Absatzes mehr.
   */
  const out: Array<{ raw: string; kind: Block["kind"]; src: number; own?: boolean }> = [];
  // The title line keeps its own form: with 🧠 if it has one, without if not. New notes in the `##` form get none.
  const alt = titel >= 0 ? bare(blocks[titel].raw.split("\n")[0]) : "";
  const hirn = titel >= 0 ? /^#\s+🧠/.test(alt) : doc.headStart !== 2;
  const kopf = hirn ? `# 🧠 ${doc.title}` : `# ${doc.title}`;
  const fremd = (nach: number) => {
    for (const i of danach.get(nach) ?? []) {
      const b = blocks[i];
      const raw =
        i === titel && bare(b.raw.split("\n")[0]) !== kopf ? kopf + tailOf(b.raw) : b.raw;
      out.push({ raw, kind: b.kind, src: i, own: out.length ? out[out.length - 1].own : false });
    }
  };
  if (titel < 0) out.push({ raw: kopf + "\n\n", kind: "title", src: -1 });
  fremd(OBEN);

  /**
   * `level` = Stufe der Ueberschrift von `p` · `lead` = seine Einrueckung, falls Punkt ·
   * `own` = wir sind in der Liste unter einem Absatz.
   */
  const schreibe = (p: Item, level: number, lead: string | null, own: boolean): void => {
    let hoechstens = 6; // Stufe der vorigen Ueberschrift — tiefer und sie waere deren Kind
    let vorPunkt: string | null = null; // voriger Punkt im selben Lauf
    for (const k of p.kids) {
      const i = zeile.get(k.id as string);
      const b = i === undefined ? null : blocks[i];
      let first: string;
      let same = !!b && b.kind === k.kind && b.text === k.text;
      let kLevel = level;
      let kLead: string | null = null;
      if (k.kind === "heading") {
        // Die Stufe des Nutzers bleibt, solange sie dasselbe bedeutet (`###` direkt unter `#`).
        const bleibt =
          !!b &&
          b.kind === "heading" &&
          b.level > level &&
          b.level <= hoechstens &&
          b.level + height(k) - 1 <= 6;
        kLevel = hoechstens = bleibt ? b.level : level + 1;
        same = same && bleibt;
        first = `${"#".repeat(kLevel)} ${k.text}`;
        vorPunkt = null;
      } else if (k.kind === "bullet") {
        const min = lead === null ? -1 : width(indentOf(lead));
        const max: number = vorPunkt === null ? Infinity : width(indentOf(vorPunkt));
        const bleibt: boolean = !!b && b.kind === "bullet" && b.level > min && b.level <= max;
        const marke = b && b.kind === "bullet" ? b.lead.slice(indentOf(b.lead).length) : "- ";
        kLead = vorPunkt = bleibt
          ? (b as Block).lead
          : (vorPunkt !== null ? indentOf(vorPunkt) : lead === null ? "" : indentOf(lead) + "\t") + marke;
        same = same && bleibt;
        first = kLead + k.text;
      } else {
        first = k.text;
        vorPunkt = null;
      }
      // Leerzeilen hinter der Zeile bleiben — ausser sie wechselt die Form.
      const raw =
        b && same ? b.raw : first + (b && b.kind === k.kind ? tailOf(b.raw) : k.kind === "bullet" ? "\n" : "\n\n");
      out.push({ raw, kind: k.kind, src: i ?? -1, own });
      // Die Liste eines Absatzes steht DIREKT unter ihm — Fremdes erst danach.
      const liste = k.kind === "text" && k.kids.length > 0;
      if (i !== undefined && !liste) fremd(i);
      schreibe(k, kLevel, kLead, own || k.kind === "text");
      if (i !== undefined && liste) fremd(i);
    }
  };
  schreibe(P, doc.headStart === 2 ? 1 : 0, null, false); // `##` form: main branches one level down

  let text = "";
  let vor: (typeof out)[number] | null = null;
  for (const o of out) {
    if (vor && o.kind === "bullet") {
      // Punkt in der Liste eines Absatzes: dicht an die Zeile davor.
      if (o.own) text = text.replace(/\s+$/, "") + "\n";
      // Punkt NEBEN einem Absatz (oder hinter dessen Liste): Leerzeile, sonst hinge er daran.
      else if ((vor.kind === "text" || vor.own) && !gap(text)) text += text.endsWith("\n") ? "\n" : "\n\n";
    }
    // Standen zwei Bloecke schon so hintereinander, bleibt die Naht, wie sie war.
    if (vor && !(vor.src >= 0 && o.src === vor.src + 1)) {
      if (!text.endsWith("\n")) text += "\n";
      const leerzeile = /\n[ \t]*\r?\n$/.test(text);
      // Ein Absatz ohne Leerzeile davor wuerde mit dem Block davor verschmelzen.
      const noetig =
        o.kind === "text"
          ? vor.kind !== "heading" && vor.kind !== "title"
          : o.kind === "heading" || o.kind === "title";
      if (noetig && !leerzeile) text += "\n";
    }
    text += o.raw;
    vor = o;
  }
  if (text && !text.endsWith("\n")) text += "\n";
  return { text, mirror: P };
}

/* ------------------------------------------------------------------ */
/* Die beiden Wege                                                     */
/* ------------------------------------------------------------------ */

function pull(text: string, doc: MindMapDoc, base: NoteMirror) {
  const blocks = parse(text, base.text, doc.headStart === 2);
  const T = treeOf(blocks);
  const used = match(T, base);
  const r = adopt(doc, T, base, used);
  if (!T.text) T.text = doc.title; // keine Titelzeile in der Notiz — der Titel gilt trotzdem
  return { blocks, T, ...r };
}

/**
 * Notiz -> Karte. `base` = Abbild des letzten Abgleichs (`mirrorOf` der Karte
 * aus dem Datenblock, oder das `mirror` des vorigen Aufrufs).
 */
export function pullNote(text: string, doc: MindMapDoc, base: NoteMirror): PullResult {
  const r = pull(text, doc, base);
  return { added: r.added, changed: r.changed, mirror: r.T };
}

/**
 * Beide Wege in einem Zug: erst lesen, was im Text neu ist, dann schreiben,
 * was in der Karte neu ist. Gibt den neuen Text der Notiz zurueck.
 */
export function syncNote(text: string, doc: MindMapDoc, base: NoteMirror): PullResult & { text: string } {
  const r = pull(text, doc, base);
  const e = emit(r.blocks, r.T, doc);
  return { text: e.text, added: r.added, changed: r.changed, mirror: e.mirror };
}
