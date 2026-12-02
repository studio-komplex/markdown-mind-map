/**
 * Die visuelle Arbeitsflaeche.
 *
 * Eine geoeffnete View haengt an genau EINER Markdown-Datei. Jede Aenderung an
 * der Zeichenflaeche schreibt (gebuendelt) dieselbe Datei neu — das ist der
 * „Echtzeit"-Teil. Aenderungen von aussen an der Datei laden die Map neu.
 */

import {
  App,
  ItemView,
  Menu,
  MenuItem,
  Modal,
  Notice,
  Platform,
  TFile,
  TFolder,
  WorkspaceLeaf,
  debounce,
  normalizePath,
  setIcon,
} from "obsidian";
import { Lang, getLang, setLang, t } from "./i18n";

import {
  BRANCH_COLORS,
  LayoutMode,
  MindMapDoc,
  MindNode,
  NodeSide,
  addChild,
  childrenOf,
  cloneDoc,
  collapseToMainBranches,
  depthOf,
  descendantsOf,
  einzeilig,
  emptyDoc,
  expandAll,
  findNode,
  isAncestor,
  isCollapsedToMain,
  mirrorSubtree,
  moveSubtree,
  newId,
  nextOrder,
  detachNode,
  isLoose,
  looseNodes,
  removeNode,
  reparent,
  rootNode,
  sanitize,
  setSideCascade,
  sideOf,
  NODE_SIZES,
  NODE_SIZES_NEU,
  NodeSize,
} from "./model";
import {
  BranchForm,
  DeclutterResult,
  Measure,
  applyLayout,
  countOverlaps,
  placeNew,
  resolveOverlaps,
  suggestPosition,
  tidyBranches,
} from "./layout";
import {
  AUSSERHALB_NICHT_MOEGLICH,
  ausserhalbMoeglich,
  speicherDialog,
  findeAussen,
  istAusserhalb,
  leseAussen,
  ordnerAussen,
  schreibeAussen,
  verbinde,
} from "./ablage";
import { GestureController, HitInfo, PointerLike } from "./gestures";
import { fit as fitCamera, keepInsideStrip, pinch as pinchCamera, zoomAt } from "./camera";
import {
  NodeBox,
  Scene,
  TextMeasurer,
  displayText,
  renderScene,
  sceneBounds,
  svgEl,
  SIZE_NAMES,
  paletteColor,
} from "./render";
import {
  ClipPayload,
  ConflictError,
  KONFLIKT_HINWEIS,
  ParseResult,
  REGION_START,
  REGION_START_EN,
  applyToMarkdown,
  assignBranchColors,
  copyNodes,
  dataBlockOf,
  docToMarkdown,
  insertNoteEntry,
  markdownToDoc,
  parseClip,
  pasteNodes,
  pullMarkdown,
  docToNote,
  readable,
} from "./serialize";
import type { NoteMirror } from "./notesync";
import {
  EmbedSnap,
  dropGuests,
  embedSnap,
  hasUnpushed,
  hideEmbed,
  pullEmbed,
  pushEmbed,
  releaseEmbed,
} from "./embed";
import type MindMapStudioPlugin from "./main";

export const VIEW_TYPE_MINDMAP_STUDIO = "mindmap-studio-view";

const COLOR_NAMES: Array<[string, string]> = [
  ["Rot", BRANCH_COLORS[0]],
  ["Orange", BRANCH_COLORS[1]],
  ["Gelb", BRANCH_COLORS[2]],
  ["Grün", BRANCH_COLORS[3]],
  ["Türkis", BRANCH_COLORS[4]],
  ["Blau", BRANCH_COLORS[5]],
  ["Violett", BRANCH_COLORS[6]],
  ["Magenta", BRANCH_COLORS[7]],
  ["Braun", BRANCH_COLORS[8]],
  ["Schiefer", BRANCH_COLORS[9]],
];

/**
 * Ab wieviel Pixeln Ueberhang die Zeichenflaeche gekappt wird.
 *
 * ⚠️ Nicht kleiner waehlen: Ein paar Pixel ragen durch Raender, Rundungen und
 * Sicherheitsabstaende fast immer heraus. Mit einer Schwelle von 4 px hielt
 * die View das faelschlich fuer eine offene Tastatur und verkuerzte die
 * Flaeche dauerhaft auf Tastaturhoehe. Eine echte Bildschirmtastatur nimmt
 * 300–450 px ein, liegt also weit ueber dieser Schwelle.
 */
const KEYBOARD_OVERHANG = 80;

/* ------------------------------------------------------------------ */
/* Leiste und Menü anpassbar (seit 1.27.0)                             */
/* ------------------------------------------------------------------ */

/** Gespeicherte Anordnung: Reihenfolge der IDs und welche ausgeblendet sind. */
export interface Anordnung {
  order: string[];
  hidden: string[];
}

/**
 * Gespeicherte Reihenfolge mit allen bekannten IDs abgleichen: Unbekanntes
 * fällt weg, Fehlendes (neu dazugekommen) rückt hinter seinen Vorgänger aus
 * der Vorgabe. Leere Liste = Vorgabe.
 */
export function ordne(gespeichert: string[], alle: readonly string[]): string[] {
  const bekannt = new Set(alle);
  const out = [...new Set(gespeichert)].filter((id) => bekannt.has(id));
  const drin = new Set(out);
  alle.forEach((id, i) => {
    if (drin.has(id)) return;
    out.splice(i ? out.indexOf(alle[i - 1]) + 1 : 0, 0, id);
    drin.add(id);
  });
  return out;
}

/**
 * Alle Knöpfe der Leiste in der Vorgabe-Reihenfolge (= die Leiste bis 1.26).
 * `label`/`title` sind deutsche Schlüssel für `t()`. `touch`: nur am Handy.
 * `sep…`/`spacer` sind Trennlinie bzw. „Rest nach rechts“, `lang` der EN|DE-Schalter.
 */
export const LEISTE: ReadonlyArray<{ id: string; label: string; title: string; touch?: true; icon?: string; emoji?: string; tint?: number }> = [
  // icon = Obsidian line icon, emoji = emoji style, tint = colour group (1 history · 2 edit · 3 view · 4 clipboard · 5 note · 6 help) — toolbar styles since 1.28.0
  { id: "undo", label: "↩", title: "Rückgängig (Strg+Z)", icon: "undo-2", emoji: "↩️", tint: 1 },
  { id: "redo", label: "↪", title: "Wiederherstellen (Strg+Umschalt+Z)", icon: "redo-2", emoji: "↪️", tint: 1 },
  { id: "sep1", label: "│", title: "Trennlinie" },
  // ✕ = delete the branch (since 1.32.4: before ＋ Branch; 🗑️ is only "delete note")
  { id: "delete", label: "✕", title: "Ausgewählten Ast löschen (Entf)", icon: "x", emoji: "❌", tint: 2 },
  { id: "branch", label: "＋ Zweig", title: "Neuen Unterzweig am ausgewählten Knoten anlegen (Tab)", icon: "git-branch-plus", emoji: "🌿", tint: 2 },
  { id: "sibling", label: "＋ Nachbar", title: "Geschwisterzweig anlegen (Enter)", icon: "list-plus", emoji: "➕", tint: 2 },
  { id: "rename", label: "✏️", title: "Umbenennen (F2 oder Doppelklick)", icon: "pencil", emoji: "✏️", tint: 2 },
  { id: "emoji", label: "😊", title: "Emoji einfügen — beim Bearbeiten einer Blase an der Schreibmarke", icon: "smile", emoji: "😊", tint: 2 },
  { id: "marquee", label: "⬚ Auswahl", title: "Rahmen über mehrere Blasen ziehen (am Rechner auch: Umschalt + ziehen)", icon: "box-select", emoji: "🔲", tint: 2 },
  { id: "fitTouch", label: "⤢", title: "Alles ins Bild holen", touch: true, icon: "maximize", emoji: "🎯", tint: 3 },
  { id: "sep2", label: "│", title: "Trennlinie" },
  { id: "color", label: "🎨", title: "Farbe des Astes wählen", icon: "palette", emoji: "🎨", tint: 3 },
  { id: "layout", label: "🧭 Anordnung", title: "Auto-Layout wählen", icon: "layout-grid", emoji: "🧭", tint: 3 },
  { id: "fold", label: "⊟ Nur Hauptzweige", title: "Alle Unterzweige einklappen", icon: "chevrons-down-up", emoji: "🔽", tint: 3 },
  { id: "noteBubbles", label: "✍️ Notiz-Blasen ausblenden", title: "Blasen, die aus dem Text der Notiz kamen, aus- und einblenden — die Notiz bleibt, wie sie ist", icon: "eye-off", emoji: "✍️", tint: 3 },
  { id: "fit", label: "⤢ Einpassen", title: "Alles ins Bild holen (F)", icon: "maximize", emoji: "🎯", tint: 3 },
  { id: "zoomIn", label: "＋", title: "Hineinzoomen", touch: true, icon: "zoom-in", emoji: "🔍", tint: 3 },
  { id: "zoomOut", label: "－", title: "Herauszoomen", touch: true, icon: "zoom-out", emoji: "🔎", tint: 3 },
  { id: "copy", label: "📋 Kopieren", title: "Kopieren (mit Unterzweigen, Strg+C)", icon: "copy", emoji: "📋", tint: 4 },
  { id: "cut", label: "✂️ Ausschneiden", title: "Ausschneiden (Strg+X)", icon: "scissors", emoji: "✂️", tint: 4 },
  { id: "paste", label: "📥 Einfügen", title: "Einfügen (Strg+V)", icon: "clipboard-paste", emoji: "📥", tint: 4 },
  { id: "duplicate", label: "⧉ Ast duplizieren", title: "Ast duplizieren (Strg+D)", icon: "copy-plus", emoji: "📑", tint: 4 },
  { id: "tidy", label: "🧹 Aufräumen", title: "Aufräumen (Auswahl oder dieser Ast)", icon: "brush-cleaning", emoji: "🧹", tint: 4 },
  { id: "spacer", label: "⟷", title: "Ab hier rechtsbündig" },
  { id: "sync", label: "↔️ Abgleich", title: "Notiz ↔ Karte: Überschriften und Text der Notiz sind die Äste — in beide Richtungen (an/aus)", icon: "arrow-left-right", emoji: "🔄", tint: 5 },
  { id: "backup", label: "📤 Sichern", title: "Karte als Markdown, Daten oder Bild wegsichern", icon: "save", emoji: "💾", tint: 5 },
  { id: "share", label: "📥 Speichern unter", title: "Speichern unter: PDF, Markdown, SVG oder PNG", icon: "download", emoji: "📥", tint: 5 },
  { id: "source", label: "👁 Quelltext", title: "Den Markdown-Text daneben mitlesen und bearbeiten", icon: "code", emoji: "👁️", tint: 5 },
  { id: "note", label: "📄 Notiz", title: "Die erzeugte Markdown-Notiz in einem Tab öffnen", icon: "file-text", emoji: "📄", tint: 5 },
  { id: "deleteNote", label: "🗑️", title: "Diese Mind-Map-Notiz löschen (in den Papierkorb)", icon: "trash-2", emoji: "🗑️", tint: 5 },
  { id: "help", label: "❔", title: "Tastenkürzel & Bedienung", icon: "circle-help", emoji: "❓", tint: 6 },
  { id: "settings", label: "⚙️", title: "Einstellungen von MarkDown MindMap öffnen", icon: "settings", emoji: "⚙️", tint: 6 },
  { id: "theme", label: "🌓", title: "Hell/Dunkel nur für diese Karte — nochmal = wie das System", icon: "sun-moon", emoji: "🌓", tint: 6 },
  { id: "lang", label: "EN|DE", title: "Sprache der Oberfläche" },
  // since 1.42.0: one cog; a column of buttons drops down from it (wish 19.11.2026)
  { id: "more", label: "⚙️ Menü", title: "Hell/Dunkel, Speichern, Hilfe, Einstellungen, Sprache", icon: "settings", emoji: "⚙️", tint: 6 },
];
/** Buttons that sit in the cog's drop-down column instead of the bar (since 1.42.0) — while the cog is shown. */
export const IM_ZAHNRAD = ["theme", "share", "backup", "help", "settings", "lang"];
/** Toolbar styles (since 1.28.0): standard = labels as before; the others are compact icon styles. */
export const BAR_STYLES: Record<string, string> = {
  standard: "Standard",
  line: "Linien-Icons",
  emoji: "Emoji",
  color: "Farbige Icons mit Text",
};
/** Ausgeschriebene Namen für den Stil „color“ (seit 1.41.0) — wo die Beschriftung nur ein Zeichen ist. */
const KNOPF_NAME: Record<string, string> = {
  undo: "Schritt zurück", redo: "Schritt vor", delete: "Ast löschen", rename: "Umbenennen", emoji: "Emoji",
  color: "Astfarbe", fitTouch: "Ins Bild", zoomIn: "Größer", zoomOut: "Kleiner", deleteNote: "Notiz löschen",
  help: "Hilfe", settings: "Einstellungen", theme: "Hell/Dunkel", more: "Menü",
};
function ausgeschrieben(id: string, label: string): string {
  if (KNOPF_NAME[id]) return t(KNOPF_NAME[id]);
  const ohne = t(label).replace(/^[^\p{L}\p{N}]+/u, "").trim();
  return ohne || t(label);
}
/** Knöpfe, die es neu gibt — anfangs ausgeblendet, die Leiste bleibt wie bisher. */
export const LEISTE_EXTRA = ["copy", "cut", "paste", "duplicate", "tidy"];

/**
 * Alle Punkte des Blasen-Menüs (Rechtsklick / langes Drücken) in der Vorgabe-
 * Reihenfolge; `s…` sind Trennlinien. `wenn`: erscheint nur in diesem Fall.
 * Die Namen sind die (deutschen) Menütexte — für die Liste in den Einstellungen.
 */
export const MENUE: ReadonlyArray<{ id: string; name: string; wenn?: string }> = [
  { id: "attach", name: "🔗 Mit der Wurzel verbinden", wenn: "nur bei losem Zweig" },
  { id: "dragHint", name: "↪ … oder auf einen Knoten ziehen", wenn: "nur bei losem Zweig" },
  { id: "detach", name: "✂️ Vom Baum lösen (loser Zweig)", wenn: "nicht an der Wurzel" },
  { id: "s1", name: "│" },
  { id: "color", name: "🎨 Farbe" },
  { id: "shape", name: "⬭ Form: rund" },
  { id: "hlFill", name: "✨ Hervorheben (ganz gefüllt)", wenn: "nur mit Hervorheben „neu“" },
  { id: "hlRing", name: "🔴 Hervorheben (roter Rand)", wenn: "nur mit Hervorheben „neu“" },
  { id: "size", name: "📏 Größe: {0}" },
  { id: "icon", name: "😊 Zeichen …" },
  { id: "edgeText", name: "✒️ Text auf den Ast von „{0}“ …", wenn: "nicht an der Wurzel" },
  { id: "s2", name: "│" },
  { id: "rename", name: "✏️ Umbenennen" },
  { id: "duplicate", name: "⧉ Ast duplizieren", wenn: "nicht an der Wurzel" },
  { id: "s3", name: "│" },
  { id: "copy", name: "📋 Kopieren (mit Unterzweigen)" },
  { id: "cut", name: "✂️ Ausschneiden", wenn: "nicht an der Wurzel" },
  { id: "paste", name: "📥 Hier einfügen" },
  { id: "s4", name: "│" },
  { id: "collapse", name: "▾ Einklappen" },
  { id: "left", name: "◀ Nach links ausrichten", wenn: "nicht an der Wurzel" },
  { id: "right", name: "▶ Nach rechts ausrichten", wenn: "nicht an der Wurzel" },
  { id: "sideAuto", name: "↔ Seite automatisch (zurzeit {0})", wenn: "nicht an der Wurzel" },
  { id: "tidy", name: "🧹 Aufräumen (Auswahl oder dieser Ast)" },
  { id: "arrange", name: "🧭 Auswahl anders anordnen …" },
  { id: "s5", name: "│" },
  { id: "noteForm", name: "📄 In der Notiz: {0} …", wenn: "nur bei abgeglichener Notiz" },
  { id: "check", name: "☑ Aufgabe mit Kästchen (zum Abhaken)", wenn: "nicht an der Wurzel" },
  { id: "s6", name: "│" },
  { id: "openTab", name: "📖 „{0}\" in neuem Tab öffnen", wenn: "nur bei verknüpfter Blase" },
  { id: "openSplit", name: "↔️ … daneben öffnen (geteilte Ansicht)", wenn: "nur bei verknüpfter Blase, am Rechner" },
  { id: "openStudio", name: "… in MarkDown MindMap öffnen", wenn: "nur bei verknüpfter Blase" },
  { id: "link", name: "🔗 Mit einer Notiz verknüpfen …" },
  { id: "guests", name: "🔁 Einbetten — Äste aus „{0}“ hier zeigen", wenn: "nur an der Wurzel einer eingebetteten Karte" },
  { id: "embed", name: "🔁 Einbetten (![[…]]) — beide Notizen bekommen die Äste der anderen", wenn: "nur bei verknüpfter Blase" },
  { id: "crossLink", name: "↔️ Querverbindung ziehen …" },
  { id: "unlink", name: "✖️ {0} Querverbindung(en) lösen", wenn: "nur mit Querverbindungen" },
  { id: "nodeNote", name: "📝 Notiz zum Knoten …" },
  { id: "noteInsert", name: "📤 Notiz in bestehende Notiz eintragen …", wenn: "nur wenn die Blase eine Notiz hat" },
  { id: "s7", name: "│" },
  { id: "delete", name: "🗑 Ast löschen", wenn: "nicht an der Wurzel" },
  { id: "s8", name: "│" },
  { id: "child", name: "＋ Unterzweig" },
  { id: "sibling", name: "＋ Nachbarzweig", wenn: "nicht an der Wurzel" },
];

/**
 * Minimal one-page PDF around a JPEG (since 1.30.0) — no library. PDF can carry
 * JPEG data as is (`/DCTDecode`), so only the few structure lines are written.
 * `w`/`h` = page size in points, `pxW`/`pxH` = picture size in pixels.
 */
function jpegPdf(jpg: Uint8Array, pxW: number, pxH: number, w: number, h: number): Uint8Array {
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  const offsets: number[] = [];
  let len = 0;
  const add = (x: string | Uint8Array) => {
    const b = typeof x === "string" ? enc.encode(x) : x;
    parts.push(b);
    len += b.length;
  };
  const obj = (n: number, ...body: Array<string | Uint8Array>) => {
    offsets[n] = len;
    add(`${n} 0 obj\n`);
    body.forEach(add);
    add("\nendobj\n");
  };
  const draw = `q ${w} 0 0 ${h} 0 0 cm /Im Do Q`;
  add("%PDF-1.4\n");
  obj(1, "<< /Type /Catalog /Pages 2 0 R >>");
  obj(2, "<< /Type /Pages /Kids [3 0 R] /Count 1 >>");
  obj(3, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /XObject << /Im 4 0 R >> >> /Contents 5 0 R >>`);
  obj(4, `<< /Type /XObject /Subtype /Image /Width ${pxW} /Height ${pxH} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpg.length} >>\nstream\n`, jpg, "\nendstream");
  obj(5, `<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`);
  const xref = len;
  add(`xref\n0 6\n0000000000 65535 f \n${offsets.slice(1).map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`);
  add(`trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  const out = new Uint8Array(len);
  let at = 0;
  for (const p of parts) out.set(p, (at += p.length) - p.length);
  return out;
}

const LAYOUT_NAMES: Array<[LayoutMode, string]> = [
  ["free", "✋ Frei (Handarbeit)"],
  ["map", "🧠 Klassisch (beidseitig)"],
  ["right", "➡️ Baum nach rechts"],
  ["down", "⬇️ Baum nach unten"],
  ["radial", "☀️ Stern (radial)"],
];

/** Anordnungen für die AUSWAHL — der Rest der Karte bleibt, wo er ist. */
const BRANCH_FORMS: Array<[BranchForm, string, string]> = [
  ["right", "➡️ Auswahl: Baum nach rechts", "arrow-right"],
  ["left", "⬅️ Auswahl: Baum nach links", "arrow-left"],
  ["down", "⬇️ Auswahl: Baum nach unten", "arrow-down"],
  ["radial", "☀️ Auswahl: Stern (radial)", "sun"],
];

/** Symbole der Anordnungen für die ganze Karte (Menü). */
const LAYOUT_ICONS: Record<LayoutMode, string> = {
  free: "hand",
  map: "git-fork",
  right: "arrow-right",
  down: "arrow-down",
  radial: "sun",
};

/**
 * Bildzeichen am Anfang eines Menütitels („✂️ Ausschneiden").
 * Der Titel bleibt, wie er ist, wenn er mit Text, einer Zahl, „…" oder einem
 * Anführungszeichen beginnt.
 */
const BILD_VORN = /^(?![…„"“(])[^\p{L}\p{N}\s]+\s+/u;

/** Wie eine Blase im Text der Notiz steht (nur bei Abgleich von Bedeutung). */
const NOTE_FORMS: Array<[MindNode["kind"], string, string]> = [
  [undefined, "Überschrift (#)", "heading"],
  ["text", "Text (ohne #)", "pilcrow"],
  ["bullet", "Listenpunkt (-)", "list"],
];

interface ViewStateData {
  file?: string;
}

/* ---------- Motion (since 1.34.0) — see `motion()` ---------- */
/** One bubble or branch as the last draw showed it. `at` = its place (`transform`) or its curve (`d`). */
interface Shown {
  el: SVGElement;
  node: boolean;
  layer: SVGGElement;
  at: string;
  /** The bubble above it (id), as the map knew it at that draw. */
  parent: string | null;
}
/** Middle of a bubble on the map. */
interface Spot {
  x: number;
  y: number;
}
const MOTION_MS = 280; // grow out of a bubble, travel back into it, pop in
const GROW_EASE = "cubic-bezier(.2, .9, .3, 1)"; // quick start, soft landing
const SHRINK_EASE = "cubic-bezier(.4, 0, .8, .7)"; // soft start, then steadily into the bubble
const GLIDE_MS = 320; // glide to a new place, gliding fit/zoom
const GLIDE_EASE = "cubic-bezier(.3, .7, .2, 1)";
const MOTION_MAX = 400; // more moved parts than this: jump
/** Can this browser bend a branch (animate the curve)? If not, a moved branch fades back in. */
const CAN_BEND = typeof CSS !== "undefined" && CSS.supports("d", 'path("M0 0")');
/** A place as CSS wants it: translate(12.0, 34.5) → translate(12px,34.5px); a following scale(…) stays. */
const cssPlace = (t: string): string =>
  t.replace(/translate\(([^)]*)\)/, (_m, a: string) => "translate(" + a.split(",").map((n) => parseFloat(n) + "px").join(",") + ")");

export class MindMapStudioView extends ItemView {
  plugin: MindMapStudioPlugin;

  file: TFile | null = null;
  private doc: MindMapDoc = emptyDoc("Mind Map");
  private frontmatter: string | null = null;

  private measurer: TextMeasurer;
  private scene: Scene = { boxes: new Map() };

  // Zeichenflaeche
  private splitEl!: HTMLDivElement;
  private wrap!: HTMLDivElement;
  private svg!: SVGSVGElement;
  /** Quelltext-Spalte — sichtbar nur, wenn der Nutzer sie aufklappt. */
  private sourceEl: HTMLElement | null = null;
  private sourcePre: HTMLTextAreaElement | null = null;
  /** In der Spalte getippt, aber noch nicht in der Datei — so lange nicht überschreiben. */
  private sourceDirty = false;
  private sourceTimer: number | null = null;
  private viewport!: SVGGElement;
  private layers!: { branches: SVGGElement; links: SVGGElement; nodes: SVGGElement };
  private overlay!: SVGGElement;
  private statusEl!: HTMLDivElement;
  private foldBtn: HTMLButtonElement | null = null;
  private barToggle: HTMLButtonElement | null = null;
  private toolbarCollapsed = false;
  private editor: HTMLTextAreaElement | null = null;
  private editingId: string | null = null;
  private editingIsNew = false;

  // Kamera
  private tx = 0;
  private ty = 0;
  private k = 1;
  /** Motion (since 1.34.0): true = no animations (the website sets it while its page starts). */
  motionOff = false;
  private shown: Map<string, Shown> | null = null; // what the last draw showed; null = first draw of a note
  private shownPath: string | null = null;
  private born = new Map<string, { t0: number; from: Spot | null }>(); // growing in: start time, out of which bubble (null = pops in place)
  private gone = new Map<string, Shown & { t0: number; to: Spot | null }>(); // leaving: start time, into which bubble (null = fades in place)
  private moves = new Map<string, { from: string; to: string; t0: number }>(); // gliding
  private held = false; // mouse or finger is down on the map
  private camGlide: Animation | null = null; // running glide of the whole picture
  private camPath: string | null = null;

  // Interaktion
  private selected = new Set<string>();
  private dropTargetId: string | null = null;
  /**
   * Rahmenauswahl (wie das gestrichelte Rechteck in Bildbearbeitungen).
   *
   * `marqueeMode` ist der Knopf in der Leiste; am Rechner geht es zusätzlich
   * jederzeit mit gedrückter Umschalttaste, ohne umzuschalten.
   */
  private marqueeMode = false;
  private marqueeBtn: HTMLButtonElement | null = null;
  /** 😊 in the toolbar and its emoji library (since 1.32.6). */
  private emojiBtn: HTMLElement | null = null;
  private emojiPanel: HTMLElement | null = null;
  /** Startpunkt des Rahmens in WELTkoordinaten (nicht Bildschirm). */
  private marqueeStart: { x: number; y: number } | null = null;
  /**
   * Ursprung einer Querverbindung — beim Ziehen am ⇢-Griff UND beim
   * Menüweg „↔️ Querverbindung ziehen …". Der Knoten wird hervorgehoben.
   */
  private linkSourceId: string | null = null;
  private gestures!: GestureController;
  /** Zeigerposition der laufenden Geste (fuer Treffertests beim Loslassen). */
  private lastPointer = { x: 0, y: 0 };
  private touchMode = false;
  /** Eingefrorener Kamerastand waehrend einer Zwei-Finger-Geste. */
  private pinchBase: { tx: number; ty: number; k: number; cx: number; cy: number } | null = null;
  /** Laufender Waechter, der die Flaeche waehrend der Eingabe geradezieht. */
  private canvasGuard: number | null = null;

  // Verlauf
  private undoStack: MindMapDoc[] = [];
  private redoStack: MindMapDoc[] = [];

  // Speichern / Schleifenschutz
  private lastWritten = "";
  private suspendReload = false;
  /**
   * Git-Konflikt oder kaputte Kartendaten in der Datei: Die Karte schreibt
   * NICHTS, bis die Datei wieder lesbar ist — dann liest `onExternalChange`
   * sie frisch ein (seit 1.23, siehe `ConflictError`).
   */
  private blocked = false;
  private saveDebounced: () => void;
  /**
   * Abgleich mit dem Notiztext (`doc.sync`): Abbild des zuletzt GELESENEN
   * Texts, solange er noch nicht zurückgeschrieben ist. Nach dem Schreiben
   * leer — dann gilt wieder der Datenblock der Datei.
   */
  private mirror: NoteMirror | undefined;
  /** Wie `saveDebounced`, aber geduldig: erst, wenn in der Notiz Ruhe ist. */
  private saveLater: () => void;
  private syncBtn: HTMLButtonElement | null = null;
  /**
   * Eingebettete Notizen (`![[…]]`): ihr zuletzt gesehener Inhalt, je Pfad.
   * Daran zeigt sich, was DORT seither geändert wurde.
   */
  private embedSeen = new Map<string, { md: string; snap?: EmbedSnap }>();
  private embedsLater: () => void;
  /** Speichern läuft nacheinander — zwei gleichzeitige Läufe legten dort doppelt an. */
  private saving: Promise<void> = Promise.resolve();

  constructor(leaf: WorkspaceLeaf, plugin: MindMapStudioPlugin) {
    super(leaf);
    this.plugin = plugin;
    // Ohne Argument: die tatsaechlich berechnete Schrift des Themes.
    this.measurer = new TextMeasurer();
    this.saveDebounced = debounce(() => void this.save(), 400, false);
    this.saveLater = debounce(() => void this.save(), 2500, true);
    this.embedsLater = debounce(() => void this.refreshEmbeds(), 400, true);
  }

  getViewType(): string {
    return VIEW_TYPE_MINDMAP_STUDIO;
  }

  getDisplayText(): string {
    return this.file ? this.file.basename : "MarkDown MindMap";
  }

  getIcon(): string {
    return "git-fork";
  }

  /* ---------------------------------------------------------------- */
  /* Lebenszyklus                                                     */
  /* ---------------------------------------------------------------- */

  async onOpen(): Promise<void> {
    const container = this.containerEl.children[1] as HTMLElement;
    container.empty();
    container.addClass("mms-container");

    // Fingerbedienung schon beim ersten Zeichnen kennen (groessere Griffe).
    this.touchMode =
      Platform.isMobile ||
      (typeof window.matchMedia === "function" &&
        window.matchMedia("(pointer: coarse)").matches);
    if (this.touchMode) container.addClass("is-touch");

    this.buildToolbar(container);

    // Karte und Quelltext liegen nebeneinander (auf dem Handy untereinander).
    // Ohne offene Quelltext-Spalte verhaelt sich das genau wie vorher.
    this.splitEl = container.createDiv({ cls: "mms-split" });
    this.wrap = this.splitEl.createDiv({ cls: "mms-wrap" });
    this.svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    this.svg.addClass("mms-svg");
    this.svg.setAttribute("tabindex", "0");
    this.wrap.appendChild(this.svg);

    const defs = svgEl("defs");
    const marker = svgEl("marker", {
      id: "mms-arrow",
      viewBox: "0 0 10 10",
      refX: 9,
      refY: 5,
      markerWidth: 6,
      markerHeight: 6,
      orient: "auto-start-reverse",
    });
    marker.appendChild(svgEl("path", { d: "M 0 0 L 10 5 L 0 10 z", class: "mms-arrow-head" }));
    defs.appendChild(marker);
    this.svg.appendChild(defs);

    this.viewport = svgEl("g", { class: "mms-viewport" });
    this.layers = {
      branches: svgEl("g", { class: "mms-layer-branches" }),
      links: svgEl("g", { class: "mms-layer-links" }),
      nodes: svgEl("g", { class: "mms-layer-nodes" }),
    };
    this.overlay = svgEl("g", { class: "mms-layer-overlay" });
    this.viewport.appendChild(this.layers.branches);
    this.viewport.appendChild(this.layers.links);
    this.viewport.appendChild(this.overlay);
    this.viewport.appendChild(this.layers.nodes);
    this.svg.appendChild(this.viewport);

    this.statusEl = this.wrap.createDiv({ cls: "mms-status" });
    this.setStatus(t("Bereit"));

    // Alt-Taste mitverfolgen: solange sie liegt, zieht man einen Rahmen.
    this.beobachteAltTaste();

    this.toolbarCollapsed = this.plugin.settings.toolbarCollapsed === true;
    this.buildToolbarToggle();

    this.registerInteractions();
    this.render();
  }

  async onClose(): Promise<void> {
    this.stopCanvasGuard();
    this.closeMorePanel();
    this.barBeobachter?.disconnect();
    this.closeEditor(false);
    // Ausstehende Aenderungen nicht verlieren.
    if (this.sourceDirty) await this.applySource();
    await this.save();
  }

  getState(): Record<string, unknown> {
    return { file: this.file?.path };
  }

  async setState(state: ViewStateData, result: unknown): Promise<void> {
    // Nur laden, wenn wirklich eine andere Datei gemeint ist — sonst wuerde
    // jedes Auffrischen des View-States die Datei erneut einlesen.
    if (state?.file && state.file !== this.file?.path) {
      const f = this.app.vault.getAbstractFileByPath(state.file);
      if (f instanceof TFile) await this.loadFile(f);
    }
    // @ts-expect-error - Signatur der Basisklasse
    return super.setState(state, result);
  }

  /* ---------------------------------------------------------------- */
  /* Datei laden / speichern                                          */
  /* ---------------------------------------------------------------- */

  async loadFile(file: TFile): Promise<void> {
    this.file = file;
    const md = await this.app.vault.read(file);
    this.lastWritten = md;
    let parsed: ParseResult;
    try {
      parsed = markdownToDoc(md, file.basename);
      this.blocked = false;
    } catch (e) {
      if (!(e instanceof ConflictError)) throw e;
      // Nichts zeigen, was nicht in der Datei steht — und nichts schreiben.
      parsed = { doc: emptyDoc(file.basename), origin: "new", frontmatter: null };
      this.block(file);
    }
    this.doc = parsed.doc;
    this.mirror = parsed.mirror;
    this.frontmatter = parsed.frontmatter;
    this.undoStack = [];
    this.redoStack = [];
    this.selected.clear();
    this.embedSeen.clear();

    if (parsed.origin !== "data") {
      // 1.45.0: A note without branches yet (e.g. a fresh Obsidian note opened as a map) follows the
      // "main branches ##" setting like a map made with "New mind map" — before, it always got `#`.
      if (this.doc.nodes.length <= 1 && this.plugin.settings.mainHeading !== 1) this.doc.headStart = 2;
      // Aus Text rekonstruiert -> es gibt noch keine Positionen.
      assignBranchColors(this.doc);
      this.doc.layout = this.doc.layout === "free" ? "map" : this.doc.layout;
      applyLayout(this.doc, this.doc.layout, this.measure);
      if (parsed.origin !== "new") {
        this.setStatus(t("Aus dem Text der Notiz aufgebaut — Positionen werden jetzt gespeichert"));
        this.saveDebounced();
      }
    } else if (parsed.changed) {
      // In der Notiz wurde weitergeschrieben, während die Karte zu war.
      this.placeAdded(parsed.added ?? []);
      this.setStatus(t("Aus der Notiz übernommen"));
      this.saveDebounced();
    }

    this.updateTitle();
    this.render();
    this.fitToView();
    void this.refreshEmbeds();
  }

  /**
   * Tab-Beschriftung auffrischen. Bewusst OHNE `setViewState` — das wuerde
   * `setState` erneut ausloesen und damit `loadFile` im Kreis laufen lassen.
   */
  private updateTitle(): void {
    (this.leaf as unknown as { updateHeader?: () => void }).updateHeader?.();
    this.app.workspace.requestSaveLayout();
  }

  /** Reagiert auf Aenderungen der Datei durch andere (Editor, Sync, Handy). */
  async onExternalChange(file: TFile): Promise<void> {
    // Eine hier eingebettete Notiz wurde geändert — ihre Äste nachziehen.
    if (this.file && file.path !== this.file.path && this.embedSeen.has(file.path)) this.embedsLater();
    if (!this.file || file.path !== this.file.path || this.suspendReload) return;
    const md = await this.app.vault.read(file);
    if (md === this.lastWritten) return; // das waren wir selbst
    if (this.editingId) return; // nicht mitten im Tippen wegreissen
    // Gesperrt (Git-Konflikt): ganz frisch einlesen — loadFile sperrt wieder, wenn er noch da ist.
    if (this.blocked) return this.loadFile(file);
    try {
      readable(md);
    } catch (e) {
      if (e instanceof ConflictError) return this.block(file);
      throw e;
    }
    // Abgeglichene Notiz, und nur der TEXT ist neu: Der Nutzer hat in der Notiz
    // geschrieben. Die Karte bleibt, wie sie ist, und nimmt nur das auf.
    if (this.doc.sync && dataBlockOf(md) === dataBlockOf(this.lastWritten)) {
      this.absorb(md, this.mirror);
      return;
    }
    this.lastWritten = md;
    const parsed = markdownToDoc(md, file.basename);
    this.doc = parsed.doc;
    this.mirror = parsed.mirror;
    this.frontmatter = parsed.frontmatter;
    if (parsed.origin !== "data") {
      assignBranchColors(this.doc);
      applyLayout(this.doc, this.doc.layout === "free" ? "map" : this.doc.layout, this.measure);
    } else if (parsed.changed) {
      this.placeAdded(parsed.added ?? []);
      this.saveLater();
    }
    this.setStatus(t("Von außen geändert — Ansicht aktualisiert"));
    this.render();
  }

  private save(): Promise<void> {
    this.saving = this.saving.then(() => this.saveNow()).catch((e) => {
      console.error("[MarkDown MindMap] Speichern fehlgeschlagen", e);
    });
    return this.saving;
  }

  /**
   * Git-Konflikt oder kaputte Kartendaten (Handy <-> PC): Die Karte schreibt
   * nicht mehr, bis die Datei wieder lesbar ist — sonst baute sie sich still aus
   * der Gliederung neu auf und verdoppelte beim nächsten ↔️ Sync die Einträge
   * (21.10.2026). Einmal deutlich melden, dann warten.
   */
  private block(file: TFile): void {
    this.blocked = true;
    this.plugin.warnConflict(file);
    this.setStatus(t(KONFLIKT_HINWEIS, file.basename));
  }

  private async saveNow(): Promise<void> {
    if (!this.file || this.blocked) return;

    // Erst die eingebetteten Notizen (das dauert), dann die eigene Datei
    // lesen und gleich schreiben — dazwischen darf nichts liegen.
    if (await this.syncEmbeds(true)) this.render();

    // ⚠️ Immer den AKTUELLEN Dateiinhalt zugrunde legen und nur den verwalteten
    // Bereich ersetzen. Früher wurde die Datei aus dem Modell neu gebaut — eigener
    // Text des Nutzers (etwa ein Traumprotokoll über der Karte) war danach weg.
    let current = "";
    try {
      current = await this.app.vault.read(this.file);
    } catch {
      current = this.lastWritten;
    }
    // Inzwischen ein Git-Konflikt in der Datei? Dann nicht hineinschreiben.
    try {
      readable(current);
    } catch (e) {
      if (e instanceof ConflictError) return this.block(this.file);
      throw e;
    }
    // ⚠️ Erst lesen, dann schreiben. Steht in der Datei Text, den die Karte
    // noch nicht kennt, wird er JETZT zu Blasen — sonst fiele er beim Schreiben
    // weg. Hat ein anderer auch die Kartendaten geschrieben (Handy, zweite
    // Karte), taugt das eigene Abbild nicht mehr; dann gilt der Datenblock.
    if (this.doc.sync && current !== this.lastWritten)
      this.absorb(
        current,
        dataBlockOf(current) === dataBlockOf(this.lastWritten) ? this.mirror : undefined
      );
    const md = applyToMarkdown(current, this.doc, {
      existingFrontmatter: this.frontmatter,
      today: isoToday(),
      mirror: this.mirror,
    });
    if (md === current) {
      this.lastWritten = md;
      return;
    }
    if (md === this.lastWritten) return;
    this.suspendReload = true;
    try {
      this.lastWritten = md;
      this.mirror = undefined; // Text und Datenblock der Datei passen wieder zusammen
      await this.app.vault.modify(this.file, md);
      this.setStatus(t("Gespeichert · {0} Knoten", this.doc.nodes.length));
    } catch (e) {
      console.error("[MarkDown MindMap] Speichern fehlgeschlagen", e);
      new Notice(t("MarkDown MindMap: Speichern fehlgeschlagen — siehe Konsole."));
    } finally {
      window.setTimeout(() => (this.suspendReload = false), 120);
    }
  }

  /**
   * Notiz → Karte: nimmt auf, was im Text der Notiz geändert wurde.
   *
   * `mirror` = Abbild des vorigen Lesens. Weglassen, wenn ein ANDERER die
   * Datei geschrieben hat — dann gilt ihr Datenblock als Stand.
   *
   * Der Stand davor landet im Verlauf: Wer in der Notiz versehentlich einen
   * Abschnitt löscht, holt die Äste mit Strg+Z samt Farbe und Platz zurück.
   */
  private absorb(md: string, mirror: NoteMirror | undefined): void {
    const vorher = cloneDoc(this.doc);
    const r = pullMarkdown(md, this.doc, mirror);
    this.lastWritten = md;
    this.mirror = r.mirror;
    if (!r.changed) return;
    this.undoStack.push(vorher);
    if (this.undoStack.length > 120) this.undoStack.shift();
    this.redoStack = [];
    this.placeAdded(r.added);
    for (const id of Array.from(this.selected)) if (!findNode(this.doc, id)) this.selected.delete(id);
    this.render();
    this.setStatus(t("Aus der Notiz übernommen"));
    // Mermaid-Block und Daten nachziehen — aber erst, wenn in der Notiz Ruhe
    // ist. Wer dort gerade tippt, soll keine Datei unter den Fingern bekommen.
    this.saveLater();
  }

  /**
   * Setzt Blasen, die nicht gezeichnet wurden (aus Text oder aus einer
   * eingebetteten Notiz), an einen freien Platz. `doc` ist diese Karte — oder
   * die eingebettete, in die gerade geschrieben wird.
   */
  private placeAdded(ids: string[], doc: MindMapDoc = this.doc): void {
    placeNew(doc, ids, (n) => this.measurer.layout(n, depthOf(doc, n.id)).size);
  }

  /**
   * Gleicht jede eingebettete Notiz (`![[…]]`) mit ihrem Ast ab.
   *
   * Erst holen, was DORT neu ist — sonst löschte das Schreiben es weg. Dann,
   * bei `push`, hinschreiben, was HIER neu ist; dabei bekommt die andere
   * Notiz ihren Mermaid-Block und (wenn abgeglichen) ihre Überschriften neu.
   *
   * Gibt true zurück, wenn sich DIESE Karte dadurch geändert hat.
   */
  private async syncEmbeds(push: boolean): Promise<boolean> {
    let changed = false;
    for (const w of this.doc.nodes.filter((n) => (n.embed || n.share) && n.link)) {
      const file = this.resolveLink((w.link as string).split("#")[0]);
      // Sich selbst einzubetten ergäbe eine Karte, die bei jedem Abgleich wächst.
      if (!file || file.path === this.file?.path || !findNode(this.doc, w.id)) continue;
      try {
        const seen = this.embedSeen.get(file.path);
        let md = await this.app.vault.read(file);
        let dort = markdownToDoc(md, file.basename);
        // ⚠️ Passt der Datenblock dort nicht zum Text (dort wurde getippt, oder
        // die Notiz war noch nie eine Karte), haben die neuen Zeilen noch keine
        // festen IDs — bei jedem Lesen bekämen sie andere. Wer dann abgleicht,
        // findet seine Kopie nicht wieder, legt die Zeile ein zweites Mal an
        // (als Überschrift) und löscht das Original: Aus getipptem Text unter
        // `## Igor` wurde so `### test` (gemeldet 12.10.2026). Deshalb: erst
        // festschreiben, dann abgleichen.
        if (dort.origin !== "data" || dort.changed) {
          if (!push) {
            // Dort wird vielleicht gerade getippt — nicht dazwischenschreiben.
            // Das eigene Speichern holt es nach, sobald Ruhe ist.
            if (!seen) this.embedSeen.set(file.path, { md: "" });
            this.saveLater();
            continue;
          }
          if (dort.origin !== "data") {
            // Noch nie gezeichnet: Farben und Plätze wie beim ersten Öffnen.
            const dok = dort.doc;
            assignBranchColors(dok);
            const layout = dok.layout === "free" ? "map" : dok.layout;
            applyLayout(dok, layout, (n) => this.measurer.layout(n, depthOf(dok, n.id)).size);
          } else this.placeAdded(dort.added ?? [], dort.doc);
          const fest = applyToMarkdown(md, dort.doc, {
            existingFrontmatter: dort.frontmatter,
            today: isoToday(),
            mirror: dort.mirror,
          });
          if (fest !== md) await this.app.vault.modify(file, fest);
          md = fest;
          dort = markdownToDoc(md, file.basename);
        }
        // Geholt wird nur, wenn diese Karte die Äste von dort zeigt.
        if (w.embed && seen?.md !== md) {
          const r = pullEmbed(this.doc, w, dort.doc, seen?.snap);
          this.placeAdded(r.added);
          changed = changed || r.changed;
        }
        let out = md;
        // Dort eintragen, wer einbettet — daran zeigt jene Karte ihr 🔗 und ihr Häkchen.
        const ich = this.file ? this.linkTargetFor(this.file) : "";
        const fremd = !!ich && !dort.doc.hosts?.includes(ich);
        if (!push && (fremd || (!dort.doc.noGuests && hasUnpushed(this.doc, w)))) this.saveLater();
        if (push) {
          if (fremd) dort.doc.hosts = [...(dort.doc.hosts ?? []), ich];
          const r = pushEmbed(this.doc, w, dort.doc);
          if (r.changed || fremd) {
            this.placeAdded(r.added, dort.doc);
            out = applyToMarkdown(md, dort.doc, {
              existingFrontmatter: dort.frontmatter,
              today: isoToday(),
              mirror: dort.mirror,
            });
            if (out !== md) await this.app.vault.modify(file, out);
          }
        }
        this.embedSeen.set(file.path, { md: out, snap: embedSnap(dort.doc) });
      } catch (e) {
        // Git-Konflikt dort: einmal melden, dort nichts schreiben — diese Karte arbeitet weiter.
        if (e instanceof ConflictError) this.plugin.warnConflict(file);
        else {
          console.error("[MarkDown MindMap] Eingebettete Notiz konnte nicht abgeglichen werden", e);
          new Notice(t("„{0}“ konnte nicht abgeglichen werden — siehe Konsole.", file.basename));
        }
      }
    }
    if (changed) sanitize(this.doc);
    return changed;
  }

  /** Holt, was sich in den eingebetteten Notizen getan hat (ohne dorthin zu schreiben). */
  private async refreshEmbeds(): Promise<void> {
    if (!(await this.syncEmbeds(false))) return;
    this.render();
    this.setStatus(t("Aus der eingebetteten Notiz übernommen"));
    this.saveDebounced();
  }

  /**
   * Häkchen an der WURZEL einer eingebetteten Karte: Zeigt sie die Äste der
   * Notizen, die sie einbetten — oder nicht (Wunsch 13.10.2026)?
   *
   * Aus = die Gäste fallen hier weg, und es kommen keine neuen. Dort ändert
   * sich nichts: Wer einbettet, sieht weiter die Äste von hier, und seine
   * eigenen Äste bleiben bei ihm.
   */
  private toggleGuests(): void {
    const aus = !this.doc.noGuests;
    this.commit(
      aus
        ? t("Äste der einbettenden Notizen ausgeblendet — dort bleibt alles, wie es ist")
        : t("Äste der einbettenden Notizen werden wieder gezeigt"),
      () => {
        this.doc.noGuests = aus ? true : undefined;
        if (aus) dropGuests(this.doc);
      }
    );
  }

  /**
   * Löst eine Einbettung und macht sie rückgängig (Wunsch 13.10.2026: „this
   * unticking should undo it"): Hier verschwinden die Äste, die von dort
   * kamen, dort die, die von hier kamen. Jeder Ast bleibt in der Notiz, in
   * der er entstanden ist — es geht nichts verloren. Vorher wird die andere
   * Notiz gesichert.
   */
  private async release(id: string): Promise<void> {
    const node = findNode(this.doc, id);
    if (!node?.embed && !node?.share) return;
    await this.save(); // der letzte Stand ist drüben angekommen
    const ziel = node.link ? this.resolveLink(node.link.split("#")[0]) : null;
    const md = ziel && ziel.path !== this.file?.path ? await this.app.vault.read(ziel) : null;
    const dort = ziel && md !== null ? markdownToDoc(md, ziel.basename) : null;
    let auchDort = false;
    this.commit(t("Einbettung gelöst — jede Notiz hat wieder nur ihre eigenen Äste"), () => {
      const n = findNode(this.doc, id);
      if (n) auchDort = releaseEmbed(this.doc, n, dort?.doc);
    });
    const ich = this.file ? this.linkTargetFor(this.file) : "";
    if (dort?.doc.hosts?.includes(ich)) {
      dort.doc.hosts = dort.doc.hosts.filter((h) => h !== ich);
      auchDort = true;
    }
    if (!ziel || md === null || !dort) return;
    this.embedSeen.delete(ziel.path);
    if (!auchDort) return;
    try {
      await this.writeBackup(
        this.backupFolderToday(),
        this.safeName(ziel.basename) + " (vor Lösen der Einbettung).md",
        md
      );
      await this.app.vault.modify(
        ziel,
        applyToMarkdown(md, dort.doc, {
          existingFrontmatter: dort.frontmatter,
          today: isoToday(),
          mirror: dort.mirror,
        })
      );
    } catch (e) {
      console.error("[MarkDown MindMap] Einbettung konnte dort nicht gelöst werden", e);
      new Notice(t("„{0}“ konnte nicht abgeglichen werden — siehe Konsole.", ziel.basename));
    }
  }

  /**
   * Bettet die verknüpfte Notiz ein — oder löst sie wieder.
   *
   * Einbetten heißt zusammenlegen: Was hier unter der Blase hängt, kommt dort
   * dazu, und was dort steht, erscheint hier. Nichts wird gelöscht. Vorher
   * wird die andere Notiz gesichert, denn ab jetzt schreibt diese Karte in sie.
   */
  private async setEmbed(id: string, on: boolean): Promise<void> {
    const node = findNode(this.doc, id);
    if (!node?.link) return;
    if (!on) {
      // Nur HIER ausblenden — dort bleiben die Äste von hier, bis man es dort abschaltet.
      this.commit(t("Äste von dort ausgeblendet — dort bleibt alles, wie es ist"), () => {
        const n = findNode(this.doc, id);
        if (n) hideEmbed(this.doc, n);
      });
      return;
    }
    const ziel = this.resolveLink(node.link);
    if (!ziel) {
      new Notice(t("„{0}“ gibt es nicht — keine Datei zum Öffnen.", node.link));
      return;
    }
    if (ziel.path === this.file?.path) {
      new Notice(t("Eine Karte kann sich nicht selbst einbetten."));
      return;
    }
    try {
      const pfad = await this.writeBackup(
        this.backupFolderToday(),
        this.safeName(ziel.basename) + " (vor Einbettung).md",
        await this.app.vault.read(ziel)
      );
      new Notice(t("Vorher gesichert: {0}", pfad));
    } catch (e) {
      console.error("[MarkDown MindMap] Sichern vor dem Einbetten fehlgeschlagen", e);
      new Notice(t("NICHT eingebettet — die Sicherung davor ist fehlgeschlagen."));
      return;
    }
    // Frisch holen: Der gemerkte Stand von dort würde die Äste sonst für „hier gelöscht" halten.
    this.embedSeen.delete(ziel.path);
    this.commit(t("Eingebettet — „{0}“ und dieser Ast gehören jetzt zusammen", ziel.basename), () => {
      node.embed = node.share = true;
    });
  }

  /**
   * Schaltet den Zwei-Wege-Abgleich für DIESE Karte ein oder aus.
   *
   * ⚠️ Vor dem Einschalten wird gesichert — und ohne Sicherung nicht
   * eingeschaltet: Ab dann schreibt die Karte auch in den Text der Notiz, und
   * der Text der Notiz wird zu Blasen.
   */
  private async toggleSync(): Promise<void> {
    if (!this.file) return;
    if (this.doc.sync) {
      this.commit(t("Abgleich aus — der Text der Notiz bleibt stehen"), () => {
        this.doc.sync = undefined;
      });
      return;
    }
    try {
      await this.save();
      const pfad = await this.writeBackup(
        this.backupFolderToday(),
        this.safeName(this.file.basename) + " (vor Abgleich).md",
        await this.app.vault.read(this.file)
      );
      new Notice(t("Vorher gesichert: {0}", pfad));
    } catch (e) {
      console.error("[MarkDown MindMap] Sichern vor dem Abgleich fehlgeschlagen", e);
      new Notice(t("Abgleich NICHT eingeschaltet — die Sicherung davor ist fehlgeschlagen."));
      return;
    }
    this.commit(t("Abgleich an — Notiz und Karte sind jetzt dasselbe"), () => {
      this.doc.sync = true;
      const r = pullMarkdown(this.lastWritten, this.doc);
      this.mirror = r.mirror;
      this.placeAdded(r.added);
    });
  }

  /** Aenderung am Modell: Verlauf sichern, neu zeichnen, Datei schreiben. */
  private commit(label: string, mutate: () => void): void {
    this.undoStack.push(cloneDoc(this.doc));
    if (this.undoStack.length > 120) this.undoStack.shift();
    this.redoStack = [];
    mutate();
    sanitize(this.doc);
    this.render();
    this.setStatus(label);
    this.saveDebounced();
  }

  private undo(): void {
    const prev = this.undoStack.pop();
    if (!prev) {
      this.setStatus(t("Nichts zum Rückgängigmachen"));
      return;
    }
    this.redoStack.push(cloneDoc(this.doc));
    this.doc = prev;
    // ⚠️ Rückgängig reicht nicht in eingebettete Notizen hinein — die sind
    // längst gespeichert. Ohne dieses Vergessen löschte der alte Stand dort,
    // was inzwischen von dort gekommen ist.
    this.embedSeen.clear();
    this.render();
    this.setStatus(t("Rückgängig"));
    this.saveDebounced();
  }

  private redo(): void {
    const next = this.redoStack.pop();
    if (!next) return;
    this.undoStack.push(cloneDoc(this.doc));
    this.doc = next;
    this.embedSeen.clear();
    this.render();
    this.setStatus(t("Wiederhergestellt"));
    this.saveDebounced();
  }

  /* ---------------------------------------------------------------- */
  /* Toolbar                                                          */
  /* ---------------------------------------------------------------- */

  /**
   * Winziger EN|DE-Schalter unten rechts in der Ecke.
   *
   * ⚠️ Absichtlich IN der Karte und nicht in der Werkzeugleiste: Die Leiste
   * scrollt am Handy seitlich weg, und wer die Oberfläche gerade nicht
   * versteht, findet in den Einstellungen erst recht nichts. In der Ecke ist
   * er immer sichtbar und stört nie.
   */
  private buildLangToggle(eltern: HTMLElement): void {
    const box = eltern.createDiv({ cls: "mms-lang" });
    const mach = (code: Lang, text: string) => {
      const b = box.createEl("button", { cls: "mms-lang-btn", text });
      if (getLang() === code) b.addClass("is-active");
      b.setAttr("aria-label", text === "EN" ? "English" : "Deutsch");
      b.onclick = () => void this.switchLang(code);
      return b;
    };
    mach("en", "EN");
    mach("de", "DE");
  }

  /** Sprache umstellen, merken und die Oberfläche neu beschriften. */
  private async switchLang(lang: Lang): Promise<void> {
    if (getLang() === lang) return;
    setLang(lang);
    // ⚠️ Erst die Oberfläche, dann speichern. Scheitert das Schreiben der
    // Einstellungen, soll der Umschalter trotzdem sichtbar gewirkt haben —
    // sonst tippt man darauf und es passiert scheinbar nichts.
    // ⚠️ DIESE Karte immer selbst neu beschriften, nicht darauf vertrauen, dass
    // der Umweg über das Plugin zurückkommt. `rebuildUi()` räumt vorher auf,
    // ein zweiter Durchlauf schadet also nicht — ein ausbleibender schon: Dann
    // tippt man auf den Schalter und es passiert scheinbar nichts.
    this.rebuildUi();
    // Die übrigen offenen Karten nachziehen, sonst stehen zwei Tabs in zwei
    // Sprachen nebeneinander.
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_MINDMAP_STUDIO)) {
      const andere = leaf.view;
      if (andere instanceof MindMapStudioView && andere !== this) andere.rebuildUi();
    }
    try {
      this.plugin.settings.language = lang;
      await this.plugin.saveSettings();
    } catch (e) {
      console.error("[MarkDown MindMap] Sprache konnte nicht gespeichert werden", e);
    }
  }

  /**
   * Oberfläche neu aufbauen — Werkzeugleiste, Schalter, Status.
   *
   * ⚠️ Das DOKUMENT wird dabei NICHT neu geladen. Ein `loadFile()` würde
   * ungesicherte Züge verwerfen, nur weil jemand die Sprache umstellt.
   */
  /** „✍️ Notiz-Blasen": gilt für alle Karten und bleibt über das Schließen hinaus. */
  private toggleNoteBubbles(): void {
    const aus = !this.plugin.settings.hideNoteBubbles;
    this.plugin.settings.hideNoteBubbles = aus;
    void this.plugin.saveSettings();
    this.selected.clear();
    this.plugin.refreshViews();
    this.setStatus(
      aus
        ? t("Blasen aus dem Notiztext ausgeblendet — die Notiz bleibt, wie sie ist")
        : t("Alle Blasen werden wieder gezeigt")
    );
  }

  rebuildUi(): void {
    this.measurer.clear(); // Größen können sich mit den Einstellungen geändert haben
    const container = this.containerEl.children[1] as HTMLElement;
    this.closeMorePanel();
    container.querySelector(".mms-toolbar")?.remove();
    this.buildToolbar(container);
    // Die Leiste muss wieder VOR die Zeichenfläche — createDiv haengt sie ans Ende.
    const bar = container.querySelector(".mms-toolbar");
    if (bar && this.splitEl) container.insertBefore(bar, this.splitEl);
    this.buildToolbarToggle();
    this.setStatus(t("Bereit"));
    this.render();
  }

  private buildToolbar(container: HTMLElement): void {
    const bar = container.createDiv({ cls: "mms-toolbar" });
    // since 1.43.0: logo + buttons scroll sideways as ONE block (on the phone in rows); the ⚙️ cog stays fixed at the right.
    const scroll = bar.createDiv({ cls: "mms-bar-scroll" });
    // since 1.44.0: no logo in the bar — ↩ sits at the very left; the logo is at the foot of the ⚙️ column (wish 19.11.2026)
    const liste = scroll.createDiv({ cls: "mms-bar-list" });

    const btn = (label: string, title: string, cb: (ev: MouseEvent) => void) => {
      const b = liste.createEl("button", { cls: "mms-btn", text: label });
      b.setAttribute("aria-label", title);
      b.title = title;
      b.onclick = cb;
      return b;
    };

    // Was jeder Knopf tut. Reihenfolge und Sichtbarkeit stehen in den
    // Einstellungen (`bar`, seit 1.27.0); die Vorgabe ist die Leiste bis 1.26:
    // ⚠️ ↩ ↪ GANZ VORN (am Handy scrollt die Leiste seitlich weg), am Handy
    // „⤢“ weit vorn und ＋/－ zum Zoomen (kein Mausrad).
    const farbe = (ev: MouseEvent) => {
      const id = this.firstSelected();
      if (!id) {
        new Notice(t("Zuerst einen Knoten auswählen."));
        return;
      }
      const menu = new Menu();
      this.addColorItems(menu, id);
      menu.showAtMouseEvent(ev);
    };
    const anordnung = (ev: MouseEvent) => {
      const menu = this.plain(new Menu());
      for (const [mode, name] of LAYOUT_NAMES) {
        menu.addItem((i) =>
          i
            .setTitle(t(name))
            .setIcon(LAYOUT_ICONS[mode])
            .setChecked(this.doc.layout === mode)
            .onClick(() => this.setLayout(mode))
        );
      }
      menu.addSeparator();
      this.addDeclutterItem(menu);
      menu.addSeparator();
      menu.addItem((i) =>
        i.setTitle(t("🌈 Astfarben neu verteilen")).setIcon("palette").onClick(() =>
          this.commit(t("Farben neu verteilt"), () => {
            for (const n of this.doc.nodes) n.color = undefined;
            assignBranchColors(this.doc);
          })
        )
      );
      menu.showAtMouseEvent(ev);
    };
    const tun: Record<string, (ev: MouseEvent) => void> = {
      undo: () => this.undo(),
      redo: () => this.redo(),
      branch: () => this.addChildToSelection(),
      sibling: () => this.addSiblingToSelection(),
      rename: () => {
        const id = this.firstSelected();
        if (id) this.beginEdit(id, false);
      },
      marquee: () => this.toggleMarquee(),
      emoji: () => this.toggleEmojiPanel(),
      fitTouch: () => this.fitToView(),
      delete: () => this.deleteSelection(),
      color: farbe,
      layout: anordnung,
      fold: () => this.toggleFoldToMain(),
      noteBubbles: () => this.toggleNoteBubbles(),
      fit: () => this.fitToView(),
      zoomIn: () => this.zoomStep(1.3),
      zoomOut: () => this.zoomStep(1 / 1.3),
      copy: () => void this.copySelection(),
      cut: () => void this.cutSelection(),
      paste: () => void this.pasteFromClipboard(this.firstSelected()),
      duplicate: () => {
        const id = this.firstSelected();
        if (id) this.duplicate(id);
      },
      tidy: () => this.tidyBranch(this.firstSelected()),
      sync: () => void this.toggleSync(),
      backup: (ev) => this.openBackupMenu(ev),
      share: (ev) => void this.openShareMenu(ev),
      source: () => this.toggleSource(),
      note: () => void this.openNote(),
      deleteNote: () => this.confirmDeleteNote(),
      // Light/dark for this map only (since 1.29.0): flip against Obsidian's mode; again = back to system.
      theme: () => {
        const c = (this.containerEl.children[1] as HTMLElement).classList;
        const own = c.contains("theme-dark") || c.contains("theme-light");
        c.remove("theme-dark", "theme-light");
        if (!own) c.add(document.body.classList.contains("theme-dark") ? "theme-light" : "theme-dark");
      },
      help: (ev) => this.showHelp(ev),
      // Direkt zu den Einstellungen des Plugins (Wunsch 22.10.2026). `setting` fehlt in den Typen.
      settings: () => {
        const s = (this.app as unknown as { setting?: { open(): void; openTabById(id: string): void } }).setting;
        s?.open();
        s?.openTabById(this.plugin.manifest.id);
      },
    };

    this.marqueeBtn = this.foldBtn = this.syncBtn = null; // ausgeblendet = nicht da
    this.zahnradTun = null;
    const { order, hidden } = this.plugin.settings.bar;
    // Text off ("Aa", since 1.43.0): the text styles become coloured icons without names.
    const mitText = this.plugin.settings.barText !== false;
    const gewaehlt = this.plugin.settings.barStyle;
    const style = !mitText && gewaehlt === "standard" ? "color" : gewaehlt;
    const namen = style === "color" && mitText;
    bar.addClass(`mms-bar-${style}`);
    bar.toggleClass("mms-bar-notext", !namen && style !== "standard");
    const aus = new Set(hidden);
    const knopf = new Map(LEISTE.map((k) => [k.id, k]));
    const reihe = ordne(order, [...knopf.keys()]);
    // ⚙️ cog shown: its buttons go into the drop-down column — light/dark first (hidden ones stay hidden).
    const zahnrad = aus.has("more") ? [] : IM_ZAHNRAD.filter((id) => !aus.has(id));
    tun.more = (ev) => this.toggleMorePanel(ev.currentTarget as HTMLElement, zahnrad, tun);
    for (const id of reihe) {
      const k = knopf.get(id);
      if (!k || aus.has(id) || (k.touch && !this.touchMode)) continue;
      if (zahnrad.includes(id) || (id === "more" && !zahnrad.length)) continue;
      if (id.startsWith("sep")) liste.createDiv({ cls: "mms-sep" });
      else if (id === "spacer") liste.createDiv({ cls: "mms-spacer" });
      else if (id === "lang") this.buildLangToggle(liste);
      else if (id === "more") {
        // ⚙️ since 1.44.0: not in the bar — a small cog on the map, top right beside 📄 (buildToolbarToggle), wish 19.11.2026
        this.zahnradTun = tun.more;
      } else {
        // Ein Knopf, zwei Richtungen — die Beschriftung folgt dem Zustand.
        const label =
          id === "noteBubbles" && this.plugin.settings.hideNoteBubbles ? "✍️ Notiz-Blasen zeigen" : k.label;
        // Icon styles: emoji as text, or an Obsidian line icon (tinted per group in "color").
        const b = btn(style === "standard" ? t(label) : style === "emoji" ? k.emoji ?? t(label) : "", t(k.title), tun[id]);
        // since 1.44.0: the eye opens when the note bubbles are hidden (the button then shows them)
        const icon = id === "noteBubbles" && this.plugin.settings.hideNoteBubbles ? "eye" : k.icon;
        if ((style === "line" || style === "color") && icon) setIcon(b, icon);
        if (style === "color") {
          // since 1.41.0: coloured icon plus its name written out (wish 19.11.2026); text off = icon only
          if (k.tint) b.addClass(`mms-tint-${k.tint}`);
          if (namen) b.createSpan({ cls: "mms-btn-name", text: ausgeschrieben(id, label) });
        }
        if (id === "emoji") {
          b.addEventListener("mousedown", (e) => e.preventDefault()); // keep the bubble's text field open
          this.emojiBtn = b;
        }
        if (id === "marquee") this.marqueeBtn = b;
        else if (id === "fold") this.foldBtn = b;
        else if (id === "sync") this.syncBtn = b;
      }
    }
    // Phone: buttons in rows (setting, two by default) — only with text; icons only fit in one row (wish 19.11.2026).
    const zeilen = this.touchMode && (namen || style === "standard") ? Math.max(1, Math.min(3, this.plugin.settings.barRows || 1)) : 1;
    if (zeilen > 1) this.teileInReihen(liste, zeilen);
    // Website (since v2.14): ONE row; what does not fit is reached with › (it slides on, at the end back to the start).
    if ((Platform as { isWeb?: boolean }).isWeb) {
      const weiter = bar.createEl("button", { cls: "mms-btn mms-bar-next", text: "›" });
      bar.insertBefore(weiter, scroll.nextSibling);
      weiter.setAttribute("aria-label", t("Weitere Knöpfe"));
      weiter.title = t("Weitere Knöpfe");
      const pruefe = () => {
        const mehr = scroll.scrollWidth > scroll.clientWidth + 2;
        weiter.toggleClass("mms-hidden", !mehr);
        weiter.setText(scroll.scrollLeft + scroll.clientWidth >= scroll.scrollWidth - 2 ? "‹" : "›");
      };
      weiter.onclick = () => {
        const amEnde = scroll.scrollLeft + scroll.clientWidth >= scroll.scrollWidth - 2;
        scroll.scrollTo({ left: amEnde ? 0 : scroll.scrollLeft + scroll.clientWidth * 0.8, behavior: "smooth" });
      };
      scroll.addEventListener("scroll", pruefe, { passive: true });
      this.barBeobachter?.disconnect();
      this.barBeobachter = new ResizeObserver(pruefe);
      this.barBeobachter.observe(scroll);
      pruefe();
    }
  }
  private barBeobachter: ResizeObserver | null = null;
  /** What the ⚙️ cog does (set by buildToolbar while the cog is shown; null = cog hidden in the settings). */
  private zahnradTun: ((ev: MouseEvent) => void) | null = null;

  /** Spread the bar's buttons over `zahl` rows of about equal width (measured; not yet on screen → by count). */
  private teileInReihen(liste: HTMLElement, zahl: number): void {
    const kids = Array.from(liste.children) as HTMLElement[];
    if (kids.length < 2) return;
    const breiten = kids.map((k) => k.offsetWidth || 1);
    const gesamt = breiten.reduce((a, b) => a + b, 0);
    liste.addClass("mms-bar-multi");
    const zeilen = Array.from({ length: zahl }, () => liste.createDiv({ cls: "mms-bar-row" }));
    let summe = 0;
    kids.forEach((k, i) => {
      const r = Math.min(zahl - 1, Math.floor(((summe + breiten[i] / 2) / gesamt) * zahl));
      zeilen[r].appendChild(k);
      summe += breiten[i];
    });
  }

  /**
   * Kleiner Griff, der die Werkzeugleiste wegklappt — besonders im Querformat
   * gewinnt die Zeichenflaeche dadurch spuerbar Hoehe. Er schwebt ueber der
   * Karte und bleibt im eingeklappten Zustand sichtbar.
   */
  private buildToolbarToggle(): void {
    // ⚠️ since 1.43.0: remove the old ones first — every rebuild (language, settings, "Aa") stacked another copy on top.
    this.wrap.querySelectorAll(".mms-bar-toggle, .mms-text-toggle, .mms-note-jump, .mms-more-jump").forEach((el) => el.remove());
    const toggle = this.wrap.createEl("button", { cls: "mms-bar-toggle" });
    this.barToggle = toggle;
    toggle.onclick = () => this.setToolbarCollapsed(!this.toolbarCollapsed);
    // "Aa" right beside it (since 1.43.0): names in the bar on/off — off = icons only, one row (wish 19.11.2026)
    const mitText = this.plugin.settings.barText !== false;
    const text = this.wrap.createEl("button", { cls: "mms-text-toggle", text: "Aa" });
    text.toggleClass("is-off", !mitText);
    // the icon-only styles have no text to switch
    if (this.plugin.settings.barStyle === "line" || this.plugin.settings.barStyle === "emoji") text.addClass("mms-hidden");
    text.title = mitText ? t("Text in der Leiste ausblenden — nur Symbole, eine Reihe") : t("Text in der Leiste wieder zeigen");
    text.setAttribute("aria-label", text.title);
    text.onclick = async () => {
      this.plugin.settings.barText = !mitText;
      await this.plugin.saveSettings();
      this.plugin.refreshViews();
    };
    // 📄 top right, same size (since 1.43.0): always one tap to the note — also with the bar folded away (wish 19.11.2026)
    // ⚙️ in the very corner (since 1.44.0), 📄 right beside it — same small size as ⌃ (wish 19.11.2026)
    const zahnrad = this.zahnradTun;
    if (zahnrad) {
      const cog = this.wrap.createEl("button", { cls: "mms-more-jump" });
      setIcon(cog, "settings");
      cog.title = t("Hell/Dunkel, Speichern, Hilfe, Einstellungen, Sprache");
      cog.setAttribute("aria-label", cog.title);
      cog.onclick = (ev) => zahnrad(ev);
    }
    if (!(Platform as { isWeb?: boolean }).isWeb) {
      const note = this.wrap.createEl("button", { cls: "mms-note-jump" });
      note.toggleClass("is-beside-cog", !!zahnrad);
      setIcon(note, "file-text");
      note.title = t("Die erzeugte Markdown-Notiz in einem Tab öffnen");
      note.setAttribute("aria-label", note.title);
      note.onclick = () => void this.openNote();
    }
    this.applyToolbarCollapsed();
  }

  private setToolbarCollapsed(collapsed: boolean): void {
    this.toolbarCollapsed = collapsed;
    this.plugin.settings.toolbarCollapsed = collapsed;
    void this.plugin.saveSettings();
    this.applyToolbarCollapsed();
  }

  private applyToolbarCollapsed(): void {
    const container = this.containerEl.children[1] as HTMLElement;
    container.toggleClass("is-bar-collapsed", this.toolbarCollapsed);
    if (this.barToggle) {
      this.barToggle.setText(this.toolbarCollapsed ? "⌄" : "⌃");
      this.barToggle.title = this.toolbarCollapsed
        ? "Werkzeugleiste einblenden"
        : "Werkzeugleiste ausblenden — mehr Platz für die Karte";
      this.barToggle.setAttribute("aria-label", this.barToggle.title);
    }
  }

  /**
   * ⚙️ drop-down (since 1.42.0): a column of buttons that slides down out of the
   * bar under the cog — light/dark, save as, back up, help, settings, language.
   * A tap runs the button and closes the column; tapping elsewhere or Esc closes it too.
   */
  private morePanel: HTMLElement | null = null;
  private morePanelZu: (() => void) | null = null;
  private toggleMorePanel(anker: HTMLElement, ids: string[], tun: Record<string, (ev: MouseEvent) => void>): void {
    if (this.morePanel) return this.closeMorePanel();
    const doc = anker.ownerDocument; // also right in a popout window
    const panel = (this.morePanel = doc.body.createDiv({ cls: "mms-more-panel" }));
    // the map's own light/dark (🌓) applies to the column as well
    const eigen = (this.containerEl.children[1] as HTMLElement).classList;
    if (eigen.contains("theme-dark")) panel.addClass("theme-dark");
    else if (eigen.contains("theme-light")) panel.addClass("theme-light");
    const style = this.plugin.settings.barStyle;
    for (const id of ids) {
      const k = LEISTE.find((x) => x.id === id);
      if (!k) continue;
      if (id === "lang") {
        const row = panel.createDiv({ cls: "mms-more-item mms-more-lang" });
        setIcon(row.createSpan({ cls: "mms-more-icon" }), "languages");
        this.buildLangToggle(row);
        continue;
      }
      const b = panel.createEl("button", { cls: "mms-more-item" });
      if (style === "color" && k.tint) b.addClass(`mms-tint-${k.tint}`);
      const ic = b.createSpan({ cls: "mms-more-icon" });
      // since 1.44.0: light/dark names (and shows) the mode a tap switches to — ☀ Light in the dark, 🌙 Dark in the light
      const dunkel = eigen.contains("theme-dark") || (!eigen.contains("theme-light") && doc.body.classList.contains("theme-dark"));
      const icon = id === "theme" ? (dunkel ? "sun" : "moon") : k.icon;
      if (icon) setIcon(ic, icon);
      b.createSpan({ cls: "mms-more-name", text: id === "theme" ? t(dunkel ? "Hell" : "Dunkel") : ausgeschrieben(id, k.label) });
      b.onclick = (ev) => {
        this.closeMorePanel();
        tun[id]?.(ev);
      };
    }
    // the logo at the foot (since 1.44.0) — a tap opens the website
    if (!(Platform as { isWeb?: boolean }).isWeb) {
      const fuss = panel.createEl("button", { cls: "mms-more-logo" });
      fuss.title = "markdown-mindmap.com";
      fuss.setAttribute("aria-label", "markdown-mindmap.com");
      const logo = new DOMParser().parseFromString(LOGO_SVG, "text/html").body.firstElementChild;
      if (logo) fuss.appendChild(logo);
      fuss.onclick = () => {
        this.closeMorePanel();
        window.open("https://markdown-mindmap.com");
      };
    }
    // under the cog, right edges aligned; above it when there is no room below
    const r = anker.getBoundingClientRect();
    const p = panel.getBoundingClientRect();
    const links = Math.max(4, Math.min(r.right - p.width, doc.documentElement.clientWidth - p.width - 4));
    const oben = r.bottom + 4 + p.height > doc.documentElement.clientHeight ? Math.max(4, r.top - 4 - p.height) : r.bottom + 4;
    panel.setCssProps({ left: `${links}px`, top: `${oben}px` });
    const weg = (e: PointerEvent) => {
      if (!panel.contains(e.target as Node) && !anker.contains(e.target as Node)) this.closeMorePanel();
    };
    const taste = (e: KeyboardEvent) => {
      if (e.key === "Escape") this.closeMorePanel();
    };
    window.setTimeout(() => {
      doc.addEventListener("pointerdown", weg, true);
      doc.addEventListener("keydown", taste);
    }, 0);
    this.morePanelZu = () => {
      doc.removeEventListener("pointerdown", weg, true);
      doc.removeEventListener("keydown", taste);
    };
  }

  private closeMorePanel(): void {
    this.morePanelZu?.();
    this.morePanelZu = null;
    this.morePanel?.remove();
    this.morePanel = null;
  }

  private addColorItems(menu: Menu, nodeId: string): void {
    const node = findNode(this.doc, nodeId);
    for (const [name, hex] of COLOR_NAMES) {
      // Echte Farbkachel statt eines schwarzen Aufzählungspunktes: Menü-Titel
      // dürfen ein DocumentFragment sein, damit lässt sich ein eingefärbtes
      // Kästchen voranstellen.
      const label = createFragment((f) => {
        f.createSpan({ cls: "mms-swatch", attr: { style: `background:${paletteColor(hex)}` } });
        f.appendText(t(name));
      });
      menu.addItem((i) => {
        i.setTitle(label).onClick(() =>
          this.commit(t("Farbe: {0}", t(name)), () => {
            for (const n of this.targets(nodeId)) n.color = hex;
          })
        );
        if (node?.color?.toLowerCase() === hex.toLowerCase()) i.setChecked(true);
      });
    }
    menu.addSeparator();
    menu.addItem((i) =>
      i
        .setTitle(t("↺ Farbe erben"))
        .setChecked(!node?.color)
        .onClick(() =>
          this.commit(t("Farbe geerbt"), () => {
            for (const n of this.targets(nodeId)) n.color = undefined;
          })
        )
    );
  }

  /**
   * Form der Blase — bewusst nur zwei Möglichkeiten: rund (Standard) oder
   * eckig. Das Datenmodell kennt zwar mehr `NodeShape`-Werte (`ellipse`,
   * `leaf`), die aber nur aus Mermaid-Importen stammen; sie werden gezeichnet
   * wie „rund" und hier nicht angeboten.
   */
  private addShapeItems(menu: Menu, nodeId: string): void {
    const form = findNode(this.doc, nodeId)?.shape;
    menu.addItem((i) =>
      i
        .setTitle(t("⬭ Rund (Standard)"))
        .setChecked(form !== "box" && form !== "sticky" && form !== "line")
        .onClick(() => this.setShape(nodeId, "rund"))
    );
    menu.addItem((i) =>
      i
        .setTitle(t("▭ Eckig"))
        .setChecked(form === "box")
        .onClick(() => this.setShape(nodeId, "eckig"))
    );
    menu.addItem((i) =>
      i
        .setTitle(t("▁ Linie (Text auf dem Ast)"))
        .setChecked(form === "line")
        .onClick(() => this.setShape(nodeId, "linie"))
    );
    menu.addItem((i) =>
      i
        .setTitle(t("📑 Zettel (Sticky Note)"))
        .setChecked(form === "sticky")
        .onClick(() => this.setShape(nodeId, "zettel"))
    );
  }

  /**
   * Setzt die Form. „Rund" heisst: das Feld wieder loeschen, damit die Notiz
   * so aussieht wie vorher — nur die Wurzel bekommt ihr `ellipse` zurueck,
   * das `emptyDoc()` ihr von Anfang an gibt.
   */
  /**
   * Die vier Größenstufen plus „automatisch".
   *
   * ⚠️ Die Stufe gilt IMMER nur für diese eine Blase — nicht für den Teilbaum
   * und nicht vererbt an neue Zweige. Dieselbe Ansage wie bei der Form
   * (13.08.2026: „jede Blase manuell").
   */
  private addSizeItems(menu: Menu, nodeId: string): void {
    const node = findNode(this.doc, nodeId);
    menu.addItem((i) => {
      i.setTitle(t("↔ Automatisch (nach Ebene)")).onClick(() => this.setSize(nodeId, undefined));
      if (!node?.size) i.setChecked(true);
    });
    menu.addSeparator();
    // „Größen: neu" (Vorgabe): Klein/Sehr groß setzen die echten neuen Stufen.
    const neu = this.plugin.settings.sizes !== "alt";
    const gleich: Partial<Record<NodeSize, NodeSize>> = neu ? { klein: "xs", "sehr-gross": "xl" } : { xs: "klein", xl: "sehr-gross" };
    const jetzt = node?.size ? gleich[node.size] ?? node.size : undefined;
    for (const stufe of neu ? NODE_SIZES_NEU : NODE_SIZES) {
      menu.addItem((i) => {
        i.setTitle(t(SIZE_NAMES[stufe])).onClick(() => this.setSize(nodeId, stufe));
        if (jetzt === stufe) i.setChecked(true);
      });
    }
  }

  /**
   * Worauf ein Menüpunkt wirkt: auf die ganze Auswahl, wenn die angeklickte
   * Blase dazugehört — sonst nur auf sie (Wunsch 22.10.2026).
   */
  private targets(id: string): MindNode[] {
    const ids = this.selected.has(id) && this.selected.size > 1 ? [...this.selected] : [id];
    return ids.map((i) => findNode(this.doc, i)).filter((n): n is MindNode => !!n);
  }

  /** Hervorheben an/aus — für die ganze Auswahl. Aus = normal (ein loser Zweig wäre sonst gefüllt). */
  private setHighlight(id: string, art: "fill" | "ring", an: boolean): void {
    this.commit(an ? t("Hervorgehoben") : t("Hervorhebung entfernt"), () => {
      for (const n of this.targets(id)) n.hl = an ? art : isLoose(n) ? "off" : undefined;
    });
  }

  private setSize(id: string, stufe: NodeSize | undefined): void {
    this.commit(stufe ? t("Größe: {0}", t(SIZE_NAMES[stufe])) : t("Größe: automatisch"), () => {
      for (const n of this.targets(id)) {
        if (stufe) n.size = stufe;
        else delete n.size;
      }
      // Der Textmesser hat die alte Größe zwischengespeichert.
      this.measurer.clear();
    });
  }

  /**
   * Zeichen (Emoji) für eine Blase wählen.
   *
   * ⚠️ Das Zeichen steht NICHT im Text. Sonst zöge es durch Mermaid-Block,
   * Gliederung und Suche und liesse sich nicht mehr einzeln entfernen.
   */
  /**
   * Text auf den Ast schreiben, der zu diesem Knoten führt.
   *
   * Beschreibt, was zwischen zwei Blasen passiert („führt zu", „nur wenn …").
   * Leer eingeben entfernt ihn wieder.
   */
  promptEdgeText(id: string): void {
    const node = findNode(this.doc, id);
    if (!node || node.parent === null) return;
    const eltern = findNode(this.doc, node.parent);
    new TextPromptModal(this.app, {
      title: t("✒️ Text auf dem Ast"),
      description: t("Steht auf dem Ast von „{0}\" nach „{1}\".", eltern?.text ?? "…", node.text),
      value: node.edgeText ?? "",
      placeholder: t("z. B. führt zu, nur wenn …, danach"),
      onSubmit: (roh) =>
        this.commit(roh.trim() ? t("Ast beschriftet") : t("Ast-Text entfernt"), () => {
          const n = findNode(this.doc, id);
          if (!n) return;
          const wert = einzeilig(roh);
          if (wert) n.edgeText = wert;
          else delete n.edgeText;
        }),
    }).open();
  }

  openIconPicker(id: string): void {
    const node = findNode(this.doc, id);
    if (!node) return;
    new IconPickerModal(this.app, {
      aktuell: node.icon ?? "",
      knotenText: node.text,
      onPick: (zeichen: string) =>
        this.commit(zeichen ? t("Zeichen: {0}", zeichen) : t("Zeichen entfernt"), () => {
          const n = findNode(this.doc, id);
          if (!n) return;
          if (zeichen) n.icon = zeichen;
          else delete n.icon;
        }),
    }).open();
  }

  private setShape(id: string, form: "rund" | "eckig" | "zettel" | "linie"): void {
    const namen = { rund: "rund", eckig: "eckig", zettel: "Zettel", linie: "Linie" };
    this.commit(t("Form: {0}", namen[form]), () => {
      for (const n of this.targets(id)) {
        if (form === "eckig") n.shape = "box";
        else if (form === "zettel") n.shape = "sticky";
        else if (form === "linie") n.shape = "line";
        // „Rund" heisst: Feld wieder loeschen, damit die Notiz aussieht wie
        // vorher — nur die Wurzel bekommt ihr `ellipse` zurueck.
        else n.shape = n.id === rootNode(this.doc).id ? "ellipse" : undefined;
      }
      this.measurer.clear();
    });
  }

  private showHelp(ev: MouseEvent): void {
    const menu = new Menu();
    const lines: string[] = this.touchMode
      ? [
          t("Tippen — Ast auswählen"),
          t("Ziehen — Ast verschieben"),
          t("Ziehen auf freier Fläche — Karte schieben"),
          t("Zwei Finger — zoomen und schieben"),
          t("Doppeltipp auf einen Ast — umbenennen"),
          t("Doppeltipp auf freie Fläche — neuer Hauptzweig"),
          t("Langes Drücken — Menü (statt Rechtsklick)"),
          t("＋-Griff antippen — Unterzweig anlegen"),
          t("＋-Griff ziehen — Zweig frei aufziehen"),
          t("＋-Griff auf einen Ast ziehen — Querverbindung"),
          t("− am Ast — ein- und ausklappen"),
          t("⊟ Nur Hauptzweige — alle Unterzweige einklappen"),
          t("Langes Drücken → ◀ ▶ — Ast nach links/rechts ausrichten"),
        ]
      : [
          t("Tab — Unterzweig anlegen"),
          t("Enter — Nachbarzweig anlegen"),
          t("F2 / Doppelklick — umbenennen"),
          t("Entf — Ast löschen"),
          t("Pfeiltasten — zum Nachbarknoten springen"),
          t("Ziehen — Ast frei verschieben"),
          t("Auf einen Knoten fallen lassen — umhängen"),
          t("＋-Griff ziehen — neuen Zweig aufziehen"),
          t("Doppelklick auf leere Fläche — neuer Hauptzweig"),
          t("Mausrad — zoomen · Rechtsklick — Menü"),
          t("Strg+Z / Strg+Umschalt+Z — rückgängig / wiederholen"),
          t("Strg+D — Ast duplizieren"),
          t("F — alles einpassen"),
          t("⊟ Nur Hauptzweige — alle Unterzweige einklappen"),
          t("Rechtsklick → ◀ ▶ — Ast nach links/rechts ausrichten"),
        ];
    for (const l of lines) menu.addItem((i) => i.setTitle(l).setDisabled(true));
    menu.showAtMouseEvent(ev);
  }

  /* ---------------------------------------------------------------- */
  /* Zwischenablage — Knoten kopieren und einfuegen                    */
  /* ---------------------------------------------------------------- */

  /**
   * Notnagel, falls die Systemzwischenablage nicht erreichbar ist.
   *
   * ⚠️ Auf Android verweigert der WebView `navigator.clipboard` haeufig ohne
   * Nutzergeste oder ausserhalb eines sicheren Kontexts. Ohne diesen Rueckfall
   * waere Kopieren dort gar nicht moeglich. Nachteil: er gilt nur innerhalb
   * dieser Obsidian-Sitzung — kartenuebergreifend genuegt das.
   */
  private static clipFallback: string | null = null;

  private async clipboardWrite(text: string): Promise<void> {
    MindMapStudioView.clipFallback = text;
    try {
      await navigator.clipboard?.writeText(text);
    } catch {
      /* Systemzwischenablage nicht erlaubt — der Rueckfall traegt uns */
    }
  }

  private async clipboardRead(): Promise<string> {
    try {
      const text = await navigator.clipboard?.readText();
      if (text && text.includes("mindmap-studio-clip")) return text;
    } catch {
      /* Lesen nicht erlaubt (Android) — Rueckfall */
    }
    return MindMapStudioView.clipFallback ?? "";
  }

  /** Ausgewaehlte Knoten samt Teilbaum in die Zwischenablage. */
  private async copySelection(): Promise<number> {
    const ids = [...this.selected];
    if (!ids.length) {
      new Notice(t("Nichts ausgewählt — erst einen Zweig antippen."));
      return 0;
    }
    const text = copyNodes(this.doc, ids);
    const anzahl = (parseClip(text)?.nodes.length ?? 0);
    await this.clipboardWrite(text);
    this.setStatus(t("{0} {1} kopiert", anzahl, anzahl === 1 ? "Knoten" : "Knoten"));
    return anzahl;
  }

  /** Kopieren und danach loeschen. Die Wurzel wird nie ausgeschnitten. */
  private async cutSelection(): Promise<void> {
    const ids = [...this.selected].filter((id) => {
      const n = findNode(this.doc, id);
      return n && (n.parent !== null || n.loose);
    });
    if (!ids.length) {
      new Notice(t("Die Wurzel lässt sich nicht ausschneiden."));
      return;
    }
    this.selected = new Set(ids);
    const anzahl = await this.copySelection();
    if (!anzahl) return;
    this.commit("Ausgeschnitten", () => {
      for (const id of ids) removeNode(this.doc, id);
      this.selected.clear();
    });
  }

  /**
   * Fuegt den Ausschnitt ein.
   *
   * `parentId` = an welchen Knoten. `null` erzeugt einen **losen** Zweig —
   * Einfuegen auf freier Flaeche haengt also nichts ungefragt an die Wurzel.
   */
  private async pasteFromClipboard(
    parentId: string | null,
    at?: { x: number; y: number }
  ): Promise<void> {
    const clip: ClipPayload | null = parseClip(await this.clipboardRead());
    if (!clip) {
      new Notice(t("In der Zwischenablage liegt kein kopierter Zweig."));
      return;
    }
    const parent = parentId ? findNode(this.doc, parentId) : null;
    const ziel =
      at ??
      (parent
        ? suggestPosition(this.doc, parent, this.measure)
        : { x: this.doc.nodes[0]?.x ?? 0, y: (this.doc.nodes[0]?.y ?? 0) + 220 });

    let ergebnis = { ids: [] as string[], count: 0 };
    this.commit(t("Eingefügt"), () => {
      ergebnis = pasteNodes(this.doc, clip, parent ? parent.id : null, ziel, newId);
      if (parent?.collapsed) parent.collapsed = false;
      if (!parent) this.doc.layout = "free";
    });
    if (ergebnis.ids.length) {
      this.selected = new Set([ergebnis.ids[0]]);
      this.render();
    }
    this.setStatus(
      t("{0} Knoten eingefügt{1}", ergebnis.count, parent ? t(" unter „{0}“", displayText(parent)) : t(" (loser Zweig)"))
    );
  }

  /* ---------------------------------------------------------------- */
  /* Lose Zweige                                                       */
  /* ---------------------------------------------------------------- */

  /**
   * Legt an der angetippten Stelle einen **losen** Zweig an — ohne Verbindung
   * zu irgendeinem Ast.
   *
   * Gedacht fuer Einfaelle, die noch keinen Platz haben: erst hinschreiben,
   * spaeter anhaengen (auf einen Knoten ziehen oder Kontextmenue). Die Karte
   * schaltet dabei auf `frei` — ein Auto-Layout wuerde den losen Zweig sonst
   * beim naechsten Zeichnen an eine beliebige Stelle raeumen.
   */
  /**
   * Einen Zettel frei auf die Fläche legen.
   *
   * Technisch ein LOSER Zweig mit der Form „sticky" — dadurch kann er alles,
   * was ein Zweig kann (verschieben, kopieren, löschen, später anhängen), ohne
   * dass es eine zweite Art von Objekt im Dokument gäbe.
   */
  private addStickyAt(clientX: number, clientY: number): void {
    const w = this.toWorld(clientX, clientY);
    let neu: MindNode | null = null;
    this.commit(t("Zettel angelegt"), () => {
      const n: MindNode = {
        id: newId(),
        text: "",
        parent: null,
        loose: true,
        shape: "sticky",
        x: Math.round(w.x),
        y: Math.round(w.y),
        // Lose Knoten haengen an keinem Elternteil — die Reihenfolge zaehlt
        // nur untereinander, genau wie beim losen Zweig.
        order: looseNodes(this.doc).length,
      };
      this.doc.nodes.push(n);
      this.doc.layout = "free";
      neu = n;
    });
    if (neu) this.beginEdit((neu as MindNode).id, true);
  }

  private addLooseNodeAt(clientX: number, clientY: number): void {
    const welt = this.toWorld(clientX, clientY);
    let neu: MindNode | null = null;
    this.commit(t("Loser Zweig"), () => {
      const node: MindNode = {
        id: newId(),
        text: "",
        parent: null,
        loose: true,
        // Wie bisher gefüllt — aber jetzt als Häkchen, das man abwählen kann.
        hl: this.plugin.settings.highlight !== "alt" ? "fill" : undefined,
        x: Math.round(welt.x),
        y: Math.round(welt.y),
        order: looseNodes(this.doc).length,
      };
      this.doc.nodes.push(node);
      this.doc.layout = "free";
      neu = node;
    });
    if (neu) this.beginEdit((neu as MindNode).id, true);
  }

  /** Haengt einen losen Zweig an die Wurzel — der schnellste Weg zurueck. */
  private attachToRoot(id: string): void {
    const root = rootNode(this.doc);
    this.commit(t("Mit der Wurzel verbunden"), () => {
      reparent(this.doc, id, root.id);
    });
  }

  /** Loest einen Ast vom Baum; er bleibt samt Kindern stehen, nur ohne Verbindung. */
  private detachFromTree(id: string): void {
    this.commit(t("Vom Baum gelöst"), () => {
      detachNode(this.doc, id);
      this.doc.layout = "free";
    });
  }

  /* ---------------------------------------------------------------- */
  /* Sichern (Export)                                                  */
  /* ---------------------------------------------------------------- */

  /**
   * Legt einen Ordner an, falls er fehlt — samt Zwischenstufen.
   *
   * ⚠️ `vault.createFolder` legt NUR die letzte Stufe an. Fehlt der Elternteil,
   * scheitert es. Deshalb Stufe fuer Stufe.
   */
  private async ensureFolder(pfad: string): Promise<void> {
    const teile = pfad.split("/").filter(Boolean);
    let bisher = "";
    for (const t of teile) {
      bisher = bisher ? `${bisher}/${t}` : t;
      if (this.app.vault.getAbstractFileByPath(bisher)) continue;
      try {
        await this.app.vault.createFolder(bisher);
      } catch {
        /* zwischenzeitlich von jemand anderem angelegt — in Ordnung */
      }
    }
  }

  /**
   * Wurzel der Sicherungen — so, wie sie in den Einstellungen steht.
   *
   * Kann vault-relativ sein (`MindMaps/Backups`, Vorgabe) ODER ein absoluter
   * Pfad ausserhalb des Vaults (`D:/Sicherungen/MindMaps`). Den Unterschied
   * behandelt `ablage.ts`.
   */
  private backupRoot(): string {
    return (this.plugin.settings.backupFolder || "MindMaps/Backups").replace(/[\\/]+$/, "");
  }

  /** Zielordner der heutigen Sicherung, z. B. `MindMaps/Backups/2026-08-21`. */
  private backupFolderToday(): string {
    return verbinde(this.backupRoot(), isoToday());
  }

  /**
   * Schreibt eine Sicherungsdatei.
   *
   * ⚠️ Innerhalb EINES Tages wird ueberschrieben, nicht angehaeuft. Sonst
   * entstuenden bei jedem Klick neue Dateien und der Ordner waere nach einer
   * Woche unbrauchbar. Pro Tag bleibt der zuletzt gesicherte Stand — und weil
   * jeder Tag seinen eigenen Ordner hat, geht kein Tag verloren.
   */
  private async writeBackup(ordner: string, datei: string, inhalt: string): Promise<string> {
    const pfad = verbinde(ordner, datei);

    // Ausserhalb des Vaults: Obsidians Vault-Schnittstelle kann das nicht,
    // dafuer gibt es `ablage.ts` (nur am Rechner, siehe dort).
    if (istAusserhalb(ordner)) {
      await ordnerAussen(ordner);
      await schreibeAussen(pfad, inhalt);
      return pfad;
    }

    await this.ensureFolder(ordner);
    const vorhanden = this.app.vault.getAbstractFileByPath(pfad);
    if (vorhanden instanceof TFile) await this.app.vault.modify(vorhanden, inhalt);
    else await this.app.vault.create(pfad, inhalt);
    return pfad;
  }

  /** Windows-taugliche Dateinamen (Vault-Regel: kein ? : " < > | * ). */
  private safeName(name: string): string {
    return (
      name
        .replace(/[\\/:*?"<>|]/g, "-")
        .replace(/\s+/g, " ")
        .trim() || "Mind Map"
    );
  }

  private openBackupMenu(ev: MouseEvent): void {
    const menu = new Menu();
    const ordner = this.backupFolderToday();

    menu.addItem((i) =>
      i.setTitle(t("📁 Ziel: {0}", ordner)).setDisabled(true)
    );
    menu.addSeparator();
    menu.addItem((i) =>
      i
        .setTitle(t("📄 Diese Karte als Markdown sichern"))
        .setIcon("file-text")
        .onClick(() => void this.backupMarkdown())
    );
    menu.addItem((i) =>
      i
        .setTitle(t("🧩 Diese Karte als Daten (JSON) sichern"))
        .setIcon("braces")
        .onClick(() => void this.backupJson())
    );
    menu.addItem((i) =>
      i
        .setTitle(t("🖼 Diese Karte als Bild (SVG) sichern"))
        .setIcon("image")
        .onClick(() => void this.backupSvg())
    );
    menu.addSeparator();
    menu.addItem((i) =>
      i
        .setTitle(t("📄 Notiz aus dieser Karte erzeugen …"))
        .setIcon("file-plus")
        .onClick(() => void this.generateNote())
    );
    menu.addSeparator();
    menu.addItem((i) =>
      i
        .setTitle(t("📥 Aus Daten (JSON) wiederherstellen …"))
        .setIcon("history")
        .onClick(() => void this.restoreFromJson())
    );
    menu.addSeparator();
    menu.addItem((i) =>
      i
        .setTitle(t("🗂 ALLE Mind Maps als Markdown sichern"))
        .setIcon("copy")
        .onClick(() => void this.backupAllMarkdown())
    );
    menu.showAtMouseEvent(ev);
  }

  /**
   * Fehlertext fuers Sichern — mit dem einen Hinweis, der wirklich hilft.
   *
   * Der haeufigste Fall ist kein Programmfehler, sondern ein Sicherungsordner
   * ausserhalb des Vaults, aufgerufen am Handy. Das muss dastehen, sonst sucht
   * man in der Konsole nach etwas, das gar nicht kaputt ist.
   */
  private sicherungsFehler(e: unknown): string {
    const text = e instanceof Error ? e.message : String(e);
    if (text.includes("ausserhalb des Vaults")) return AUSSERHALB_NICHT_MOEGLICH;
    return "Sichern fehlgeschlagen — siehe Konsole.";
  }

  /**
   * Aus der Karte eine gewöhnliche Notiz erzeugen — ohne KI, ohne Umweg.
   *
   * ⚠️ Die neue Datei liegt NEBEN der Karte und ist keine Mind-Map-Notiz: kein
   * Datenblock, keine Marken. Sonst würde das Plugin sie beim nächsten Zeichnen
   * überschreiben, und genau das soll sie nicht sein — hier wird geschrieben.
   *
   * ⚠️ Eine vorhandene Datei wird NIE überschrieben; stattdessen wird eine
   * Nummer angehängt. Die Notiz ist Handarbeit des Nutzers, sobald sie einmal
   * da ist.
   */
  private async generateNote(): Promise<void> {
    try {
      const basis = this.safeName(this.file?.basename ?? this.doc.title);
      const ordner = this.file?.parent?.path ?? "";
      let pfad = `${ordner ? `${ordner}/` : ""}${basis} (Notiz).md`;
      let n = 2;
      while (this.app.vault.getAbstractFileByPath(pfad)) {
        pfad = `${ordner ? `${ordner}/` : ""}${basis} (Notiz ${n}).md`;
        n++;
      }
      const inhalt = docToNote(this.doc, {
        source: this.file?.basename ?? this.doc.title,
        today: isoToday(),
      });
      const datei = await this.app.vault.create(pfad, inhalt);
      new Notice(t("Notiz erzeugt: {0}", pfad));
      this.setStatus(t("Notiz erzeugt → {0}", pfad));
      await this.app.workspace.getLeaf("tab").openFile(datei);
    } catch (e) {
      console.error("[MarkDown MindMap] Notiz erzeugen fehlgeschlagen", e);
      new Notice(t("Notiz erzeugen fehlgeschlagen — siehe Konsole."));
    }
  }

  /* ---------------------------------------------------------------- */
  /* Wiederherstellen aus einer JSON-Sicherung                          */
  /* ---------------------------------------------------------------- */

  /**
   * Alle JSON-Sicherungen einsammeln, die unter dem Sicherungsordner liegen.
   *
   * ⚠️ Der Inhalt wird HIER gelesen und geprüft, nicht erst beim Anklicken.
   * Nur so kann die Liste Titel und Knotenzahl zeigen — ohne diese beiden
   * Angaben sieht man bloß Dateinamen und weiß trotzdem nicht, welcher Stand
   * das ist. Kaputte oder fremde JSON-Dateien fallen dabei still heraus.
   */
  private async sammleJsonSicherungen(): Promise<JsonSicherung[]> {
    const wurzel = this.backupRoot();

    // Sicherungen ausserhalb des Vaults kennt Obsidian nicht — die muessen
    // ueber Node gelesen werden.
    if (istAusserhalb(wurzel)) return this.sammleJsonAussen(wurzel);

    const dateien = this.app.vault
      .getFiles()
      .filter((f) => f.extension === "json" && f.path.startsWith(`${wurzel}/`))
      // Der Tagesordner steht im Pfad — absteigend sortiert heißt: neueste zuerst.
      .sort((a, b) => b.path.localeCompare(a.path, "de"))
      .slice(0, JSON_SICHERUNG_MAX);

    const gefunden: JsonSicherung[] = [];
    for (const f of dateien) {
      try {
        const doc = alsMindMapDoc(JSON.parse(await this.app.vault.cachedRead(f)) as unknown);
        if (!doc) continue;
        const teile = f.path.split("/");
        teile.pop();
        gefunden.push({
          pfad: f.path,
          tag: teile[teile.length - 1] ?? "",
          name: f.basename,
          titel: doc.title,
          knoten: doc.nodes.length,
          doc,
        });
      } catch {
        /* keine gültige Sicherung — überspringen */
      }
    }
    return gefunden;
  }

  /** Dieselbe Liste, aber aus einem Ordner ausserhalb des Vaults. */
  private async sammleJsonAussen(wurzel: string): Promise<JsonSicherung[]> {
    const gefunden: JsonSicherung[] = [];
    const dateien = (await findeAussen(wurzel, ".json"))
      .sort((a, b) => b.pfad.localeCompare(a.pfad, "de"))
      .slice(0, JSON_SICHERUNG_MAX);
    for (const f of dateien) {
      try {
        const doc = alsMindMapDoc(JSON.parse(await leseAussen(f.pfad)) as unknown);
        if (!doc) continue;
        gefunden.push({
          pfad: f.pfad,
          tag: f.ordner,
          name: f.name.replace(/\.json$/i, ""),
          titel: doc.title,
          knoten: doc.nodes.length,
          doc,
        });
      } catch {
        /* keine gültige Sicherung — überspringen */
      }
    }
    return gefunden;
  }

  /** 📥 Sichern-Menü: eine gesicherte Fassung zurückholen. */
  private async restoreFromJson(): Promise<void> {
    const alle = await this.sammleJsonSicherungen();
    if (!alle.length) {
      new Notice(
        t("Keine JSON-Sicherungen gefunden — erst „🧩 Diese Karte als Daten (JSON) sichern“.")
      );
      return;
    }
    new JsonRestoreModal(this.app, {
      sicherungen: alle,
      aktuellerTitel: this.doc.title,
      aktuelleKnoten: this.doc.nodes.length,
      onPick: (s) => void this.applyRestore(s),
    }).open();
  }

  /**
   * Eine Sicherung einspielen — mit allen Positionen, Farben und Formen.
   *
   * ⚠️ Vorher wird der JETZIGE Stand als JSON weggeschrieben. Sonst wäre das
   * Wiederherstellen die einzige Aktion im Plugin, die man nicht zurückdrehen
   * kann, wenn man die falsche Datei erwischt. Zusätzlich landet der alte
   * Stand im Rückgängig-Stapel (Strg+Z).
   */
  private async applyRestore(s: JsonSicherung): Promise<void> {
    try {
      const name = this.safeName(this.file?.basename ?? this.doc.title);
      const sicher = await this.writeBackup(
        this.backupFolderToday(),
        `${name} (vor Wiederherstellung).json`,
        JSON.stringify(this.doc, null, 2)
      );

      this.undoStack.push(cloneDoc(this.doc));
      if (this.undoStack.length > 120) this.undoStack.shift();
      this.redoStack = [];

      const neu = cloneDoc(s.doc);
      // ⚠️ Zeilenumbrüche raus. Der Titel wird als Markdown-Überschrift
      // geschrieben, und eine Überschrift ist EINE Zeile. Ein mehrzeiliger
      // Titel hängt sonst bei jedem Speichern eine weitere Zeile an die Notiz
      // an — genau das ist am 27.08.2026 aufgefallen.
      neu.title = einzeilig(neu.title) || "Mind Map";
      for (const n of neu.nodes) n.text = einzeilig(n.text);
      // Ob abgeglichen wird, gehört zur Notiz — nicht zum Stand der Sicherung.
      neu.sync = this.doc.sync;

      this.doc = neu;
      sanitize(this.doc);
      this.selected.clear();
      this.render();
      this.fitToView();
      await this.save();

      new Notice(
        t("Wiederhergestellt: {0} Knoten vom {1}.\\n", this.doc.nodes.length, s.tag) +
          `Stand davor gesichert: ${sicher}`
      );
      this.setStatus(t("Wiederhergestellt aus {0} — Strg+Z macht es rückgängig", s.pfad));
    } catch (e) {
      console.error("[MarkDown MindMap] Wiederherstellen fehlgeschlagen", e);
      new Notice(t("Wiederherstellen fehlgeschlagen — siehe Konsole."));
    }
  }

  /** Die geoeffnete Karte als vollstaendige Markdown-Kopie sichern. */
  private async backupMarkdown(): Promise<void> {
    if (!this.file) {
      new Notice(t("Diese Karte hat noch keine Datei — erst speichern."));
      return;
    }
    try {
      await this.save();
      const inhalt = await this.app.vault.read(this.file);
      const pfad = await this.writeBackup(
        this.backupFolderToday(),
        this.safeName(this.file.basename) + ".md",
        inhalt
      );
      new Notice(`Gesichert: ${pfad}`);
      this.setStatus(t("Markdown gesichert → {0}", pfad));
    } catch (e) {
      console.error("[MarkDown MindMap] Sichern fehlgeschlagen", e);
      new Notice(t("Sichern fehlgeschlagen — siehe Konsole."));
    }
  }

  /**
   * Nur die Kartendaten als JSON.
   *
   * Das ist derselbe Inhalt wie im `%%`-Datenblock, nur eingerueckt und ohne
   * Drumherum — damit auch andere Programme (und die eigenstaendige App) ihn
   * lesen koennen.
   */
  private async backupJson(): Promise<void> {
    try {
      const name = this.safeName(this.file?.basename ?? this.doc.title);
      const pfad = await this.writeBackup(
        this.backupFolderToday(),
        name + ".json",
        JSON.stringify(this.doc, null, 2)
      );
      new Notice(`Gesichert: ${pfad}`);
      this.setStatus(t("Daten gesichert → {0}", pfad));
    } catch (e) {
      console.error("[MarkDown MindMap] JSON-Sicherung fehlgeschlagen", e);
      new Notice(this.sicherungsFehler(e));
    }
  }

  /**
   * Die gezeichnete Karte als eigenstaendige SVG-Datei.
   *
   * ⚠️ Die Farben stehen im Theme als CSS-Variablen (`var(--text-normal)`) —
   * ausserhalb von Obsidian gaebe es die nicht und das Bild waere schwarz auf
   * schwarz. Deshalb werden die tatsaechlich berechneten Werte eingesetzt.
   */
  private async backupSvg(): Promise<void> {
    try {
      const name = this.safeName(this.file?.basename ?? this.doc.title);
      const pfad = await this.writeBackup(this.backupFolderToday(), name + ".svg", this.svgText());
      new Notice(`Gesichert: ${pfad}`);
      this.setStatus(t("Bild gesichert → {0}", pfad));
    } catch (e) {
      console.error("[MarkDown MindMap] SVG-Sicherung fehlgeschlagen", e);
      new Notice(t("Sichern fehlgeschlagen — siehe Konsole."));
    }
  }

  /**
   * Copy what the screen really shows onto the export copy (since 1.30.2).
   * The plugin's style sheet does not travel with an exported file — helper
   * lines and rings that only the sheet made invisible turned black. Selection
   * marks are switched off while reading, without animation, then restored.
   * Runs only when exporting; the live map is only read, never changed.
   */
  private copyLook(copy: SVGGElement): void {
    const props = ["fill", "stroke", "stroke-width", "stroke-dasharray", "opacity", "fill-opacity", "stroke-opacity",
      "display", "visibility", "font-family", "font-size", "font-weight", "font-style", "text-decoration"];
    const states = ["is-selected", "is-editing", "is-drop", "is-linksource"];
    const marked = Array.from(this.viewport.querySelectorAll(states.map((s) => "." + s).join(",")));
    const saved = marked.map((e) => e.getAttribute("class") ?? "");
    this.svg.classList.add("mms-no-anim");
    marked.forEach((e) => e.classList.remove(...states));
    const live = this.viewport.querySelectorAll("*");
    copy.querySelectorAll("*").forEach((el, i) => {
      const s = getComputedStyle(live[i]);
      for (const p of props) (el as SVGElement).style?.setProperty(p, s.getPropertyValue(p));
    });
    marked.forEach((e, i) => e.setAttribute("class", saved[i]));
    this.svg.classList.remove("mms-no-anim");
  }

  /** The drawn map as standalone SVG text (shared by backup and share menu, since 1.29.0). */
  private svgText(): string {
    {
      const bounds = sceneBounds(this.scene);
      const rand = 48;
      const breite = Math.round(bounds.maxX - bounds.minX + rand * 2);
      const hoehe = Math.round(bounds.maxY - bounds.minY + rand * 2);
      const stil = getComputedStyle(this.wrap);
      const hintergrund = stil.getPropertyValue("--background-primary").trim() || "#ffffff";
      const schrift = stil.getPropertyValue("--text-normal").trim() || "#1f2126";
      const blass = stil.getPropertyValue("--text-faint").trim() || "#a5a5b0";

      const kopie = this.viewport.cloneNode(true) as SVGGElement;
      kopie.removeAttribute("transform");
      this.copyLook(kopie); // real on-screen look (since 1.30.2)
      // Bedienelemente gehoeren nicht ins Bild.
      kopie.querySelectorAll(".mms-handle, .mms-collapse, .mms-hit").forEach((e) => e.remove());
      // Theme-Variablen durch echte Werte ersetzen.
      kopie.querySelectorAll("[fill], [stroke]").forEach((e) => {
        for (const attr of ["fill", "stroke"]) {
          const v = e.getAttribute(attr);
          if (v && v.startsWith("var(")) {
            e.setAttribute(attr, v.includes("background") ? hintergrund : schrift);
          }
        }
      });

      const css =
        `.mms-branch{stroke:none;opacity:.92}` +
        `.mms-label{dominant-baseline:middle;font-family:system-ui,'Segoe UI',sans-serif;fill:${schrift}}` +
        `.mms-pin{font-size:9px}` +
        `.mms-crosslink-path{fill:none;stroke:${blass};stroke-width:2;stroke-dasharray:6 5}` +
        `.mms-crosslink-label{font-size:11.5px;fill:${blass};font-family:system-ui,sans-serif}` +
        `.mms-arrow-head{fill:${blass}}`;

      const svg =
        `<svg xmlns="http://www.w3.org/2000/svg" width="${breite}" height="${hoehe}" ` +
        `viewBox="${Math.round(bounds.minX - rand)} ${Math.round(bounds.minY - rand)} ${breite} ${hoehe}">` +
        `<style>${css}</style>` +
        `<rect x="${Math.round(bounds.minX - rand)}" y="${Math.round(bounds.minY - rand)}" ` +
        `width="${breite}" height="${hoehe}" fill="${hintergrund}"/>` +
        kopie.innerHTML +
        `</svg>`;
      return svg;
    }
  }

  /**
   * Export menu (since 1.30.0, replaces the 1.29 share sheet that Obsidian's
   * Android app does not offer): the same four formats on PC and phone, then
   * choose where to save. PC: the system "Save as" dialog, anywhere. Phone: a
   * folder of the vault — that is a real folder on the phone; from there,
   * Obsidian's own file menu (long press → Share) passes it on.
   */
  private async openShareMenu(ev: MouseEvent): Promise<void> {
    const file = this.file;
    if (!file) return;
    await this.save();
    const name = this.safeName(file.basename);
    // order since 1.42.0: Markdown first, then PDF, PNG, SVG (wish 19.11.2026)
    const kinds: Array<[string, string, () => Promise<string | Uint8Array>]> = [
      ["md", "📝 Markdown", () => this.app.vault.read(file)],
      ["pdf", t("📄 PDF (Bild der Karte)"), async () => {
        const r = await this.rasterBytes("image/jpeg");
        return jpegPdf(r.bytes, r.pxW, r.pxH, r.w, r.h);
      }],
      ["png", t("🖼 PNG (Bild)"), async () => (await this.rasterBytes("image/png")).bytes],
      ["svg", t("🖼 SVG (Vektorbild)"), async () => this.svgText()],
    ];
    const menu = this.plain(new Menu());
    for (const [ext, label, data] of kinds)
      menu.addItem((i) => i.setTitle(label).onClick(() => void this.saveExport(`${name}.${ext}`, data)));
    if (Platform.isDesktopApp) {
      menu.addSeparator();
      menu.addItem((i) =>
        i.setTitle(t("📄 PDF der Notiz (Obsidian)")).setIcon("file-text").onClick(async () => {
          const leaf = this.app.workspace.getLeaf("tab");
          await leaf.openFile(file);
          this.app.workspace.setActiveLeaf(leaf, { focus: true });
          (this.app as unknown as { commands: { executeCommandById(id: string): boolean } }).commands.executeCommandById(
            "workspace:export-pdf"
          );
        })
      );
    }
    menu.showAtMouseEvent(ev);
  }

  /** Ask where to save, then write text or bytes there (PC: anywhere · phone: a vault folder). */
  private async saveExport(fileName: string, data: () => Promise<string | Uint8Array>): Promise<void> {
    const done = (pfad: string) => new Notice(t("Gespeichert: {0}", pfad));
    try {
      // Website (Front END): a normal browser download — the browser asks where to save.
      if ((Platform as { isWeb?: boolean }).isWeb) {
        const d = await data();
        const a = createEl("a");
        a.href = URL.createObjectURL(new Blob([d as BlobPart]));
        a.download = fileName;
        a.click();
        window.setTimeout(() => URL.revokeObjectURL(a.href), 2000);
        return;
      }
      if (ausserhalbMoeglich()) {
        const pfad = await speicherDialog(fileName, t("Speichern unter"));
        if (pfad) await schreibeAussen(pfad, await data()).then(() => done(pfad));
        return;
      }
      new NotePickerModal(this.app, {
        title: t("Ordner zum Speichern wählen"),
        onChoose: () => undefined,
        ordnerWahl: async (ordner) => {
          const dot = fileName.lastIndexOf(".");
          const at = (n: number) => normalizePath(`${ordner}/${n > 1 ? `${fileName.slice(0, dot)} ${n}${fileName.slice(dot)}` : fileName}`);
          let n = 1;
          while (this.app.vault.getAbstractFileByPath(at(n))) n++; // never overwrite (e.g. the map itself)
          const d = await data();
          if (typeof d === "string") await this.app.vault.create(at(n), d);
          else await this.app.vault.createBinary(at(n), d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength) as ArrayBuffer);
          done(at(n));
        },
      }).open();
    } catch (e) {
      console.error("[MarkDown MindMap] Export failed", e);
      new Notice(t("Speichern fehlgeschlagen — siehe Konsole."));
    }
  }

  /**
   * The map picture as PNG or JPEG bytes: the SVG drawn on a canvas, 2× for
   * sharpness, but kept under ~16 million pixels (phones refuse bigger canvases).
   */
  private async rasterBytes(type: "image/png" | "image/jpeg") {
    const svg = this.svgText();
    const w = Number(/width="(\d+)"/.exec(svg)?.[1] ?? 800);
    const h = Number(/height="(\d+)"/.exec(svg)?.[1] ?? 600);
    const k = Math.min(2, Math.sqrt(16e6 / (w * h)));
    const img = new Image();
    img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
    await img.decode();
    const c = createEl("canvas");
    c.width = Math.round(w * k);
    c.height = Math.round(h * k);
    (c.getContext("2d") as CanvasRenderingContext2D).drawImage(img, 0, 0, c.width, c.height);
    const blob = await new Promise<Blob | null>((r) => c.toBlob(r, type, 0.92));
    if (!blob) throw new Error("canvas export failed");
    return { bytes: new Uint8Array(await blob.arrayBuffer()), w, h, pxW: c.width, pxH: c.height };
  }

  /** Alle Mind-Map-Notizen des Vaults auf einmal sichern. */
  private async backupAllMarkdown(): Promise<void> {
    try {
      await this.save();
      const karten = this.app.vault.getMarkdownFiles().filter((f) => {
        const fm = this.app.metadataCache.getFileCache(f)?.frontmatter;
        return fm?.["mindmap-studio"] === true || fm?.["typ"] === "mindmap";
      });
      if (!karten.length) {
        new Notice(t("Keine Mind Maps im Vault gefunden."));
        return;
      }
      const ordner = this.backupFolderToday();
      this.setStatus(t("Sichere {0} Karten …", karten.length));
      let fertig = 0;
      for (const f of karten) {
        const inhalt = await this.app.vault.read(f);
        await this.writeBackup(ordner, this.safeName(f.basename) + ".md", inhalt);
        fertig++;
      }
      new Notice(t("{0} Mind Maps gesichert nach {1}", fertig, ordner));
      this.setStatus(t("{0} Karten gesichert → {1}", fertig, ordner));
    } catch (e) {
      console.error("[MarkDown MindMap] Sammelsicherung fehlgeschlagen", e);
      new Notice(t("Sichern fehlgeschlagen — siehe Konsole."));
    }
  }

  /* ---------------------------------------------------------------- */
  /* Quelltext mitlesen                                                */
  /* ---------------------------------------------------------------- */

  /**
   * Klappt die Quelltext-Spalte auf oder zu.
   *
   * Sie zeigt **den vollstaendigen Markdown-Text, der beim naechsten Speichern
   * in der Datei stehen wird** — nicht nur den verwalteten Bereich. So sieht
   * man sofort, dass eigener Text ausserhalb der Marken unangetastet bleibt.
   *
   * Bearbeitbar (Wunsch 13.10.2026): Was man hier tippt, geht in die Datei
   * (`applySource`); den Abgleich macht derselbe Weg wie beim Schreiben in
   * der Notiz. Der verwaltete Bereich (Mermaid, Daten) wird weiter erzeugt.
   */
  private toggleSource(): void {
    if (this.sourceEl) {
      if (this.sourceDirty) void this.applySource();
      this.sourceEl.remove();
      this.sourceEl = null;
      this.sourcePre = null;
      this.setStatus(t("Quelltext ausgeblendet"));
      return;
    }

    const panel = this.splitEl.createDiv({ cls: "mms-source" });
    const kopf = panel.createDiv({ cls: "mms-source-kopf" });
    kopf.createSpan({ text: "📄 " + (this.file?.name ?? "Markdown") });

    const kopieren = kopf.createEl("button", { text: t("Kopieren"), cls: "mms-source-btn" });
    kopieren.onclick = () => {
      const text = this.sourcePre?.value ?? "";
      void navigator.clipboard?.writeText(text).then(
        () => this.setStatus(t("Quelltext kopiert")),
        () => this.setStatus(t("Kopieren nicht möglich"))
      );
    };
    const zu = kopf.createEl("button", { text: "✕", cls: "mms-source-btn" });
    zu.onclick = () => this.toggleSource();

    const feld = (this.sourcePre = panel.createEl("textarea", { cls: "mms-source-text" }));
    feld.spellcheck = false;
    const schreiben = debounce(() => void this.applySource(), 800, true);
    feld.oninput = () => {
      this.sourceDirty = true;
      schreiben();
    };
    this.sourceEl = panel;
    this.updateSource();
    this.setStatus(t("Quelltext wird mitgeschrieben"));
  }

  /**
   * Schreibt den Quelltext neu — gebuendelt, weil `render()` beim Ziehen
   * dutzendfach pro Sekunde laeuft und das Erzeugen des Markdowns die ganze
   * Karte durchgeht.
   */
  private updateSourceSoon(): void {
    if (!this.sourceEl) return;
    if (this.sourceTimer !== null) window.clearTimeout(this.sourceTimer);
    this.sourceTimer = window.setTimeout(() => {
      this.sourceTimer = null;
      this.updateSource();
    }, 160);
  }

  private updateSource(): void {
    const feld = this.sourcePre;
    if (!feld || this.sourceDirty) return;
    try {
      // `lastWritten` ist der zuletzt bekannte Dateiinhalt. Darauf den
      // aktuellen Stand anwenden ergibt exakt das, was beim naechsten
      // Speichern in der Datei stehen wird — inklusive fremdem Text.
      const basis = this.lastWritten;
      const md = basis
        ? applyToMarkdown(basis, this.doc, {
            existingFrontmatter: this.frontmatter,
            today: isoToday(),
            mirror: this.mirror,
          })
        : docToMarkdown(this.doc, {
            existingFrontmatter: this.frontmatter,
            today: isoToday(),
          });
      feld.readOnly = false;
      if (feld.value === md) return;
      const { selectionStart, selectionEnd } = feld; // Schreibmarke halten, falls dort getippt wird
      feld.value = md;
      if (document.activeElement === feld) feld.setSelectionRange(selectionStart, selectionEnd);
    } catch (e) {
      console.error("[MarkDown MindMap] Quelltext-Vorschau fehlgeschlagen", e);
      feld.readOnly = true; // sonst schriebe das Tippen diese Meldung in die Datei
      feld.value = "Quelltext konnte nicht erzeugt werden — siehe Konsole.";
    }
  }

  /**
   * Schreibt in die Datei, was in der Quelltext-Spalte getippt wurde. Die
   * Karte nimmt es auf wie jede Änderung in der Notiz (`onExternalChange`).
   */
  private async applySource(): Promise<void> {
    const feld = this.sourcePre;
    if (!this.file || !feld || this.blocked) return;
    // Ohne Abgleich liest die Karte gleich ihre Daten neu ein — die müssen
    // vorher in der Datei stehen. MIT Abgleich gerade nicht: Dort trennt das
    // Abbild, was hier getippt und was in der Karte geändert wurde.
    if (!this.doc.sync) await this.save();
    this.sourceDirty = false;
    // Die Spalte zeigt die Kartendaten des NÄCHSTEN Speicherns. In die Datei
    // gehören die jetzigen — daran erkennt die Karte: Nur der Text ist neu.
    const alt = dataBlockOf(feld.value);
    const jetzt = dataBlockOf(this.lastWritten);
    const md = alt && jetzt ? feld.value.replace(alt, () => jetzt) : feld.value;
    if (md === this.lastWritten) return;
    await this.app.vault.modify(this.file, md);
    this.suspendReload = false; // ein Speichern eben sperrt das Einlesen noch kurz
    await this.onExternalChange(this.file);
  }

  private async openNote(): Promise<void> {
    if (!this.file) return;
    await this.save();
    // since 1.42.0: the note is already open in a tab → go there (with many tabs on the phone it was hidden among them)
    const pfad = this.file.path;
    const offen = this.app.workspace
      .getLeavesOfType("markdown")
      .find((l) => (l.getViewState().state as { file?: string } | undefined)?.file === pfad);
    if (offen) {
      await this.app.workspace.revealLeaf(offen);
      this.app.workspace.setActiveLeaf(offen, { focus: true });
      return;
    }
    // phone: its own tab (no room for a split) · PC: beside the map, as before
    const leaf = this.app.workspace.getLeaf(Platform.isMobile ? "tab" : "split");
    await leaf.openFile(this.file);
  }

  private setStatus(text: string): void {
    if (!this.statusEl) return;
    this.statusEl.setText(text);
  }

  /* ---------------------------------------------------------------- */
  /* Kamera                                                           */
  /* ---------------------------------------------------------------- */

  private measure: Measure = (node: MindNode) =>
    this.measurer.layout(node, depthOf(this.doc, node.id)).size;

  private applyTransform(): void {
    this.viewport.setAttribute(
      "transform",
      `translate(${this.tx.toFixed(2)}, ${this.ty.toFixed(2)}) scale(${this.k.toFixed(4)})`
    );
    this.repositionEditor();
  }

  private toWorld(clientX: number, clientY: number): { x: number; y: number } {
    const rect = this.svg.getBoundingClientRect();
    return {
      x: (clientX - rect.left - this.tx) / this.k,
      y: (clientY - rect.top - this.ty) / this.k,
    };
  }

  private toScreen(x: number, y: number): { x: number; y: number } {
    return { x: x * this.k + this.tx, y: y * this.k + this.ty };
  }

  fitToView(): void {
    const from = this.viewport.getAttribute("transform");
    const rect = this.wrap.getBoundingClientRect();
    if (!rect.width || !rect.height) {
      window.setTimeout(() => this.fitToView(), 60);
      return;
    }
    const next = fitCamera(sceneBounds(this.scene), rect.width, rect.height);
    this.tx = next.tx;
    this.ty = next.ty;
    this.k = next.k;
    this.applyTransform();
    this.glideView(from);
  }

  private centerOn(id: string): void {
    const box = this.scene.boxes.get(id);
    const rect = this.wrap.getBoundingClientRect();
    if (!box || !rect.width) return;
    this.tx = rect.width / 2 - box.x * this.k;
    this.ty = rect.height / 2 - box.y * this.k;
    this.applyTransform();
  }

  /** Zoomstufe per Knopf ändern (Bildmitte bleibt stehen). */
  private zoomStep(factor: number): void {
    const from = this.viewport.getAttribute("transform");
    const rect = this.wrap.getBoundingClientRect();
    const next = zoomAt(
      { tx: this.tx, ty: this.ty, k: this.k },
      factor,
      rect.width / 2,
      rect.height / 2
    );
    this.tx = next.tx;
    this.ty = next.ty;
    this.k = next.k;
    this.applyTransform();
    this.glideView(from);
    this.setStatus(t("Zoom {0} %", Math.round(this.k * 100)));
  }

  /**
   * Holt einen Knoten ins Bild — und zwar **so wenig wie moeglich**.
   *
   * ⚠️ Frueher wurde der Knoten zentriert. Auf einem 412 px breiten Handy riss
   * das die Kamera bei jedem neuen Zweig mit: nach drei Zweigen stand die
   * Wurzel bei x = −332, also weit ausserhalb. Genau das war das gemeldete
   * „alles verspringt". Jetzt wird nur so weit geschoben, dass der Knoten mit
   * etwas Rand im Bild liegt; der Rest der Karte bleibt stehen.
   */
  private ensureVisible(id: string): void {
    const box = this.scene.boxes.get(id);
    const rect = this.wrap.getBoundingClientRect();
    if (!box || !rect.width) return;

    const s = this.toScreen(box.x, box.y);
    const halfW = (box.w / 2) * this.k;
    const halfH = (box.h / 2) * this.k;
    const pad = this.touchMode ? 16 : 28;
    const visH = this.visibleHeight();
    const topLimit = this.editingId && this.touchMode ? 155 : pad; // Eingabefenster

    let dx = 0;
    if (s.x - halfW < pad) dx = pad - (s.x - halfW);
    else if (s.x + halfW > rect.width - pad) dx = rect.width - pad - (s.x + halfW);

    let dy = 0;
    if (s.y - halfH < topLimit) dy = topLimit - (s.y - halfH);
    else if (s.y + halfH > visH - pad) dy = visH - pad - (s.y + halfH);

    if (!dx && !dy) return;
    this.tx += dx;
    this.ty += dy;
    this.applyTransform();
  }

  /**
   * Wie hoch ist der Teil der Zeichenflaeche, den die Bildschirmtastatur NICHT
   * verdeckt? Android verkleinert dafuer `visualViewport`, waehrend das
   * Layout-Fenster gleich gross bleibt.
   */
  private visibleHeight(): number {
    const rect = this.wrap.getBoundingClientRect();
    const vv = window.visualViewport;
    if (!vv || !rect.height) return rect.height;
    const visibleBottom = vv.offsetTop + vv.height;
    return Math.max(120, Math.min(rect.bottom, visibleBottom) - rect.top);
  }

  /**
   * Haelt den gerade bearbeiteten Knoten im sichtbaren Bereich — also ueber
   * der Tastatur und unter der angedockten Eingabezeile.
   */
  private keepEditingVisible(): void {
    if (!this.editingId) return;
    const node = findNode(this.doc, this.editingId);
    const rect = this.wrap.getBoundingClientRect();
    if (!node || !rect.height) return;

    // Oben liegt auf dem Handy das Eingabefenster, unten die Tastatur —
    // dazwischen bleibt der Streifen, in dem der Knoten stehen muss.
    const topInset = this.touchMode ? 155 : 20;
    const s = this.toScreen(node.x, node.y);
    const dy = keepInsideStrip(s.y, this.visibleHeight(), topInset);
    if (!dy) return; // liegt schon gut — nicht grundlos verspringen
    this.ty += dy;
    this.applyTransform();
  }

  /**
   * Reagiert auf das Auf- und Zuklappen der Bildschirmtastatur.
   *
   * ⚠️ Zwei Dinge passieren auf Android, wenn ein Textfeld den Fokus bekommt:
   * (1) `visualViewport` schrumpft — der untere Teil liegt hinter der Tastatur;
   * (2) das System scrollt das fokussierte Feld in den Blick und verschiebt
   * dabei den Container. Punkt 2 war die Ursache der weißen Fläche: `.mms-wrap`
   * wurde weggescrollt, obwohl `overflow: hidden` gesetzt ist (das verhindert
   * nur Scrollen von Hand, nicht das des Systems).
   */
  private onViewportChange(): void {
    this.resetStrayScroll();
    this.fitCanvasToViewport();
    this.keepEditingVisible();
  }

  /** Unterkante des tatsaechlich sichtbaren Bereichs (ueber der Tastatur). */
  private visibleBottom(): number {
    const vv = window.visualViewport;
    return vv ? vv.offsetTop + vv.height : window.innerHeight;
  }

  /**
   * Zeichenflaeche zwingend im sichtbaren Bereich halten.
   *
   * ⚠️ Bewusst **ohne Annahme darueber, was Android tut.** Frueher wurde
   * geprueft, ob `window.innerHeight - visualViewport.height` gross genug ist
   * („Tastatur offen?"). Je nach Geraet und WebView-Einstellung schrumpfen aber
   * beide Werte gemeinsam — dann griff die Erkennung nicht, und die Flaeche
   * rutschte trotzdem unter die Tastatur (mehrfach gemeldet).
   *
   * Jetzt zaehlt nur der Ist-Zustand: Ragt die Flaeche unten heraus, wird ihre
   * Hoehe gekappt; passt sie wieder, faellt die Vorgabe weg. Das ist
   * selbstregelnd und funktioniert unabhaengig von der Ursache.
   */
  private fitCanvasToViewport(): void {
    const bottom = this.visibleBottom();
    const rect = this.wrap.getBoundingClientRect();
    const hasOverride = !!this.wrap.style.height;

    if (rect.bottom - bottom > KEYBOARD_OVERHANG) {
      const height = Math.max(120, Math.round(bottom - rect.top));
      if (!hasOverride || Math.abs(rect.height - height) >= 3) {
        this.wrap.style.height = `${height}px`;
        this.wrap.addClass("mms-wrap-fixed");
        this.wrap.style.setProperty("--mms-visible-height", `${height}px`);
      }
      return;
    }

    // Kein nennenswerter Ueberhang mehr: Vorgabe testweise loesen und pruefen,
    // ob es ohne sie passt — sonst bliebe die Flaeche fuer immer verkuerzt.
    if (hasOverride) {
      const merk = this.wrap.style.height;
      this.wrap.style.removeProperty("height");
      this.wrap.removeClass("mms-wrap-fixed");
      if (this.wrap.getBoundingClientRect().bottom - bottom > KEYBOARD_OVERHANG) {
        this.wrap.style.height = merk;
        this.wrap.addClass("mms-wrap-fixed");
      } else {
        this.wrap.style.removeProperty("--mms-visible-height");
      }
    }
  }

  /**
   * Solange getippt wird, alle 250 ms nachsehen und geradeziehen.
   *
   * Android meldet Layout-Aenderungen verzoegert und teils mehrfach; ein
   * einzelnes Ereignis reicht nicht. Der Waechter laeuft nur waehrend der
   * Eingabe und haelt zusaetzlich den bearbeiteten Knoten im Bild.
   */
  private startCanvasGuard(): void {
    this.stopCanvasGuard();
    this.canvasGuard = window.setInterval(() => {
      this.resetStrayScroll();
      this.fitCanvasToViewport();
      this.ensureSomethingVisible();
    }, 250);
  }

  private stopCanvasGuard(): void {
    if (this.canvasGuard !== null) {
      window.clearInterval(this.canvasGuard);
      this.canvasGuard = null;
    }
  }

  /**
   * Notnagel: Ist von der Karte nichts mehr zu sehen, wird sie in den
   * verbliebenen Streifen eingepasst — lieber klein als gar nicht.
   */
  private ensureSomethingVisible(): void {
    const rect = this.wrap.getBoundingClientRect();
    if (rect.height < 60) return;
    const sichtbar = [...this.scene.boxes.values()].some((b) => {
      const s = this.toScreen(b.x, b.y);
      return s.x > -40 && s.x < rect.width + 40 && s.y > -40 && s.y < rect.height + 40;
    });
    if (sichtbar) return;
    const next = fitCamera(sceneBounds(this.scene), rect.width, rect.height, 40, 1.2);
    this.tx = next.tx;
    this.ty = next.ty;
    this.k = next.k;
    this.applyTransform();
  }

  /** Vom System verursachtes Verrutschen der Zeichenflaeche zuruecknehmen. */
  private resetStrayScroll(): void {
    for (const el of [this.wrap, this.containerEl, this.containerEl.children[1] as HTMLElement]) {
      if (!el) continue;
      if (el.scrollTop) el.scrollTop = 0;
      if (el.scrollLeft) el.scrollLeft = 0;
    }
  }

  /* ---------------------------------------------------------------- */
  /* Zeichnen                                                         */
  /* ---------------------------------------------------------------- */

  private render(): void {
    this.scene = renderScene(this.layers, this.doc, this.measurer, {
      selected: this.selected,
      dropTargetId: this.dropTargetId,
      linkSourceId: this.linkSourceId,
      // Am Rechner tritt der Editor an die Stelle des Knotens; auf dem Handy
      // sitzt er oben, deshalb bleibt der Knoten sichtbar und wird markiert.
      hiddenId: this.touchMode ? null : this.editingId,
      editingId: this.editingId,
      touch: this.touchMode,
      hideFromNote: this.plugin.settings.hideNoteBubbles,
    });
    this.applyTransform();
    this.updateFoldButton();
    this.syncBtn?.toggleClass("is-active", !!this.doc.sync);
    this.motion();
    this.updateSourceSoon();
  }

  /**
   * Motion (since 1.34.0; grow/travel since 1.35.0). The scene is rebuilt on every draw,
   * so this compares each draw with the one before. What is new grows out of the bubble
   * above it; what is gone travels back into it (the reverse); what moved glides to its
   * new place and its branch bends along — not while the mouse or a finger drags. Redrawn in mid-motion, it carries
   * on where it was (negative delay). Only the screen: nothing is stored, the file
   * never changes. Off when the device asks for less motion.
   */
  private motion(): void {
    const path = this.file?.path ?? null;
    if (path !== this.shownPath) {
      // Another note: it simply appears.
      this.shownPath = path;
      this.shown = null;
      this.born.clear();
      this.gone.clear();
      this.moves.clear();
    }
    const now = performance.now();
    const cur = new Map<string, Shown>();
    for (const [layer, node] of [[this.layers.branches, false], [this.layers.nodes, true]] as const) {
      for (const el of Array.from(layer.children) as SVGElement[]) {
        const id = el.dataset.id;
        if (!id || !el.classList.contains(node ? "mms-node" : "mms-branch")) continue;
        cur.set((node ? "n" : "b") + id, {
          el,
          node,
          layer,
          at: el.getAttribute(node ? "transform" : "d") ?? "",
          parent: this.scene.boxes.get(id)?.node.parent ?? null,
        });
      }
    }
    // Switched off: only remember what is on screen, so the first change after switching on moves.
    const calm = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (this.motionOff || !this.plugin.settings.animations || calm || typeof this.viewport.animate !== "function") {
      this.shown = cur;
      this.born.clear();
      this.gone.clear();
      this.moves.clear();
      return;
    }
    /** Middle of a bubble as it is drawn now. */
    const spot = (id: string): Spot | null => {
      const b = this.scene.boxes.get(id);
      return b ? { x: b.x, y: b.y } : null;
    };
    const prev = this.shown;
    if (prev) {
      // A bubble being renamed is not drawn (the text field takes its place) —
      // it is neither gone now nor new when it comes back.
      const edit = "n" + this.editingId;
      const hidden = prev.get(edit);
      if (hidden && !cur.has(edit)) cur.set(edit, hidden);
      const moved: Array<[string, { from: string; to: string; t0: number }]> = [];
      for (const [key, c] of cur) {
        const p = prev.get(key);
        if (!p) {
          if (this.born.has(key)) continue;
          // New: it grows out of the nearest bubble above it that was already there (a new
          // sub-branch out of its parent, an unfolded branch out of the bubble that was unfolded).
          // Only the bubble itself new — its branch stood there while its text was typed: it pops in place.
          let from: Spot | null = null;
          if (!(c.node && prev.has("b" + key.slice(1))))
            for (let a = c.parent; a && !from; a = this.scene.boxes.get(a)?.node.parent ?? null)
              if (prev.has("n" + a)) from = spot(a);
          this.born.set(key, { t0: now, from });
        } else if (p.at !== c.at && !this.held) moved.push([key, { from: p.at, to: c.at, t0: now }]);
      }
      // A huge map jumps instead of stuttering.
      if (moved.length <= MOTION_MAX) for (const [key, m] of moved) this.moves.set(key, m);
      for (const [key, p] of prev) {
        if (cur.has(key)) continue;
        // Gone (folded away, deleted, hidden): it travels back into the nearest bubble above it that is still there.
        let to: Spot | null = null;
        for (let a = p.parent; a && !to; a = prev.get("n" + a)?.parent ?? prev.get("b" + a)?.parent ?? null)
          if (cur.has("n" + a)) to = spot(a);
        this.gone.set(key, { ...p, t0: now, to });
      }
      if (this.born.size + this.gone.size > MOTION_MAX) {
        this.born.clear();
        this.gone.clear();
      }
    }
    /** Everything scaled by `k` around the middle of a bubble: k = 0 sits inside that bubble, k = 1 is the real place. */
    const around = (s: Spot, k: number): string =>
      "translate(" + s.x + "px," + s.y + "px) scale(" + k + ") translate(" + -s.x + "px," + -s.y + "px)";
    for (const [key, c] of cur) {
      if (!c.el.isConnected) continue;
      const b = this.born.get(key);
      const m = this.moves.get(key);
      const at = c.node ? cssPlace(c.at) : "";
      if (b) {
        if (now - b.t0 >= MOTION_MS) this.born.delete(key);
        else if (b.from)
          c.el.animate(
            [
              { transform: (around(b.from, 0.02) + " " + at).trim(), opacity: 0 },
              { opacity: 1, offset: 0.3 },
              { transform: (around(b.from, 1) + " " + at).trim(), opacity: 1 },
            ],
            { duration: MOTION_MS, delay: b.t0 - now, easing: GROW_EASE }
          );
        else
          c.el.animate(
            c.node
              ? [{ transform: at + " scale(0.5)", opacity: 0 }, { transform: at + " scale(1)", opacity: 1 }]
              : [{ opacity: 0 }, { opacity: 1 }],
            { duration: MOTION_MS, delay: b.t0 - now, easing: c.node ? "cubic-bezier(.2, 1.5, .4, 1)" : "ease-out" }
          );
      } else if (m) {
        if (m.to !== c.at || now - m.t0 >= GLIDE_MS) this.moves.delete(key);
        else
          c.el.animate(
            c.node
              ? [{ transform: cssPlace(m.from) }, { transform: at }]
              : CAN_BEND
                ? [{ d: 'path("' + m.from + '")' }, { d: 'path("' + m.to + '")' }]
                : [{ opacity: 0 }, { opacity: 0, offset: 0.6 }, { opacity: 1 }],
            { duration: GLIDE_MS, delay: m.t0 - now, easing: GLIDE_EASE }
          );
      }
    }
    for (const [key, g] of this.gone) {
      if (now - g.t0 >= MOTION_MS || cur.has(key)) {
        this.gone.delete(key);
        continue;
      }
      // A shadow of what was there: not clickable, not found by the map's own lookups.
      g.el.removeAttribute("data-id");
      g.el.addClass("mms-no-pointer");
      g.layer.appendChild(g.el);
      const at = g.node ? cssPlace(g.at) : "";
      const el = g.el;
      el.animate(
        g.to
          ? [
              { transform: (around(g.to, 1) + " " + at).trim(), opacity: 1 },
              { opacity: 1, offset: 0.7 },
              { transform: (around(g.to, 0.02) + " " + at).trim(), opacity: 0 },
            ]
          : g.node
            ? [{ transform: at + " scale(1)", opacity: 1 }, { transform: at + " scale(0.5)", opacity: 0 }]
            : [{ opacity: 1 }, { opacity: 0 }],
        { duration: MOTION_MS, delay: g.t0 - now, easing: g.to ? SHRINK_EASE : "ease-in", fill: "forwards" }
      ).onfinish = () => el.remove();
    }
    this.shown = cur;
  }

  /**
   * Fit and the zoom buttons: the whole picture glides from the view it had
   * (`from`) to the new one. Wheel, pinch and panning stay direct. Not when
   * another note opens.
   */
  private glideView(from: string | null): void {
    const to = this.viewport.getAttribute("transform");
    const path = this.file?.path ?? null;
    const sameNote = path === this.camPath;
    this.camPath = path;
    const calm = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (!sameNote || !from || !to || from === to || this.motionOff || !this.plugin.settings.animations || calm || typeof this.viewport.animate !== "function") return;
    this.camGlide?.cancel();
    this.camGlide = this.viewport.animate([{ transform: cssPlace(from) }, { transform: cssPlace(to) }], {
      duration: GLIDE_MS,
      easing: GLIDE_EASE,
    });
  }

  /* ---------------------------------------------------------------- */
  /* Interaktion                                                      */
  /* ---------------------------------------------------------------- */

  private nodeIdFromEvent(ev: Event): string | null {
    const target = ev.target as Element | null;
    const g = target?.closest?.(".mms-node") as HTMLElement | null;
    return g?.dataset?.id ?? null;
  }

  /** Was liegt unter Finger/Zeiger? Beantwortet die Frage der Gestenerkennung. */
  private hitInfoFor(ev: PointerLike): HitInfo {
    const el = (ev.target ?? null) as Element | null;
    const haken = el?.closest?.("[data-check]") as HTMLElement | null;
    if (haken?.dataset.check) return { kind: "check", id: haken.dataset.check };
    const link = el?.closest?.("[data-link]") as HTMLElement | null;
    if (link?.dataset.link) return { kind: "link", id: link.dataset.link };
    const quergriff = el?.closest?.("[data-linkhandle]") as HTMLElement | null;
    if (quergriff?.dataset.linkhandle)
      return { kind: "linkhandle", id: quergriff.dataset.linkhandle };
    const note = el?.closest?.("[data-note]") as HTMLElement | null;
    if (note?.dataset.note) return { kind: "note", id: note.dataset.note };
    const collapse = el?.closest?.("[data-collapse]") as HTMLElement | null;
    if (collapse?.dataset.collapse) return { kind: "collapse", id: collapse.dataset.collapse };
    const handle = el?.closest?.("[data-handle]") as HTMLElement | null;
    if (handle?.dataset.handle) return { kind: "handle", id: handle.dataset.handle };
    const node = el?.closest?.(".mms-node") as HTMLElement | null;
    // ⚠️ Den Link HIER merken: ab dem Aufsetzen hält die Fläche den Zeiger
    // fest (`setPointerCapture`), beim Loslassen zeigt `ev.target` aufs SVG.
    if (node?.dataset.id)
      return { kind: "node", id: node.dataset.id, href: (el?.closest?.("[data-href]") as HTMLElement | null)?.dataset.href };
    const ast = el?.closest?.("[data-branch]") as HTMLElement | null;
    if (ast?.dataset.branch) return { kind: "branch", id: ast.dataset.branch };
    const cross = el?.closest?.(".mms-crosslink") as HTMLElement | null;
    if (cross?.dataset.from && cross.dataset.to) {
      return { kind: "crosslink", from: cross.dataset.from, to: cross.dataset.to };
    }
    return { kind: "background" };
  }

  private registerInteractions(): void {
    // Obsidians registerDomEvent ist auf HTMLElement typisiert; das SVG verhaelt
    // sich zur Laufzeit identisch.
    const host = this.svg as unknown as HTMLElement;
    // Motion: while the mouse or a finger is down on the map, bubbles follow it directly (no gliding);
    // a touch or the wheel also stops a running glide of the picture.
    this.registerDomEvent(host, "pointerdown", () => { this.held = true; this.camGlide?.cancel(); }, { capture: true });
    this.registerDomEvent(host, "wheel", () => this.camGlide?.cancel(), { capture: true, passive: true });
    for (const e of ["pointerup", "pointercancel"] as const)
      this.registerDomEvent(window, e, () => window.setTimeout(() => (this.held = false)), { capture: true });

    this.gestures = new GestureController({
      hitTest: (ev) => this.hitInfoFor(ev),
      onTap: (hit, ev) => this.handleTap(hit, ev),
      onDoubleTap: (hit, ev) => this.handleDoubleTap(hit, ev),
      onLongPress: (hit, ev) => this.handleLongPress(hit, ev),
      onDragStart: (hit, ev) => this.handleDragStart(hit, ev),
      onDragMove: (hit, dx, dy, ev) => this.handleDragMove(hit, dx, dy, ev),
      onDragEnd: (hit, ev) => this.handleDragEnd(hit, ev),
      onPinch: (scale, cx, cy, dx, dy) => this.handlePinch(scale, cx, cy, dx, dy),
      onPinchStart: (cx, cy) => {
        this.overlay.textContent = "";
        this.dropTargetId = null;
        // Kamerastand einfrieren — alle Zoom-Meldungen beziehen sich hierauf.
        this.pinchBase = { tx: this.tx, ty: this.ty, k: this.k, cx, cy };
      },
      onPinchEnd: () => {
        this.pinchBase = null;
      },
    });

    const toPointer = (ev: PointerEvent): PointerLike => ({
      pointerId: ev.pointerId,
      clientX: ev.clientX,
      clientY: ev.clientY,
      pointerType: ev.pointerType,
      button: ev.button,
      shiftKey: ev.shiftKey,
      altKey: ev.altKey,
      ctrlKey: ev.ctrlKey,
      metaKey: ev.metaKey,
      target: ev.target,
    });

    this.registerDomEvent(host, "pointerdown", (ev: PointerEvent) => {
      if (ev.button === 2) return; // Rechtsklick oeffnet das Kontextmenue
      this.touchMode = ev.pointerType === "touch" || ev.pointerType === "pen";
      this.lastPointer = { x: ev.clientX, y: ev.clientY };

      // ⚠️ Ein offenes Eingabefeld zuerst schließen — und zwar VOR
      // `preventDefault()`. Sonst behält das Textfeld den Fokus, es gibt kein
      // `blur`, und ein Klick daneben beendet die Eingabe nicht (gemeldet
      // 12.08.2026). Leer gebliebene, frisch angelegte Zweige verschwinden
      // dabei wieder.
      if (this.editor && this.editingId) this.closeEditor(true);
      // Pointer festhalten: ab hier gehen ALLE Folge-Ereignisse an uns, nicht an
      // Obsidians Workspace — das ist der Kern der Android-Tauglichkeit.
      try {
        this.svg.setPointerCapture(ev.pointerId);
      } catch {
        /* aeltere Umgebungen ohne Capture — Bubbling greift weiterhin */
      }
      ev.preventDefault();
      this.gestures.down(toPointer(ev));
      if (!this.editingId) this.svg.focus();
    });

    // Bewusst am SVG (nicht an window): mit Pointer-Capture landen die
    // Ereignisse hier, und Obsidian sieht sie gar nicht erst.
    this.registerDomEvent(host, "pointermove", (ev: PointerEvent) => {
      this.lastPointer = { x: ev.clientX, y: ev.clientY };
      this.gestures.move(toPointer(ev));
    });
    const finish = (ev: PointerEvent) => {
      this.lastPointer = { x: ev.clientX, y: ev.clientY };
      try {
        this.svg.releasePointerCapture(ev.pointerId);
      } catch {
        /* egal */
      }
      this.gestures.up(toPointer(ev));
    };
    this.registerDomEvent(host, "pointerup", finish);
    this.registerDomEvent(host, "pointercancel", (ev: PointerEvent) =>
      this.gestures.cancel(toPointer(ev))
    );
    // Sicherheitsnetz: geht ein Zeiger ausserhalb verloren, nicht haengenbleiben.
    this.registerDomEvent(window, "pointerup", (ev: PointerEvent) => {
      if (this.gestures.activePointers) this.gestures.up(toPointer(ev));
    });

    /* --- Obsidians eigene Wischgesten abschirmen (Android) ---
       Auf dem Handy deutet Obsidian Wischen als „Seitenleiste öffnen" bzw.
       „Notiz wechseln". Diese Listener hängen weiter oben im Baum, also
       stoppen wir die Touch-Ereignisse hier — die Zeichenfläche hat sie
       über die Pointer-Ereignisse oben bereits vollständig verarbeitet. */
    if (this.plugin.settings.blockObsidianSwipes) {
      const swallow = (ev: TouchEvent) => {
        // Eingabefelder ausnehmen: Das System braucht die Berührungen selbst,
        // sonst gibt es weder Textcursor noch Stift-Handschrifterkennung.
        const target = ev.target as HTMLElement | null;
        if (target?.closest?.("textarea, input, select, button, .mms-toolbar")) return;
        ev.stopPropagation();
        if (ev.cancelable) ev.preventDefault();
      };
      for (const type of ["touchstart", "touchmove", "touchend", "touchcancel"] as const) {
        this.registerDomEvent(this.wrap, type, swallow, {
          passive: false,
          capture: true,
        });
      }
    }

    this.registerDomEvent(host, "wheel", (ev: WheelEvent) => this.onWheel(ev), {
      passive: false,
    });
    this.registerDomEvent(host, "contextmenu", (ev: MouseEvent) => this.onContextMenu(ev));
    this.registerDomEvent(host, "keydown", (ev: KeyboardEvent) => this.onKeyDown(ev));

    /* --- Bildschirmtastatur (Android) --- */
    const vv = window.visualViewport;
    if (vv) {
      const onVv = () => this.onViewportChange();
      vv.addEventListener("resize", onVv);
      vv.addEventListener("scroll", onVv);
      this.register(() => {
        vv.removeEventListener("resize", onVv);
        vv.removeEventListener("scroll", onVv);
      });
    }
    // Das System scrollt fokussierte Felder in den Blick und schiebt dabei die
    // Zeichenfläche weg — das nehmen wir sofort zurück.
    for (const el of [this.wrap, this.containerEl.children[1] as HTMLElement]) {
      if (el) this.registerDomEvent(el, "scroll", () => this.resetStrayScroll());
    }
    this.registerDomEvent(window, "resize", () => this.onViewportChange());
  }

  /* --- Gesten-Rueckmeldungen ---------------------------------------- */

  private handleTap(hit: HitInfo, ev: PointerLike): void {
    if (hit.kind === "check" && hit.id) {
      const id = hit.id;
      this.commit(t("Aufgabe abgehakt / wieder offen"), () => {
        const n = findNode(this.doc, id);
        if (n && n.check !== undefined) n.check = !n.check;
      });
      return;
    }

    if (hit.kind === "link" && hit.id) {
      void this.openLinkedNote(hit.id);
      return;
    }

    if (hit.kind === "note" && hit.id) {
      this.promptNote(hit.id);
      return;
    }

    if (hit.kind === "linkhandle") {
      this.setStatus(t("⇢ ziehen, nicht tippen: auf eine andere Blase ziehen = Querverbindung."));
      return;
    }

    if (hit.kind === "branch" && hit.id) {
      const n = findNode(this.doc, hit.id);
      this.setStatus(
        n?.edgeText
          ? t("Ast: „{0}\" — Doppelklick ändert den Text, Rechtsklick gibt mehr", n.edgeText)
          : t("Doppelklick auf den Ast schreibt Text darauf")
      );
      return;
    }

    if (hit.kind === "collapse" && hit.id) {
      const id = hit.id;
      this.commit(t("Ein-/ausgeklappt"), () => {
        const n = findNode(this.doc, id);
        if (n) n.collapsed = !n.collapsed;
      });
      return;
    }

    if (hit.kind === "handle" && hit.id) {
      // Kurzes Tippen auf den Griff legt sofort einen Unterzweig an —
      // auf dem Handy die bequemste Art, einen Ast zu verlängern.
      this.addChildTo(hit.id);
      return;
    }

    if (hit.kind === "node" && hit.id) {
      if (this.linkSourceId) {
        this.finishCrossLink(hit.id);
        return;
      }
      // Link im Blasentext (seit 1.26.2): ein Tipp darauf öffnet ihn.
      if (hit.href) {
        void this.openHref(hit.href);
        return;
      }
      const additive = ev.ctrlKey || ev.metaKey || ev.shiftKey;
      if (additive) {
        if (this.selected.has(hit.id)) this.selected.delete(hit.id);
        else this.selected.add(hit.id);
      } else {
        this.selected.clear();
        this.selected.add(hit.id);
      }
      this.render();
      return;
    }

    // Hintergrund
    if (this.linkSourceId) {
      this.linkSourceId = null;
      this.setStatus(t("Querverbindung abgebrochen"));
    }
    if (this.selected.size) this.selected.clear();
    this.render();
  }

  private handleDoubleTap(hit: HitInfo, ev: PointerLike): void {
    if (hit.kind === "branch" && hit.id) {
      this.promptEdgeText(hit.id);
      return;
    }
    if (hit.kind === "node" && hit.id) {
      this.beginEdit(hit.id, false);
      return;
    }
    if (hit.kind === "crosslink" && hit.from && hit.to) {
      this.promptCrossLinkLabel(hit.from, hit.to);
      return;
    }
    if (hit.kind !== "background") return;
    // Leere Flaeche -> neuer Hauptzweig genau dort
    const p = this.toWorld(ev.clientX, ev.clientY);
    const root = rootNode(this.doc);
    let created: MindNode | null = null;
    this.commit(t("Neuer Hauptzweig"), () => {
      created = addChild(this.doc, root.id, "", p.x, p.y);
      created.color = BRANCH_COLORS[childrenOf(this.doc, root.id).length % BRANCH_COLORS.length];
      this.doc.layout = "free";
    });
    if (created) {
      const node = created as MindNode;
      this.selected.clear();
      this.selected.add(node.id);
      this.beginEdit(node.id, true);
    }
  }

  /** Langes Druecken ersetzt auf dem Touchscreen den Rechtsklick. */
  private handleLongPress(hit: HitInfo, ev: PointerLike): void {
    if (hit.kind === "crosslink" && hit.from && hit.to) {
      this.openCrossLinkMenu(hit.from, hit.to, ev.clientX, ev.clientY);
      return;
    }
    if (hit.kind === "node" && hit.id && !this.selected.has(hit.id)) {
      this.selected.clear();
      this.selected.add(hit.id);
      this.render();
    }
    this.openMenuAt(hit.kind === "node" ? (hit.id ?? null) : null, ev.clientX, ev.clientY);
  }

  /** Rahmenauswahl an/aus. Der Knopf zeigt den Zustand. */
  private toggleMarquee(): void {
    this.marqueeMode = !this.marqueeMode;
    this.zeigeRahmenZustand();
    this.setStatus(
      this.marqueeMode
        ? t("Auswahl-Rahmen an — über die Blasen ziehen. Nochmal tippen beendet ihn.")
        : t("Auswahl-Rahmen aus — Ziehen schiebt wieder die Karte.")
    );
  }

  /**
   * Zieht gerade ein Rahmen?
   *
   * Drei Wege, weil drei Situationen: der Knopf (Handy und Rechner),
   * **Alt** gedrückt halten (Rechner, ohne umzuschalten) und Umschalt als
   * zweite Möglichkeit für Tastaturen, auf denen Alt belegt ist.
   */
  private rahmenAktiv(ev: PointerLike): boolean {
    return this.marqueeMode || this.altGedrueckt || !!ev.altKey || !!ev.shiftKey;
  }

  /**
   * Alt-Taste mitverfolgen — solange sie gedrückt ist, gilt der Rahmen und der
   * Zeiger wird zum Kreuz.
   *
   * ⚠️ Ohne sichtbare Rückmeldung wüsste niemand, dass das Ziehen gerade eine
   * andere Bedeutung hat. Deshalb leuchtet der Knopf mit und die Fläche
   * bekommt den Kreuz-Zeiger.
   */
  private altGedrueckt = false;

  private beobachteAltTaste(): void {
    const setze = (an: boolean) => {
      if (this.altGedrueckt === an) return;
      this.altGedrueckt = an;
      this.zeigeRahmenZustand();
    };
    this.registerDomEvent(window, "keydown", (e: KeyboardEvent) => {
      if (e.key === "Alt" || e.altKey) setze(true);
    });
    this.registerDomEvent(window, "keyup", (e: KeyboardEvent) => {
      if (e.key === "Alt" || !e.altKey) setze(false);
    });
    // Wechselt das Fenster, während Alt gedrückt ist, käme kein `keyup` mehr.
    this.registerDomEvent(window, "blur", () => setze(false));
  }

  /** Knopf und Zeiger auf den aktuellen Zustand bringen. */
  private zeigeRahmenZustand(): void {
    const an = this.marqueeMode || this.altGedrueckt;
    this.marqueeBtn?.toggleClass("is-active", an);
    this.wrap?.toggleClass("is-marquee", an);
  }

  private zeichneRahmen(a: { x: number; y: number }, b: { x: number; y: number }): void {
    this.overlay.textContent = "";
    this.overlay.appendChild(
      svgEl("rect", {
        x: Math.min(a.x, b.x),
        y: Math.min(a.y, b.y),
        width: Math.abs(b.x - a.x),
        height: Math.abs(b.y - a.y),
        class: "mms-marquee",
      })
    );
  }

  /**
   * Alles auswählen, was der Rahmen berührt.
   *
   * ⚠️ Berührt reicht — nicht „ganz enthalten". Wer einen Rahmen zieht, will
   * die angeschnittenen Blasen mithaben; ein Rahmen, der eine grosse Blase nur
   * zur Hälfte fasst, würde sie sonst überraschend auslassen.
   */
  private waehleImRahmen(a: { x: number; y: number }, b: { x: number; y: number }): void {
    const links = Math.min(a.x, b.x);
    const rechts = Math.max(a.x, b.x);
    const oben = Math.min(a.y, b.y);
    const unten = Math.max(a.y, b.y);
    this.selected.clear();
    for (const box of this.scene.boxes.values()) {
      const bl = box.x - box.w / 2;
      const br = box.x + box.w / 2;
      const bo = box.y - box.h / 2;
      const bu = box.y + box.h / 2;
      if (br >= links && bl <= rechts && bu >= oben && bo <= unten) this.selected.add(box.node.id);
    }
    this.render();
    this.setStatus(
      this.selected.size
        ? t("{0} Blase(n) ausgewählt — Farbe, Größe, Löschen und Kopieren gelten für alle", this.selected.size)
        : t("Nichts im Rahmen")
    );
  }

  private handleDragStart(hit: HitInfo, ev: PointerLike): void {
    if (hit.kind === "node" && hit.id && !this.selected.has(hit.id)) {
      this.selected.clear();
      this.selected.add(hit.id);
      this.render();
    }
    if (hit.kind === "background" && this.rahmenAktiv(ev)) {
      this.marqueeStart = this.toWorld(ev.clientX, ev.clientY);
      this.overlay.textContent = "";
      return;
    }

    // ⚠️ Hier NICHT neu zeichnen. `render()` baut die Knotenebene neu auf —
    // das Element, auf dem die Geste begonnen hat, ist danach aus dem Dokument
    // entfernt. Die Zieh-Vorschau in der Overlay-Ebene reicht als Rückmeldung
    // vollkommen aus.
    if (hit.kind === "handle" || hit.kind === "linkhandle") this.overlay.textContent = "";
  }

  private handleDragMove(hit: HitInfo, dx: number, dy: number, ev: PointerLike): void {
    if (hit.kind === "background" && this.marqueeStart) {
      this.zeichneRahmen(this.marqueeStart, this.toWorld(ev.clientX, ev.clientY));
      return;
    }

    if (hit.kind === "background" || hit.kind === "collapse") {
      this.tx += dx;
      this.ty += dy;
      this.applyTransform();
      return;
    }

    if (hit.kind === "node" && hit.id) {
      const ids = this.selected.has(hit.id) ? Array.from(this.selected) : [hit.id];
      const roots = ids.filter((id) => !ids.some((o) => o !== id && isAncestor(this.doc, o, id)));
      for (const id of roots) moveSubtree(this.doc, id, dx / this.k, dy / this.k);
      this.dropTargetId = this.hitTestNode(ev.clientX, ev.clientY, ids);
      this.render();
      return;
    }

    if ((hit.kind === "handle" || hit.kind === "linkhandle") && hit.id) {
      const from = this.scene.boxes.get(hit.id);
      if (!from) return;
      const p = this.toWorld(ev.clientX, ev.clientY);
      const over = this.hitTestNode(ev.clientX, ev.clientY, [hit.id]);
      this.overlay.textContent = "";
      this.overlay.appendChild(
        svgEl("line", { x1: from.x, y1: from.y, x2: p.x, y2: p.y, class: "mms-ghost-line" })
      );
      this.overlay.appendChild(
        svgEl("circle", { cx: p.x, cy: p.y, r: this.touchMode ? 11 : 7, class: "mms-ghost-dot" })
      );
      if (this.dropTargetId !== over) {
        this.dropTargetId = over;
        this.render();
        // Das Rendern leert die Overlay-Ebene — Vorschau erneut zeichnen.
        this.overlay.appendChild(
          svgEl("line", { x1: from.x, y1: from.y, x2: p.x, y2: p.y, class: "mms-ghost-line" })
        );
        this.overlay.appendChild(
          svgEl("circle", { cx: p.x, cy: p.y, r: this.touchMode ? 11 : 7, class: "mms-ghost-dot" })
        );
      }
    }
  }

  private handleDragEnd(hit: HitInfo, ev: PointerLike): void {
    this.overlay.textContent = "";
    this.linkSourceId = null;

    if (this.marqueeStart) {
      const start = this.marqueeStart;
      this.marqueeStart = null;
      this.waehleImRahmen(start, this.toWorld(ev.clientX, ev.clientY));
      return;
    }

    if (hit.kind === "node" && hit.id) {
      const target = this.dropTargetId;
      this.dropTargetId = null;
      const movedIds = this.selected.has(hit.id) ? Array.from(this.selected) : [hit.id];

      if (target) {
        const before = cloneDoc(this.doc);
        this.undoStack.push(before);
        this.redoStack = [];
        let changed = 0;
        for (const id of movedIds) {
          if (reparent(this.doc, id, target)) changed++;
        }
        if (changed) {
          this.doc.layout = "free";
          sanitize(this.doc);
          this.render();
          this.setStatus(t("{0} Ast/Äste umgehängt", changed));
          this.saveDebounced();
        } else {
          this.undoStack.pop();
          this.render();
        }
        return;
      }

      // Wurde ein Ast mit fester Seite auf die andere Seite gezogen, folgt die
      // Einstellung der Tat — sonst zeigten die Griffe in die falsche Richtung.
      for (const movedId of movedIds) {
        const n = findNode(this.doc, movedId);
        if (!n?.side || n.parent === null) continue;
        const parent = findNode(this.doc, n.parent);
        const axis = parent ? parent.x : rootNode(this.doc).x;
        const nowRight = n.x >= axis;
        if ((n.side === "right") !== nowRight) n.side = nowRight ? "right" : "left";
      }

      this.doc.layout = "free";
      this.render();
      this.setStatus(t("Ast verschoben"));
      this.saveDebounced();
      return;
    }

    // Der Quer-Griff macht NUR Querverbindungen — nie einen neuen Zweig.
    if (hit.kind === "linkhandle" && hit.id) {
      const quelle = hit.id;
      const ziel = this.hitTestNode(ev.clientX, ev.clientY, [quelle]);
      this.dropTargetId = null;
      if (!ziel) {
        this.render();
        this.setStatus(t("Querverbindung: auf eine andere Blase ziehen und dort loslassen."));
        return;
      }
      const schon = this.doc.links.some(
        (l) => (l.from === quelle && l.to === ziel) || (l.from === ziel && l.to === quelle)
      );
      if (schon) {
        this.render();
        this.setStatus(t("Diese Querverbindung gibt es schon."));
        return;
      }
      this.commit(t("Querverbindung angelegt"), () => {
        this.doc.links.push({ from: quelle, to: ziel });
      });
      this.setStatus(t("Querverbindung angelegt — Doppelklick darauf beschriftet sie"));
      return;
    }

    if (hit.kind === "handle" && hit.id) {
      const handleId = hit.id;
      const parent = findNode(this.doc, handleId);
      if (!parent) return;
      const p = this.toWorld(ev.clientX, ev.clientY);
      const dropOn = this.hitTestNode(ev.clientX, ev.clientY, [handleId]);
      this.dropTargetId = null;
      let created: MindNode | null = null;
      this.commit(dropOn ? t("Querverbindung angelegt") : t("Neuer Zweig"), () => {
        if (parent.collapsed) parent.collapsed = false;
        if (dropOn && dropOn !== handleId) {
          const exists = this.doc.links.some(
            (l) =>
              (l.from === handleId && l.to === dropOn) || (l.from === dropOn && l.to === handleId)
          );
          if (!exists) this.doc.links.push({ from: handleId, to: dropOn });
          return;
        }
        created = addChild(this.doc, parent.id, "", p.x, p.y);
        this.alsText(created);
        this.doc.layout = "free";
      });
      if (created) {
        const node = created as MindNode;
        this.selected.clear();
        this.selected.add(node.id);
        this.beginEdit(node.id, true);
      }
    }
  }

  /**
   * Zwei Finger: gleichzeitig zoomen und schieben.
   *
   * Gerechnet wird immer gegen den Kamerastand beim Aufsetzen der Finger
   * (`pinchBase`), nie gegen den letzten Zwischenstand — sonst summieren sich
   * Rundungsfehler zu spuerbarem Driften auf.
   */
  private handlePinch(scale: number, _cx: number, _cy: number, dx: number, dy: number): void {
    const base = this.pinchBase;
    if (!base) return;
    const rect = this.svg.getBoundingClientRect();
    const next = pinchCamera(
      base,
      scale,
      base.cx - rect.left,
      base.cy - rect.top,
      dx,
      dy
    );
    this.tx = next.tx;
    this.ty = next.ty;
    this.k = next.k;
    this.applyTransform();
  }

  /** Welcher sichtbare Knoten liegt unter dem Zeiger? (`skip` = gerade gezogene) */
  private hitTestNode(clientX: number, clientY: number, skip: string[]): string | null {
    const p = this.toWorld(clientX, clientY);
    const skipSet = new Set(skip);
    // Nachfahren der gezogenen Knoten sind ebenfalls tabu.
    for (const id of skip) for (const d of descendantsOf(this.doc, id)) skipSet.add(d.id);
    let best: NodeBox | null = null;
    for (const box of this.scene.boxes.values()) {
      if (skipSet.has(box.node.id)) continue;
      if (
        p.x >= box.x - box.w / 2 &&
        p.x <= box.x + box.w / 2 &&
        p.y >= box.y - box.h / 2 &&
        p.y <= box.y + box.h / 2
      ) {
        if (!best || box.depth > best.depth) best = box;
      }
    }
    return best?.node.id ?? null;
  }

  private onWheel(ev: WheelEvent): void {
    ev.preventDefault();
    if (ev.shiftKey) {
      this.tx -= ev.deltaY;
      this.applyTransform();
      return;
    }
    const rect = this.svg.getBoundingClientRect();
    const next = zoomAt(
      { tx: this.tx, ty: this.ty, k: this.k },
      Math.exp(-ev.deltaY * 0.0016),
      ev.clientX - rect.left,
      ev.clientY - rect.top
    );
    this.tx = next.tx;
    this.ty = next.ty;
    this.k = next.k;
    this.applyTransform();
  }

  private onContextMenu(ev: MouseEvent): void {
    ev.preventDefault();
    const cross = (ev.target as Element | null)?.closest?.(".mms-crosslink") as HTMLElement | null;
    if (cross?.dataset.from && cross.dataset.to) {
      this.openCrossLinkMenu(cross.dataset.from, cross.dataset.to, ev.clientX, ev.clientY);
      return;
    }
    // ⚠️ Der Ast bekommt sein EIGENES Menü. Über das Knotenmenü war nie
    // eindeutig, welcher Ast gemeint ist — ein Knoten hat einen nach oben und
    // beliebig viele nach unten (Ansage 29.08.2026). Erst nach den Knoten
    // prüfen, damit eine Blase Vorrang behält.
    const ast = (ev.target as Element | null)?.closest?.("[data-branch]") as HTMLElement | null;
    if (ast?.dataset.branch && !this.nodeIdFromEvent(ev)) {
      this.openBranchMenu(ast.dataset.branch, ev.clientX, ev.clientY);
      return;
    }
    this.openMenuAt(this.nodeIdFromEvent(ev), ev.clientX, ev.clientY);
  }

  /**
   * Menü für EINEN Ast — die Verbindung zwischen zwei Blasen.
   *
   * Der Ast gehört technisch zum Kind (ein Knoten hat genau einen Ast nach
   * oben). Im Menü steht trotzdem, welche zwei Blasen gemeint sind — sonst
   * rät man.
   */
  private openBranchMenu(childId: string, x: number, y: number): void {
    const kind = findNode(this.doc, childId);
    if (!kind || kind.parent === null) return;
    const eltern = findNode(this.doc, kind.parent);
    if (!eltern) return;

    const menu = new Menu();
    menu.addItem((i) =>
      i.setTitle(`✒️ ${displayText(eltern)} → ${displayText(kind)}`).setDisabled(true)
    );
    menu.addSeparator();
    menu.addItem((i) =>
      i
        .setTitle(kind.edgeText ? t("✏️ Text ändern: „{0}“", kind.edgeText) : t("✏️ Text auf diesen Ast schreiben …"))
        .setIcon("pen-line")
        .onClick(() => this.promptEdgeText(childId))
    );
    if (kind.edgeText) {
      menu.addItem((i) =>
        i
          .setTitle(t("✖️ Text entfernen"))
          .setIcon("eraser")
          .onClick(() =>
            this.commit(t("Ast-Text entfernt"), () => {
              const n = findNode(this.doc, childId);
              if (n) delete n.edgeText;
            })
          )
      );
    }
    menu.addSeparator();
    menu.addItem((i) =>
      i
        .setTitle(t("✂️ Ast hier trennen (wird ein loser Zweig)"))
        .setIcon("scissors")
        .onClick(() =>
          this.commit(t("Vom Baum gelöst"), () => {
            detachNode(this.doc, childId);
            this.doc.layout = "free";
          })
        )
    );
    menu.showAtPosition({ x, y });
  }

  /** Menue fuer eine Querverbindung (den gestrichelten Pfeil). */
  private openCrossLinkMenu(from: string, to: string, x: number, y: number): void {
    const a = findNode(this.doc, from);
    const b = findNode(this.doc, to);
    const link = this.doc.links.find((l) => l.from === from && l.to === to);
    if (!a || !b || !link) return;

    const menu = new Menu();
    menu.addItem((i) =>
      i
        .setTitle(`↔️ ${displayText(a)} → ${displayText(b)}`)
        .setDisabled(true)
    );
    menu.addSeparator();
    menu.addItem((i) =>
      i
        .setTitle(link.label ? t("✏️ Text ändern: „{0}\"", link.label) : t("✏️ Text auf die Verbindung schreiben …"))
        .setIcon("pencil")
        .onClick(() => this.promptCrossLinkLabel(from, to))
    );
    if (link.label) {
      menu.addItem((i) =>
        i.setTitle(t("🧹 Text entfernen")).onClick(() =>
          this.commit(t("Verbindungstext entfernt"), () => {
            const l = this.doc.links.find((x) => x.from === from && x.to === to);
            if (l) l.label = undefined;
          })
        )
      );
    }
    menu.addItem((i) =>
      i
        .setTitle(t("🔄 Richtung umkehren"))
        .setIcon("arrow-left-right")
        .onClick(() =>
          this.commit(t("Richtung umgekehrt"), () => {
            const l = this.doc.links.find((x) => x.from === from && x.to === to);
            if (l) {
              l.from = to;
              l.to = from;
            }
          })
        )
    );
    menu.addSeparator();
    menu.addItem((i) =>
      i
        .setTitle(t("✖️ Verbindung lösen"))
        .setIcon("trash")
        .onClick(() =>
          this.commit(t("Querverbindung gelöst"), () => {
            this.doc.links = this.doc.links.filter((l) => !(l.from === from && l.to === to));
          })
        )
    );
    menu.showAtPosition({ x, y });
  }

  /** Beschriftung einer Querverbindung setzen oder aendern. */
  private promptCrossLinkLabel(from: string, to: string): void {
    const link = this.doc.links.find((l) => l.from === from && l.to === to);
    if (!link) return;
    const a = findNode(this.doc, from);
    const b = findNode(this.doc, to);
    new TextPromptModal(this.app, {
      title: t("✏️ Text auf der Verbindung"),
      description: a && b ? `${displayText(a)} → ${displayText(b)}` : undefined,
      value: link.label ?? "",
      placeholder: t("z. B. verstärkt, folgt aus, widerspricht …"),
      compact: this.touchMode,
      submitOnEnter: true,
      submitLabel: this.touchMode ? "✓" : "Übernehmen",
      onSubmit: (raw) => {
        const wert = raw.trim();
        this.commit(wert ? t("Verbindungstext gesetzt") : t("Verbindungstext entfernt"), () => {
          const l = this.doc.links.find((x) => x.from === from && x.to === to);
          if (l) l.label = wert || undefined;
        });
      },
    }).open();
  }

  /**
   * Kontextmenue an einer Bildschirmposition — von Rechtsklick (Maus) UND
   * langem Druecken (Touch) genutzt.
   */
  private openMenuAt(id: string | null, x: number, y: number): void {
    const menu = this.plain(new Menu());
    const at = { x, y };

    if (!id) {
      menu.addItem((i) =>
        i
          .setTitle(t("🌱 Loser Zweig hier (nicht verbunden)"))
          .setIcon("sprout")
          .onClick(() => this.addLooseNodeAt(x, y))
      );
      menu.addItem((i) =>
        i
          .setTitle(t("📑 Zettel hier (Sticky Note)"))
          .setIcon("sticky-note")
          .onClick(() => this.addStickyAt(x, y))
      );
      menu.addItem((i) =>
        i
          .setTitle(t("📥 Hier einfügen (als loser Zweig)"))
          .setIcon("clipboard-paste")
          .onClick(() => {
            const welt = this.toWorld(x, y);
            void this.pasteFromClipboard(null, { x: Math.round(welt.x), y: Math.round(welt.y) });
          })
      );
      menu.addItem((i) =>
        i
          .setTitle(t("＋ Neuer Hauptzweig hier (an der Wurzel)"))
          .setIcon("plus")
          .onClick(() =>
            this.handleDoubleTap(
              { kind: "background" },
              { pointerId: -1, clientX: x, clientY: y }
            )
          )
      );
      menu.addItem((i) =>
        i.setTitle(t("⤢ Alles einpassen")).setIcon("maximize").onClick(() => this.fitToView())
      );
      menu.addSeparator();
      for (const [mode, name] of LAYOUT_NAMES) {
        menu.addItem((i) =>
          i
            .setTitle(t(name))
            .setIcon(LAYOUT_ICONS[mode])
            .setChecked(this.doc.layout === mode)
            .onClick(() => this.setLayout(mode))
        );
      }
      menu.addSeparator();
      this.addDeclutterItem(menu);
      menu.showAtPosition(at);
      return;
    }

    const node = findNode(this.doc, id);
    if (!node) return;
    if (!this.selected.has(id)) {
      this.selected.clear();
      this.selected.add(id);
      this.render();
    }
    const isRoot = node.parent === null;
    const istAst = node.parent !== null || !!node.loose; // alles ausser der Wurzel

    // ⚠️ Reihenfolge (Wunsch 22.10.2026, davor 12.10.): oben, was man am
    // häufigsten braucht — lösen/verbinden, Farbe, Form, Hervorheben. Neue
    // Zweige ganz unten: die macht man mit dem ＋-Griff. Untermenüs gibt es am
    // Handy nicht — wo eine Auswahl nötig ist, öffnet der Punkt ein zweites
    // Menü an derselben Stelle. Farbe, Größe, Form und Hervorheben wirken auf
    // die ganze Auswahl (`targets`).

    const L = this.sammle(menu); // Reihenfolge/Ausblenden aus den Einstellungen

    // ── 1 · Lösen & Aussehen ──────────────────────────────────────────
    if (isLoose(node)) {
      L.add("attach", (i) =>
        i
          .setTitle(t("🔗 Mit der Wurzel verbinden"))
          .setIcon("link")
          .onClick(() => this.attachToRoot(id))
      );
      L.add("dragHint", (i) =>
        i.setTitle(t("↪ … oder auf einen Knoten ziehen")).setIcon("corner-down-right").setDisabled(true)
      );
    } else if (node.parent !== null) {
      L.add("detach", (i) =>
        i
          .setTitle(t("✂️ Vom Baum lösen (loser Zweig)"))
          .setIcon("scissors")
          .onClick(() => this.detachFromTree(id))
      );
    }
    if (istAst) L.sep("s1");
    L.add("color", (i) => {
      i.setTitle(t("🎨 Farbe")).setIcon("palette");
      // Untermenues sind nicht ueberall verfuegbar -> Klick oeffnet ein zweites
      // Menue an derselben Stelle (funktioniert auch bei Touch-Bedienung).
      i.onClick(() => {
        const sub = new Menu();
        this.addColorItems(sub, id);
        sub.showAtPosition(at);
      });
    });
    L.add("shape", (i) => {
      i.setTitle(node.shape === "box" ? t("▭ Form: eckig") : node.shape === "line" ? t("▁ Form: Linie") : t("⬭ Form: rund")).setIcon("square");
      i.onClick(() => {
        const sub = new Menu();
        this.addShapeItems(sub, id);
        sub.showAtPosition(at);
      });
    });
    if (this.plugin.settings.highlight !== "alt") {
      const voll = node.hl === "fill" || (!node.hl && isLoose(node));
      L.add("hlFill", (i) =>
        i
          .setTitle(t("✨ Hervorheben (ganz gefüllt)"))
          .setIcon("highlighter")
          .setChecked(voll)
          .onClick(() => this.setHighlight(id, "fill", !voll))
      );
      L.add("hlRing", (i) =>
        i
          .setTitle(t("🔴 Hervorheben (roter Rand)"))
          .setIcon("circle")
          .setChecked(node.hl === "ring")
          .onClick(() => this.setHighlight(id, "ring", node.hl !== "ring"))
      );
    }
    L.add("size", (i) => {
      i.setTitle(t("📏 Größe: {0}", node.size ? t(SIZE_NAMES[node.size]).replace(/^\S+\s/, "") : t("automatisch")))
        .setIcon("scaling");
      i.onClick(() => {
        const sub = new Menu();
        this.addSizeItems(sub, id);
        sub.showAtPosition(at);
      });
    });
    L.add("icon", (i) =>
      i
        .setTitle(node.icon ? t("{0} Zeichen ändern …", node.icon) : t("😊 Zeichen …"))
        .setIcon("smile")
        .onClick(() => this.openIconPicker(id))
    );
    if (!isRoot && node.parent) {
      // ⚠️ Der Elternteil MUSS im Titel stehen. „Text auf den Ast“ allein ist
      // nicht eindeutig — ein Knoten hat einen Ast nach oben und beliebig viele
      // nach unten (Ansage 29.08.2026). Der direkte Weg ist ohnehin der Ast
      // selbst: Doppelklick oder Rechtsklick darauf.
      const eltern = findNode(this.doc, node.parent);
      const woher = eltern ? displayText(eltern) : "…";
      L.add("edgeText", (i) =>
        i
          .setTitle(
            node.edgeText
              ? t("✒️ Ast von „{0}“: „{1}“", woher, node.edgeText)
              : t("✒️ Text auf den Ast von „{0}“ …", woher)
          )
          .setIcon("pen-line")
          .onClick(() => this.promptEdgeText(id))
      );
    }

    // ── 2 · Bearbeiten ────────────────────────────────────────────────
    L.sep("s2");
    L.add("rename", (i) =>
      i.setTitle(t("✏️ Umbenennen")).setIcon("pencil").onClick(() => this.beginEdit(id, false))
    );
    if (!isRoot)
      L.add("duplicate", (i) =>
        i.setTitle(t("⧉ Ast duplizieren")).setIcon("copy").onClick(() => this.duplicate(id))
      );

    // ── 3 · Zwischenablage ────────────────────────────────────────────
    L.sep("s3");
    L.add("copy", (i) =>
      i
        .setTitle(t("📋 Kopieren (mit Unterzweigen)"))
        .setIcon("copy")
        .onClick(() => void this.copySelection())
    );
    if (istAst) {
      L.add("cut", (i) =>
        i
          .setTitle(t("✂️ Ausschneiden"))
          .setIcon("scissors")
          .onClick(() => void this.cutSelection())
      );
    }
    L.add("paste", (i) =>
      i
        .setTitle(t("📥 Hier einfügen"))
        .setIcon("clipboard-paste")
        .onClick(() => void this.pasteFromClipboard(id))
    );

    // ── 4 · Anordnen ──────────────────────────────────────────────────
    L.sep("s4");
    L.add("collapse", (i) =>
      i
        .setTitle(node.collapsed ? t("▸ Ausklappen") : t("▾ Einklappen"))
        .setIcon(node.collapsed ? "chevron-right" : "chevron-down")
        .onClick(() =>
          this.commit(t("Ein-/ausgeklappt"), () => {
            const n = findNode(this.doc, id);
            if (n) n.collapsed = !n.collapsed;
          })
        )
    );
    if (!isRoot) {
      const current = node.side;
      const effective = sideOf(this.doc, node);
      L.add("left", (i) =>
        i
          .setTitle(t("◀ Nach links ausrichten"))
          .setIcon("arrow-left")
          .setChecked(current === "left")
          .onClick(() => this.setSide(id, "left"))
      );
      L.add("right", (i) =>
        i
          .setTitle(t("▶ Nach rechts ausrichten"))
          .setIcon("arrow-right")
          .setChecked(current === "right")
          .onClick(() => this.setSide(id, "right"))
      );
      L.add("sideAuto", (i) =>
        i
          .setTitle(t("↔ Seite automatisch (zurzeit {0})", effective === "right" ? t("rechts") : t("links")))
          .setIcon("arrow-left-right")
          .setChecked(!current)
          .onClick(() => this.setSide(id, undefined))
      );
    }
    L.add("tidy", (i) =>
      i.setTitle(t("🧹 Aufräumen (Auswahl oder dieser Ast)")).setIcon("layout").onClick(() => this.tidyBranch(id))
    );
    L.add("arrange", (i) => {
      i.setTitle(t("🧭 Auswahl anders anordnen …")).setIcon("layout");
      i.onClick(() => {
        const sub = this.plain(new Menu());
        this.addArrangeItems(sub, id);
        sub.showAtPosition(at);
      });
    });

    // ── 5 · In der Notiz ──────────────────────────────────────────────
    if (istAst) {
      L.sep("s5");
      if (this.doc.sync) {
        const jetzt: MindNode["kind"] =
          node.check !== undefined || node.kind === "bullet" ? "bullet" : node.kind;
        L.add("noteForm", (i) => {
          i.setTitle(t("📄 In der Notiz: {0} …", t(NOTE_FORMS.find(([k]) => k === jetzt)?.[1] ?? "")))
            .setIcon("file-text");
          i.onClick(() => {
            const sub = this.plain(new Menu());
            for (const [kind, name, icon] of NOTE_FORMS)
              sub.addItem((s) =>
                s.setTitle(t(name)).setIcon(icon).setChecked(kind === jetzt).onClick(() => this.setNoteForm(id, kind))
              );
            sub.showAtPosition(at);
          });
        });
      }
      L.add("check", (i) =>
        i
          .setTitle(t("☑ Aufgabe mit Kästchen (zum Abhaken)"))
          .setIcon("check-square")
          .setChecked(node.check !== undefined)
          .onClick(() =>
            this.commit(node.check === undefined ? t("Kästchen gesetzt") : t("Kästchen entfernt"), () => {
              // Für die ganze Auswahl (Wunsch 10.11.2026); Abgehakte bleiben abgehakt, die Wurzel ohne.
              const an = node.check === undefined;
              const wurzel = rootNode(this.doc);
              for (const n of this.targets(id)) if (n !== wurzel) n.check = an ? n.check ?? false : undefined;
            })
          )
      );
    }

    // ── 6 · Verknüpfen & Notizen ──────────────────────────────────────
    L.sep("s6");
    if (node.link) {
      L.add("openTab", (i) =>
        i
          .setTitle(t("📖 „{0}\" in neuem Tab öffnen", node.link ?? ""))
          .setIcon("file-text")
          .onClick(() => void this.openLinkedNote(id, "tab"))
      );
      if (!this.touchMode) {
        L.add("openSplit", (i) =>
          i
            .setTitle(t("↔️ … daneben öffnen (geteilte Ansicht)"))
            .setIcon("separator-vertical")
            .onClick(() => void this.openLinkedNote(id, "split"))
        );
      }
      L.add("openStudio", (i) =>
        i
          .setTitle(t("… in MarkDown MindMap öffnen"))
          .setIcon("git-fork")
          .onClick(() => void this.openLinkedInStudio(id))
      );
    }
    L.add("link", (i) =>
      i
        .setTitle(node.link ? t("🔗 Verknüpfung ändern …") : t("🔗 Mit einer Notiz verknüpfen …"))
        .setIcon("link")
        .onClick(() => this.pickNoteForLink(id))
    );
    if (isRoot && (this.doc.hosts?.length || this.doc.noGuests)) {
      L.add("guests", (i) =>
        i
          .setTitle(t("🔁 Einbetten — Äste aus „{0}“ hier zeigen", (this.doc.hosts ?? []).join(", ") || "…"))
          .setIcon("repeat")
          .setChecked(!this.doc.noGuests)
          .onClick(() => this.toggleGuests())
      );
    }
    if (node.link) {
      L.add("embed", (i) =>
        i
          .setTitle(t("🔁 Einbetten (![[…]]) — beide Notizen bekommen die Äste der anderen"))
          .setIcon("repeat")
          .setChecked(!!node.embed)
          .onClick(() => void this.setEmbed(id, !node.embed))
      );
    }
    L.add("crossLink", (i) =>
      i
        .setTitle(this.linkSourceId === id ? t("✖️ Querverbindung abbrechen") : t("↔️ Querverbindung ziehen …"))
        .setIcon("git-compare")
        .onClick(() => {
          this.linkSourceId = this.linkSourceId === id ? null : id;
          this.setStatus(
            this.linkSourceId ? t("Jetzt den Zielknoten anklicken") : t("Querverbindung abgebrochen")
          );
          this.render();
        })
    );
    const incoming = this.doc.links.filter((l) => l.from === id || l.to === id);
    if (incoming.length) {
      L.add("unlink", (i) =>
        i.setTitle(t("✖️ {0} Querverbindung(en) lösen", incoming.length)).setIcon("unlink").onClick(() =>
          this.commit(t("Querverbindungen gelöst"), () => {
            this.doc.links = this.doc.links.filter((l) => l.from !== id && l.to !== id);
          })
        )
      );
    }
    L.add("nodeNote", (i) =>
      i.setTitle(t("📝 Notiz zum Knoten …")).setIcon("file-text").onClick(() => this.promptNote(id))
    );
    if ((node.note ?? "").trim()) {
      L.add("noteInsert", (i) =>
        i
          .setTitle(t("📤 Notiz in bestehende Notiz eintragen …"))
          .setIcon("import")
          .onClick(() => this.pickNoteAndInsert(id))
      );
    }

    // ── 7 · Löschen ───────────────────────────────────────────────────
    if (!isRoot) L.sep("s7");
    if (!isRoot) {
      L.add("delete", (i) =>
        i
          .setTitle(t("🗑 Ast löschen"))
          .setIcon("trash")
          .onClick(() =>
            this.commit(t("Ast gelöscht"), () => {
              removeNode(this.doc, id);
              this.selected.delete(id);
            })
          )
      );
    }

    // ── 8 · Neue Zweige (geht auch über den ＋-Griff) ─────────────────
    L.sep("s8");
    L.add("child", (i) =>
      i.setTitle(t("＋ Unterzweig")).setIcon("plus").onClick(() => this.addChildTo(id))
    );
    if (!isRoot)
      L.add("sibling", (i) =>
        i.setTitle(t("＋ Nachbarzweig")).setIcon("plus").onClick(() => this.addSiblingTo(id))
      );
    L.show(at);
  }

  private onKeyDown(ev: KeyboardEvent): void {
    if (this.editingId) return; // der Editor hat eigene Tasten
    const mod = ev.ctrlKey || ev.metaKey;

    if (mod && ev.key.toLowerCase() === "z") {
      ev.preventDefault();
      if (ev.shiftKey) this.redo();
      else this.undo();
      return;
    }
    if (mod && ev.key.toLowerCase() === "y") {
      ev.preventDefault();
      this.redo();
      return;
    }
    if (mod && ev.key.toLowerCase() === "c") {
      ev.preventDefault();
      void this.copySelection();
      return;
    }
    if (mod && ev.key.toLowerCase() === "x") {
      ev.preventDefault();
      void this.cutSelection();
      return;
    }
    if (mod && ev.key.toLowerCase() === "v") {
      ev.preventDefault();
      void this.pasteFromClipboard(this.firstSelected());
      return;
    }
    if (mod && ev.key.toLowerCase() === "d") {
      ev.preventDefault();
      const id = this.firstSelected();
      if (id) this.duplicate(id);
      return;
    }
    if (mod && ev.key.toLowerCase() === "a") {
      ev.preventDefault();
      this.selected = new Set(this.doc.nodes.map((n) => n.id));
      this.render();
      return;
    }

    switch (ev.key) {
      case "Tab":
        ev.preventDefault();
        this.addChildToSelection();
        return;
      case "Enter":
        ev.preventDefault();
        this.addSiblingToSelection();
        return;
      case "F2":
        ev.preventDefault();
        {
          const id = this.firstSelected();
          if (id) this.beginEdit(id, false);
        }
        return;
      case "Delete":
      case "Backspace":
        ev.preventDefault();
        this.deleteSelection();
        return;
      case "Escape":
        ev.preventDefault();
        this.linkSourceId = null;
        this.selected.clear();
        this.render();
        return;
      case "f":
      case "F":
        ev.preventDefault();
        this.fitToView();
        return;
      case "ArrowUp":
      case "ArrowDown":
      case "ArrowLeft":
      case "ArrowRight":
        ev.preventDefault();
        this.navigate(ev.key);
        return;
      case " ":
        // Leertaste = Ansicht schieben (per Maus), hier nur Scroll verhindern
        ev.preventDefault();
        return;
    }
  }

  /** Springt zum raeumlich naechsten Knoten in der gedrueckten Richtung. */
  private navigate(key: string): void {
    const currentId = this.firstSelected();
    if (!currentId) {
      const r = rootNode(this.doc);
      this.selected.add(r.id);
      this.render();
      this.ensureVisible(r.id);
      return;
    }
    const from = this.scene.boxes.get(currentId);
    if (!from) return;
    const dir =
      key === "ArrowUp"
        ? { x: 0, y: -1 }
        : key === "ArrowDown"
        ? { x: 0, y: 1 }
        : key === "ArrowLeft"
        ? { x: -1, y: 0 }
        : { x: 1, y: 0 };

    let best: { id: string; score: number } | null = null;
    for (const box of this.scene.boxes.values()) {
      if (box.node.id === currentId) continue;
      const dx = box.x - from.x;
      const dy = box.y - from.y;
      const along = dx * dir.x + dy * dir.y;
      if (along <= 1) continue;
      const across = Math.abs(dx * dir.y + dy * dir.x);
      const score = along + across * 2.5;
      if (!best || score < best.score) best = { id: box.node.id, score };
    }
    if (best) {
      this.selected.clear();
      this.selected.add(best.id);
      this.render();
      this.ensureVisible(best.id);
    }
  }

  /* ---------------------------------------------------------------- */
  /* Aktionen                                                         */
  /* ---------------------------------------------------------------- */

  private firstSelected(): string | null {
    for (const id of this.selected) return id;
    return null;
  }

  /**
   * Menuepunkt „Überlappungen auflösen" — steht in beiden Anordnungs-Menues.
   * Der Titel sagt gleich, ob es überhaupt etwas zu tun gibt; liegt nichts
   * übereinander, ist der Eintrag ausgegraut.
   */
  private addDeclutterItem(menu: Menu): void {
    menu.addItem((i) =>
      i
        .setTitle(t("🧹 Auswahl aufräumen"))
        .setIcon("layout")
        .setDisabled(this.selected.size === 0)
        .onClick(() => this.tidyBranch(null))
    );
    this.addArrangeItems(menu, null);
    const offen = countOverlaps(this.doc, this.measure);
    menu.addItem((i) => {
      i.setTitle(
        offen
          ? t("🧩 Überlappungen auflösen ({0} {1})", offen, offen === 1 ? t("Stelle") : t("Stellen"))
          : t("🧩 Überlappungen auflösen — nichts liegt übereinander")
      )
        .setIcon("move")
        .setDisabled(offen === 0)
        .onClick(() => this.declutter());
    });
  }

  /**
   * Schiebt einander überdeckende Knoten auseinander.
   *
   * Anders als die Anordnungen baut das die Karte **nicht** neu — die Handarbeit
   * bleibt erhalten, es rücken nur die Knoten beiseite, die sich verdecken.
   * Deshalb gilt die Map danach als `free`: Ein Auto-Layout würde das Ergebnis
   * beim nächsten Zeichnen wieder überschreiben.
   */
  private declutter(): void {
    let ergebnis: DeclutterResult = { moved: 0, passes: 0, remaining: 0 };
    this.commit(t("Überlappungen aufgelöst"), () => {
      ergebnis = resolveOverlaps(this.doc, this.measure);
      if (ergebnis.moved) this.doc.layout = "free";
    });
    if (!ergebnis.moved) {
      this.setStatus(t("Nichts lag übereinander"));
      return;
    }
    this.setStatus(
      ergebnis.remaining
        ? t("{0} Knoten verschoben — {1} Stellen bleiben eng", ergebnis.moved, ergebnis.remaining)
        : t("{0} Knoten verschoben — nichts überdeckt sich mehr", ergebnis.moved)
    );
    if (ergebnis.remaining) {
      new Notice(
        t("Es bleibt eng: Für so viele Knoten ist zu wenig Platz. ") +
          "Zweige einklappen oder eine andere Anordnung wählen."
      );
    }
    this.fitToView();
  }

  private setLayout(mode: LayoutMode): void {
    // Den LESBAREN Namen zeigen, nicht den internen Schlüssel ("right").
    const name = LAYOUT_NAMES.find(([m]) => m === mode)?.[1] ?? mode;
    this.commit(t("Anordnung: {0}", t(name)), () => {
      this.doc.layout = mode;
      applyLayout(this.doc, mode, this.measure);
    });
    this.fitToView();
  }

  /**
   * Alle Hauptäste zu- oder aufklappen. Zugeklappt bleiben nur Wurzel und
   * Hauptzweige sichtbar — der Überblick über ein großes Thema.
   */
  private toggleFoldToMain(): void {
    const wasFolded = isCollapsedToMain(this.doc);
    this.commit(wasFolded ? t("Alles ausgeklappt") : t("Auf Hauptzweige eingeklappt"), () => {
      if (wasFolded) expandAll(this.doc);
      else collapseToMainBranches(this.doc);
      if (this.doc.layout !== "free") applyLayout(this.doc, this.doc.layout, this.measure);
    });
    this.updateFoldButton();
    this.fitToView();
  }

  /**
   * Delete this map's note after a confirmation (since 1.28.0). Saves first,
   * then moves the file to the trash chosen in Obsidian's settings (recoverable)
   * and closes the tab, so no pending save can bring the file back.
   */
  private confirmDeleteNote(): void {
    const file = this.file;
    if (!file) return;
    const modal = new Modal(this.app);
    modal.contentEl.createEl("h3", { text: t("„{0}“ löschen?", file.basename) });
    modal.contentEl.createEl("p", {
      text: (Platform as { isWeb?: boolean }).isWeb // website: no trash, the note is gone
        ? t("Die Notiz wird aus diesem Browser gelöscht — endgültig.")
        : t("Die Notiz kommt in den Papierkorb (wie in Obsidian eingestellt) und lässt sich von dort zurückholen."),
    });
    const row = modal.contentEl.createDiv({ cls: "mms-modal-row" });
    row.createEl("button", { text: t("Abbrechen") }).onclick = () => modal.close();
    row.createEl("button", { text: t("🗑 Löschen"), cls: "mod-warning" }).onclick = async () => {
      modal.close();
      await this.save();
      await this.app.fileManager.trashFile(file);
      this.file = null; // saveNow() skips without a file — nothing can recreate it
      new Notice(t("Notiz „{0}“ gelöscht.", file.basename));
      this.leaf.detach();
    };
    modal.open();
  }

  private updateFoldButton(): void {
    if (!this.foldBtn) return;
    const folded = isCollapsedToMain(this.doc);
    // Icon styles keep their icon; only the tooltip changes.
    if (this.plugin.settings.barStyle === "standard")
      this.foldBtn.setText(folded ? t("⊞ Alles ausklappen") : t("⊟ Nur Hauptzweige"));
    else {
      // since 1.44.0: icon (and name) follow the state — "Main branches only" ↔ "Show all branches" (wish 19.11.2026)
      const name = this.foldBtn.querySelector(".mms-btn-name");
      setIcon(this.foldBtn, folded ? "chevrons-up-down" : "chevrons-down-up");
      if (name) {
        name.setText(folded ? t("Alle Zweige zeigen") : t("Nur Hauptzweige"));
        this.foldBtn.appendChild(name); // after the icon
      }
    }
    this.foldBtn.title = folded
      ? t("Alle Zweige wieder aufklappen")
      : t("Alle Unterzweige einklappen — nur die Hauptzweige bleiben sichtbar");
  }

  /**
   * Seite eines Astes festlegen (links/rechts der Wurzel) oder freigeben.
   * Im freien Layout wird der Teilbaum sofort auf die gewünschte Seite
   * gespiegelt — sonst hätte die Einstellung keine sichtbare Wirkung.
   */
  /**
   * Richtet Äste nach links oder rechts aus — **samt allem darunter**, und für
   * die ganze Auswahl, wenn die angeklickte Blase dazugehört.
   *
   * `setSideCascade` löscht die eigenen Festlegungen im Teilbaum, damit die
   * Unterzweige die neue Seite wirklich erben. Im freien Layout wechselt der
   * Ast auf die gewünschte Seite seines Elternknotens, und seine Unterzweige
   * werden dorthin gelegt.
   *
   * ⚠️ Bis 1.16 wirkte das nur auf die EINE angeklickte Blase, und sie wurde
   * bloß gespiegelt: Lagen ihre Unterzweige vorher schon gemischt, blieben
   * sie es, und nach dem Spiegeln überdeckten sie oft die Nachbarn (gemeldet
   * 12.10.2026). Was unter einem ebenfalls gewählten Ast hängt, folgt ihm —
   * sonst würde es zweimal gespiegelt.
   */
  private setSide(id: string, side: NodeSide | undefined): void {
    const label =
      side === "left" ? "Nach links ausgerichtet" : side === "right" ? "Nach rechts ausgerichtet" : "Seite automatisch";
    const wurzel = rootNode(this.doc);
    const gewaehlt = (this.selected.has(id) ? Array.from(this.selected) : [id]).filter((x) => x !== wurzel.id);
    const oberste = gewaehlt.filter((x) => !gewaehlt.some((o) => o !== x && isAncestor(this.doc, o, x)));
    this.commit(label, () => {
      for (const x of oberste) setSideCascade(this.doc, x, side);

      if (this.doc.layout !== "free") {
        applyLayout(this.doc, this.doc.layout, this.measure);
        return;
      }
      if (!side) return;
      for (const x of oberste) {
        const node = findNode(this.doc, x);
        if (!node) continue;
        const axis = findNode(this.doc, node.parent)?.x ?? wurzel.x;
        if ((side === "right") !== node.x >= axis) mirrorSubtree(this.doc, x, axis);
      }
      tidyBranches(this.doc, oberste, this.measure, side);
    });
  }

  /**
   * Räumt auf: die ausgewählten Äste — oder nur den angeklickten — bekommen
   * ihre Unterzweige sauber zur Seite und rücken so weit, bis sich nichts mehr
   * überdeckt. Der Rest der Karte bleibt, wo er ist (Wunsch 12.10.2026).
   */
  private tidyBranch(id: string | null, form: BranchForm = "auto"): void {
    const wurzel = rootNode(this.doc).id;
    // Rechtsklick auf eine ausgewählte Blase meint die ganze Auswahl.
    let ids = id && !this.selected.has(id) ? [id] : Array.from(this.selected);
    if (!ids.length && id) ids = [id];
    // Nur die Wurzel gewählt = alle Hauptäste.
    if (ids.length === 1 && ids[0] === wurzel) ids = childrenOf(this.doc, wurzel).map((n) => n.id);
    if (!ids.length) {
      new Notice(t("Zuerst die Blasen auswählen, die aufgeräumt werden sollen (⬚ Auswahl)."));
      return;
    }
    let bewegt = 0;
    this.commit(t("Aufgeräumt"), () => {
      bewegt = tidyBranches(this.doc, ids, this.measure, form);
      if (bewegt) this.doc.layout = "free";
    });
    this.setStatus(
      bewegt ? t("Aufgeräumt — {0} Blasen verschoben, nichts überdeckt sich mehr", bewegt) : t("Hier lag schon alles sauber")
    );
  }

  /**
   * Menü, dessen Punkte nur das Symbol ganz links zeigen.
   *
   * Die Titel tragen vorn ein Bildzeichen (es ist Teil des Textes und seiner
   * Übersetzung) — zusammen mit Obsidians Symbol links stand jedes Bild
   * doppelt da (gemeldet 12.10.2026). Hier fällt das Bildzeichen beim Setzen
   * des Titels weg; wer einen Punkt in so ein Menü hängt, gibt ihm ein Symbol
   * (`setIcon`).
   */
  /**
   * Blasen-Menü (seit 1.27.0): Punkte erst sammeln, dann in der Reihenfolge aus
   * den Einstellungen (`menu`) zeigen; ausgeblendete fallen weg. Trennlinien
   * kommen nur zwischen zwei Punkte — nie doppelt, nie am Anfang oder Ende.
   */
  private sammle(menu: Menu) {
    const liste: Array<{ id: string; cb?: (i: MenuItem) => unknown }> = [];
    return {
      add: (id: string, cb: (i: MenuItem) => unknown) => void liste.push({ id, cb }),
      sep: (id: string) => void liste.push({ id }),
      show: (at: { x: number; y: number }) => {
        const { order, hidden } = this.plugin.settings.menu;
        const aus = new Set(hidden);
        const rang = new Map(ordne(order, MENUE.map((m) => m.id)).map((id, i) => [id, i]));
        let trenn = false;
        let punkte = 0;
        for (const e of liste.filter((e) => !aus.has(e.id)).sort((a, b) => (rang.get(a.id) ?? 0) - (rang.get(b.id) ?? 0))) {
          if (!e.cb) trenn = punkte > 0;
          else {
            if (trenn) menu.addSeparator();
            trenn = false;
            menu.addItem(e.cb);
            punkte++;
          }
        }
        menu.showAtPosition(at);
      },
    };
  }

  private plain(menu: Menu): Menu {
    const add = menu.addItem.bind(menu) as (cb: (item: MenuItem) => unknown) => Menu;
    menu.addItem = ((cb: (item: MenuItem) => unknown) =>
      add((item: MenuItem) => {
        const setTitle = item.setTitle.bind(item) as (title: string | DocumentFragment) => MenuItem;
        item.setTitle = ((title: string | DocumentFragment) =>
          setTitle(typeof title === "string" ? title.replace(BILD_VORN, "") : title));
        cb(item);
      })) as typeof menu.addItem;
    return menu;
  }

  /** Die Anordnungen für die Auswahl (bzw. den angeklickten Ast) als Menüpunkte. */
  private addArrangeItems(menu: Menu, id: string | null): void {
    const leer = !id && this.selected.size === 0;
    for (const [form, name, icon] of BRANCH_FORMS)
      menu.addItem((i) =>
        i.setTitle(t(name)).setIcon(icon).setDisabled(leer).onClick(() => this.tidyBranch(id, form))
      );
  }

  /**
   * Legt fest, wie die Blase im Text der Notiz steht: Überschrift, Text oder
   * Listenpunkt. Ohne Zutun bleibt sie, was sie ist (Wunsch 12.10.2026).
   * Gilt für die ganze Auswahl, wenn die angeklickte Blase dazugehört.
   */
  private setNoteForm(id: string, kind: MindNode["kind"]): void {
    const ids = this.selected.has(id) ? Array.from(this.selected) : [id];
    const name = t(NOTE_FORMS.find(([k]) => k === kind)?.[1] ?? "");
    this.commit(t("In der Notiz jetzt: {0}", name), () => {
      for (const nid of ids) {
        const n = findNode(this.doc, nid);
        if (!n || (n.parent === null && !n.loose)) continue; // die Wurzel ist die Titelzeile
        n.kind = kind;
        if (kind !== "bullet") n.check = undefined; // ein Kästchen gibt es nur am Listenpunkt
      }
    });
    const eltern = findNode(this.doc, findNode(this.doc, id)?.parent ?? null);
    if (kind !== "bullet" && eltern?.kind)
      new Notice(t("Unter einem Text oder Listenpunkt gibt es in Markdown nur Listenpunkte."));
  }

  private addChildToSelection(): void {
    const id = this.firstSelected() ?? rootNode(this.doc).id;
    this.addChildTo(id);
  }

  private addChildTo(parentId: string): void {
    const parent = findNode(this.doc, parentId);
    if (!parent) return;
    let created: MindNode | null = null;
    this.commit(t("Unterzweig angelegt"), () => {
      if (parent.collapsed) parent.collapsed = false;
      const pos = suggestPosition(this.doc, parent, this.measure);
      created = addChild(this.doc, parent.id, "", pos.x, pos.y);
      this.alsText(created);
      if (parent.parent === null)
        created.color = BRANCH_COLORS[(childrenOf(this.doc, parent.id).length - 1) % BRANCH_COLORS.length];
      if (this.doc.layout !== "free") applyLayout(this.doc, this.doc.layout, this.measure);
    });
    if (created) {
      const node = created as MindNode;
      this.selected.clear();
      this.selected.add(node.id);
      this.ensureVisible(node.id);
      this.beginEdit(node.id, true);
    }
  }

  private addSiblingToSelection(): void {
    const id = this.firstSelected();
    if (!id) {
      this.addChildTo(rootNode(this.doc).id);
      return;
    }
    this.addSiblingTo(id);
  }

  private addSiblingTo(id: string): void {
    const node = findNode(this.doc, id);
    if (!node) return;
    if (node.parent === null) {
      this.addChildTo(node.id);
      return;
    }
    const parent = findNode(this.doc, node.parent);
    if (!parent) return;
    let created: MindNode | null = null;
    this.commit(t("Nachbarzweig angelegt"), () => {
      created = addChild(
        this.doc,
        parent.id,
        "",
        node.x,
        node.y + this.measure(node).h + 26
      );
      created.order = node.order + 0.5;
      this.alsText(created);
      if (parent.parent === null)
        created.color = BRANCH_COLORS[(childrenOf(this.doc, parent.id).length - 1) % BRANCH_COLORS.length];
      if (this.doc.layout !== "free") applyLayout(this.doc, this.doc.layout, this.measure);
    });
    if (created) {
      const n = created as MindNode;
      this.selected.clear();
      this.selected.add(n.id);
      this.ensureVisible(n.id);
      this.beginEdit(n.id, true);
    }
  }

  private deleteSelection(): void {
    // ⚠️ NICHT `n.parent !== null` — ein loser Zweig ist ebenfalls elternlos und
    // liess sich dadurch weder mit „Entf" noch mit dem 🗑-Knopf löschen. Nur die
    // echte Wurzel ist geschützt (Falle 17, dritte Fundstelle).
    const wurzelId = rootNode(this.doc).id;
    const ids = Array.from(this.selected).filter((id) => {
      const n = findNode(this.doc, id);
      return n && n.id !== wurzelId;
    });
    if (!ids.length) {
      this.setStatus(t("Die Wurzel bleibt — sie ist der Titel der Notiz."));
      return;
    }
    this.commit(t("{0} Ast/Äste gelöscht", ids.length), () => {
      for (const id of ids) removeNode(this.doc, id);
      this.selected.clear();
    });
  }

  private duplicate(id: string): void {
    const node = findNode(this.doc, id);
    // Auch hier gilt: lose Zweige sind elternlos, aber nicht die Wurzel.
    if (!node || node.id === rootNode(this.doc).id) return;
    let firstNew: string | null = null;
    this.commit(t("Ast dupliziert"), () => {
      const map = new Map<string, string>();
      const originals = [node, ...descendantsOf(this.doc, id)];
      for (const o of originals) map.set(o.id, newId());
      firstNew = map.get(node.id) ?? null;
      for (const o of originals) {
        const copy: MindNode = {
          ...o,
          id: map.get(o.id) as string,
          parent: o.id === node.id ? o.parent : (map.get(o.parent as string) as string),
          x: o.x + (o.id === node.id ? 40 : 40),
          y: o.y + (o.id === node.id ? 40 : 40),
          order: o.id === node.id ? nextOrder(this.doc, o.parent as string) : o.order,
          src: undefined,
          guest: undefined,
        };
        this.doc.nodes.push(copy);
      }
      this.doc.layout = "free";
    });
    if (firstNew) {
      this.selected.clear();
      this.selected.add(firstNew);
      this.render();
    }
  }

  private finishCrossLink(targetId: string): void {
    const from = this.linkSourceId;
    this.linkSourceId = null;
    if (!from || from === targetId) {
      this.render();
      return;
    }
    this.commit(t("Querverbindung angelegt"), () => {
      const exists = this.doc.links.some(
        (l) => (l.from === from && l.to === targetId) || (l.from === targetId && l.to === from)
      );
      if (!exists) this.doc.links.push({ from, to: targetId });
    });
  }

  /**
   * Oeffnet die mit einem Knoten verknuepfte Notiz — als gewoehnliche
   * Markdown-Datei, ueber Obsidians eigene Link-Aufloesung. Der Klick auf das
   * 🔗-Zeichen am Knoten landet hier.
   */
  private async openLinkedNote(
    nodeId: string,
    wie: "tab" | "split" | "same" = "tab"
  ): Promise<void> {
    const node = findNode(this.doc, nodeId);
    const target =
      node?.link?.trim() || (node && node.id === rootNode(this.doc).id ? this.doc.hosts?.[0] : undefined);
    if (!target) {
      new Notice(t("Dieser Zweig ist mit keiner Notiz verknüpft."));
      return;
    }
    await this.save(); // erst sichern, dann den Tab wechseln
    try {
      const ziel = wie === "same" ? false : wie;
      await this.app.workspace.openLinkText(target, this.file?.path ?? "", ziel);
    } catch (e) {
      console.error("[MarkDown MindMap] Notiz konnte nicht geöffnet werden", e);
      new Notice(t("Notiz „{0}\" konnte nicht geöffnet werden.", target));
    }
  }

  /** Link aus dem Blasentext: Webadresse im Browser, sonst die Notiz — legt nichts an. */
  private async openHref(href: string): Promise<void> {
    if (/^[a-z][\w+.-]*:/i.test(href)) {
      window.open(href);
      return;
    }
    const ziel = this.resolveLink(href.split("#")[0].replace(/%20/g, " "));
    if (!ziel) {
      new Notice(t("Notiz „{0}\" konnte nicht geöffnet werden.", href));
      return;
    }
    await this.save();
    await this.app.workspace.getLeaf("tab").openFile(ziel);
  }

  /**
   * Loest ein Wikilink-Ziel zu einer echten Datei auf.
   *
   * Das Ziel kann ein blosser Name (`🌈 Heilung`), ein Pfad
   * (`🎬 FILM/Ideen`) oder `[[Ziel|Alias]]` sein — alles muss gehen.
   * Legt **nichts** an.
   */
  private resolveLink(target: string): TFile | null {
    const roh = target.replace(/^\[\[|\]\]$/g, "").split("|")[0].trim();
    if (!roh) return null;

    // Erst als Pfad probieren, mit und ohne `.md`.
    for (const kandidat of [roh, `${roh}.md`]) {
      const f = this.app.vault.getAbstractFileByPath(kandidat);
      if (f instanceof TFile) return f;
    }

    // Dann über Obsidians Link-Auflösung (findet auch verschobene Notizen).
    const cache = this.app.metadataCache as unknown as {
      getFirstLinkpathDest?: (linkpath: string, source: string) => TFile | null;
    };
    const ausCache = cache.getFirstLinkpathDest?.(roh, this.file?.path ?? "");
    if (ausCache) return ausCache;

    // ⚠️ Zuletzt selbst über den Namen suchen. Nicht bloss Gürtel und
    // Hosenträger: `getFirstLinkpathDest` fehlt, wenn der Index noch nicht
    // steht, und ein Wikilink trägt meistens genau den nackten Namen — ohne
    // diesen Zweig scheiterte das Öffnen bei `[[Unterkarte]]` still.
    const name = basenameOf(roh);
    const genau = this.app.vault.getMarkdownFiles().filter((f) => f.basename === name);
    if (genau.length) return genau[0];
    const flach = name.toLowerCase();
    return (
      this.app.vault.getMarkdownFiles().find((f) => f.basename.toLowerCase() === flach) ?? null
    );
  }

  /**
   * Öffnet die verknüpfte Notiz **im visuellen Editor** statt in Obsidians
   * Markdown-Ansicht — ein neuer Studio-Tab. Ist die Notiz dort schon offen,
   * wird der bestehende Tab nach vorn geholt (`openInStudio` regelt das).
   *
   * Damit springt man von Karte zu Karte, ohne die visuelle Ansicht zu
   * verlassen: eine Mind Map verlinkt die nächste.
   */
  private async openLinkedInStudio(nodeId: string): Promise<void> {
    const node = findNode(this.doc, nodeId);
    const target = node?.link?.trim();
    if (!target) {
      new Notice(t("Dieser Zweig ist mit keiner Notiz verknüpft."));
      return;
    }
    const datei = this.resolveLink(target);
    if (!datei) {
      new Notice(t("„{0}“ gibt es nicht — keine Datei zum Öffnen.", target));
      return;
    }
    await this.save(); // erst sichern, dann den Tab wechseln
    await this.plugin.openInStudio(datei);
  }

  private promptWikilink(id: string): void {
    const node = findNode(this.doc, id);
    if (!node) return;
    new TextPromptModal(this.app, {
      title: t("🔗 Mit einer Notiz verknüpfen"),
      description: t("Notiztitel ohne [[…]]. Leer lassen entfernt die Verknüpfung."),
      value: node.link ?? "",
      placeholder: t("z. B. TENERIFFA FILM"),
      // Rückweg in den Ordnerbaum. Dieses Fenster ist seit 1.7.4 nur noch die
      // Ausnahme (Notiz gibt es noch nicht, Name ist schneller getippt) — der
      // Regelweg ist `pickNoteForLink`.
      extraButton: {
        label: t("📂 Ordner durchblättern …"),
        onClick: () => this.pickNoteForLink(id),
      },
      onSubmit: (value) => {
        this.commit(value.trim() ? t("Verknüpft") : t("Verknüpfung entfernt"), () => {
          const n = findNode(this.doc, id);
          if (n) n.link = value.trim() || undefined;
        });
      },
    }).open();
  }

  /**
   * Springt in die Notiz, in die zuletzt eingetragen wurde.
   *
   * Erst speichern, dann den Tab wechseln — sonst geht der letzte Zeichenstand
   * verloren (dieselbe Reihenfolge wie in `openLinkedNote`).
   */
  private async openNoteRef(pfad: string): Promise<void> {
    await this.save();
    // ⚠️ Bewusst NICHT `openLinkText`: Das legt bei einem unbekannten Ziel eine
    // leere Notiz an. Ein toter Merker darf keine Datei erzeugen — `resolveLink`
    // findet nur, was es gibt (auch unter neuem Ort, über den Namen).
    const datei = this.resolveLink(pfad) ?? this.resolveLink(basenameOf(pfad));
    if (!datei) {
      new Notice(t("„{0}“ gibt es nicht mehr.", basenameOf(pfad)));
      return;
    }
    await this.app.workspace.getLeaf("tab").openFile(datei);
  }

  /**
   * Auswahlfenster für die Verknüpfung eines Knotens — **der Hauptweg**.
   *
   * ⚠️ Bis 1.7.3 führte der Menüpunkt zuerst in ein blosses Textfeld, und der
   * Ordnerbaum lag hinter einem Knopf. Der Nutzer sah also nur ein Suchfeld
   * und musste den Notiznamen wissen („zu wenig — will aus Kategorien
   * auswählen", 15.08.2026). Jetzt öffnet sich sofort derselbe Baum wie beim
   * Eintragen; Tippen bleibt über den Fuss-Knopf möglich.
   */
  private pickNoteForLink(id: string): void {
    const node = findNode(this.doc, id);
    if (!node) return;

    const actions: Array<{ label: string; onClick: () => void | Promise<void> }> = [];
    if (node.link) {
      actions.push({
        label: t("✖️ Verknüpfung entfernen"),
        onClick: async () => {
          await this.release(id);
          this.commit(t("Verknüpfung entfernt"), () => {
            const n = findNode(this.doc, id);
            if (n) n.link = undefined;
          });
        },
      });
    }
    actions.push({ label: t("✏️ Namen tippen …"), onClick: () => this.promptWikilink(id) });

    new NotePickerModal(this.app, {
      title: t("🔗 „{0}“ verknüpfen mit …", displayText(node)),
      actions,
      check: {
        label: t("🔁 Einbetten (![[…]]) — beide Notizen bekommen die Äste der anderen"),
        value: !!node.embed,
      },
      onChoose: async (file, einbetten) => {
        const ziel = this.linkTargetFor(file);
        // Anderes Ziel oder Häkchen weg: die alte Einbettung erst sauber lösen.
        if (node.link !== ziel) await this.release(id);
        else if (node.embed && !einbetten) await this.setEmbed(id, false);
        this.commit(t("Verknüpft"), () => {
          const n = findNode(this.doc, id);
          if (n) n.link = ziel;
        });
        new Notice(t("Verknüpft mit „{0}“.", ziel));
        if (einbetten && !findNode(this.doc, id)?.embed) void this.setEmbed(id, true);
        else if (this.plugin.settings.linkBack) await this.writeLinkBack(file);
      },
    }).open();
  }

  /**
   * Link-Ziel für eine Datei: der blosse Name, solange er im Vault eindeutig
   * ist — sonst der Pfad. Sonst zeigt `[[Notizen]]` auf irgendeine von dreien.
   */
  /**
   * Rücklink (seit 1.41.0, Schalter „linkBack“): Verknüpft eine Blase eine Notiz, bekommt
   * diese Notiz eine Zeile mit Link zurück zur Karte — wie man es vom Einbetten kennt.
   * Steht der Link dort schon, passiert nichts. In einer Karten-Notiz kommt die Zeile vor
   * den erzeugten Teil (dort bleibt Text erhalten), sonst ans Ende.
   */
  private async writeLinkBack(file: TFile): Promise<void> {
    if (!this.file || file.path === this.file.path) return;
    const ich = this.linkTargetFor(this.file);
    const zeile = `*Mind Map: [[${ich}]]*`;
    try {
      const md = await this.app.vault.read(file);
      if (md.includes(`[[${ich}]]`) || md.includes(`[[${ich}|`)) return;
      const marke = [REGION_START, REGION_START_EN].map((m) => md.indexOf(m)).filter((i) => i >= 0);
      const daten = md.search(/(^|\n)%%[ \t]*\r?\n[ \t]*mindmap-studio:v1/);
      const vor = marke.length ? Math.min(...marke) : daten >= 0 ? daten + (md[daten] === "\n" ? 1 : 0) : -1;
      const neu = vor >= 0 ? md.slice(0, vor) + zeile + "\n\n" + md.slice(vor) : md.replace(/\s*$/, "") + "\n\n" + zeile + "\n";
      await this.app.vault.modify(file, neu);
    } catch (e) {
      console.error("[MarkDown MindMap] Rücklink konnte nicht geschrieben werden", e);
    }
  }

  private linkTargetFor(file: TFile): string {
    const gleichnamig = this.app.vault
      .getMarkdownFiles()
      .filter((f) => f.basename === file.basename);
    return gleichnamig.length > 1 ? file.path.replace(/\.md$/, "") : file.basename;
  }

  private promptNote(id: string): void {
    const node = findNode(this.doc, id);
    if (!node) return;
    const ziel = node.noteRef;
    new TextPromptModal(this.app, {
      title: t("📝 Notiz zu „{0}“", displayText(node)),
      description: t("Landet in der Datei unter „📝 Knoten-Notizen“. Leer lassen entfernt sie."),
      value: node.note ?? "",
      placeholder: t("Freier Text …"),
      multiline: true,
      // Wurde dieser Text schon irgendwo eingetragen, führt der Verweis dorthin.
      footerLink: ziel
        ? {
            label: t("📄 Eingetragen in „{0}“ — dorthin springen", basenameOf(ziel)),
            onClick: (value) => {
              this.commit(t("Notiz gespeichert"), () => {
                const n = findNode(this.doc, id);
                if (n) n.note = value.trim() || undefined;
              });
              void this.openNoteRef(ziel);
            },
          }
        : undefined,
      // Zweiter Weg neben dem Kontextmenü: direkt aus dem Eingabefeld heraus.
      // Nimmt den GERADE getippten Stand, nicht den zuletzt gespeicherten —
      // sonst wandert der eben geschriebene Absatz nicht mit.
      extraButton: {
        label: t("📤 In bestehende Notiz eintragen …"),
        onClick: (value) => {
          this.commit(t("Notiz gespeichert"), () => {
            const n = findNode(this.doc, id);
            if (n) n.note = value.trim() || undefined;
          });
          this.pickNoteAndInsert(id, value);
        },
      },
      onSubmit: (value) => {
        this.commit(value.trim() ? t("Notiz gespeichert") : t("Notiz entfernt"), () => {
          const n = findNode(this.doc, id);
          if (n) n.note = value.trim() || undefined;
        });
      },
    }).open();
  }

  /**
   * Traegt die Knoten-Notiz oben in eine bestehende Notiz ein.
   *
   * `text` erlaubt es, den gerade im Eingabefeld stehenden Stand zu nehmen;
   * ohne Angabe zaehlt, was am Knoten gespeichert ist.
   */
  private pickNoteAndInsert(id: string, text?: string): void {
    const node = findNode(this.doc, id);
    if (!node) return;
    const inhalt = (text ?? node.note ?? "").trim();
    if (!inhalt) {
      new Notice(t("Dieser Knoten hat noch keine Notiz — erst Text schreiben."));
      return;
    }
    new NotePickerModal(this.app, {
      title: t("📤 „{0}“ eintragen in …", displayText(node)),
      // Die eigene Karte ausblenden: dorthin schreibt das Plugin ohnehin selbst.
      exclude: this.file?.path,
      onChoose: (file) => void this.insertNoteInto(file, id, inhalt),
    }).open();
  }

  private async insertNoteInto(file: TFile, id: string, inhalt: string): Promise<void> {
    const node = findNode(this.doc, id);
    if (!node) return;
    try {
      // ⚠️ Frisch von der Platte lesen — die Datei kann seit dem Öffnen des
      // Fensters woanders bearbeitet worden sein (Sync, zweiter Tab).
      const current = await this.app.vault.read(file);
      const next = insertNoteEntry(current, {
        nodeText: node.text,
        note: inhalt,
        source: this.file?.basename ?? this.doc.title,
        today: isoToday(),
      });
      await this.app.vault.modify(file, next);
      // Merken, wohin — damit das Notizfeld einen Sprung dorthin anbietet.
      this.commit(t("Notiz eingetragen"), () => {
        const n = findNode(this.doc, id);
        if (n) n.noteRef = file.path;
      });
      new Notice(t("Eingetragen in „{0}“.", file.basename));
      this.setStatus(t("Notiz eingetragen in {0}", file.basename));
    } catch (e) {
      console.error("[MarkDown MindMap] Eintragen fehlgeschlagen", e);
      new Notice(t("„{0}“ konnte nicht beschrieben werden — siehe Konsole.", file.basename));
    }
  }

  /**
   * Neuer Zweig aus der Karte, tiefer als die Einstellung „Überschriften in der
   * Notiz bis" (seit 1.25.0): steht im Text als Absatz statt als `###`. Nur in
   * abgeglichenen Karten und nur hier beim Anlegen — vorhandene Zeilen, Gäste
   * aus Einbettungen, Notiz-Blasen und das erste ↔️ Sync bleiben unberührt.
   */
  private alsText(node: MindNode): void {
    const stufe = depthOf(this.doc, node.id) + (this.doc.headStart === 2 ? 1 : 0); // heading level in the note
    if (this.doc.sync && stufe > this.plugin.settings.headingMax) node.kind = "text";
  }

  /* ---------------------------------------------------------------- */
  /* Inline-Editor                                                    */
  /* ---------------------------------------------------------------- */

  /** `append`: text added at the end (an emoji from the 😊 library, since 1.32.6). */
  private beginEdit(id: string, isNew: boolean, append = ""): void {
    this.closeEditor(false);
    const node = findNode(this.doc, id);
    if (!node) return;

    // Auf Handy/Tablet übernimmt ein richtiges Fenster die Eingabe.
    if (this.touchMode) {
      this.editInModal(id, isNew, append);
      return;
    }

    this.editingId = id;
    this.editingIsNew = isNew;
    this.render();
    this.keepEditingVisible();

    const ta = this.wrap.createEl("textarea", { cls: "mms-editor" });
    ta.value = node.text + append;
    ta.rows = 1;
    this.editor = ta;

    // (Until 1.32.5 a 😊 button sat next to this field; since 1.32.6 emojis come from 😊 in the toolbar.)
    this.repositionEditor();

    const autoSize = () => {
      ta.style.removeProperty("height"); // = auto (.mms-editor hat keine eigene Höhe)
      ta.style.height = `${ta.scrollHeight}px`;
    };
    // Capture-Phase: Obsidian greift Escape sonst zuerst ab, und die Eingabe
    // ließ sich damit nicht zuverlässig abbrechen.
    ta.addEventListener("input", autoSize);
    ta.addEventListener(
      "keydown",
      (ev: KeyboardEvent) => {
        if (ev.key === "Escape") {
          ev.preventDefault();
          ev.stopImmediatePropagation();
          this.closeEditor(false); // verwerfen — neue leere Zweige verschwinden
          return;
        }
        if (ev.key === "Enter" && !ev.shiftKey) {
          ev.preventDefault();
          ev.stopImmediatePropagation();
          this.closeEditor(true);
          return;
        }
        if (ev.key === "Tab") {
          ev.preventDefault();
          ev.stopImmediatePropagation();
          const current = this.editingId;
          this.closeEditor(true);
          if (current) this.addChildTo(current);
          return;
        }
        ev.stopPropagation();
      },
      true
    );
    // Fokusverlust — etwa durch einen Klick irgendwo anders — beendet ebenfalls.
    ta.addEventListener("blur", () => this.closeEditor(true));

    window.setTimeout(() => {
      ta.focus();
      if (append) ta.setSelectionRange(ta.value.length, ta.value.length); // emoji added: cursor behind it
      else ta.select();
      autoSize();
    }, 0);
  }

  /* ---------------------------------------------------------------- */
  /* 😊 Emoji library (toolbar, since 1.32.6)                         */
  /* ---------------------------------------------------------------- */

  /**
   * Opens/closes the emoji library under 😊. An emoji goes into the text being
   * edited, at the cursor. Not editing: into the selected bubble — its editing
   * opens with the emoji at the end (on phones the edit window).
   */
  private toggleEmojiPanel(): void {
    if (this.emojiPanel) return this.closeEmojiPanel();
    const p = this.containerEl.createDiv({ cls: "mms-emoji-panel" });
    p.addEventListener("mousedown", (e) => e.preventDefault()); // the cursor stays in the text field
    for (const g of EMOJI_LIBRARY) {
      p.createDiv({ cls: "mms-emoji-head", text: t(g.name) });
      const grid = p.createDiv({ cls: "mms-emoji-grid" });
      for (const z of g.zeichen) grid.createEl("button", { text: z }).onclick = () => this.insertEmoji(z);
    }
    const r = this.emojiBtn?.getBoundingClientRect(); // panel is `position: fixed` — screen coordinates
    if (r) {
      p.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - 328))}px`;
      p.style.top = `${r.bottom + 6}px`;
    }
    this.emojiPanel = p;
    window.setTimeout(() => document.addEventListener("pointerdown", this.emojiOutside, true));
  }

  private emojiOutside = (e: PointerEvent): void => {
    const el = e.target as Node;
    if (this.emojiPanel?.contains(el) || this.emojiBtn?.contains(el) || this.editor?.contains(el)) return;
    if ((el as Element)?.closest?.(".cm-editor")) return; // website: placing the cursor in the note keeps the panel open
    this.closeEmojiPanel();
  };

  private closeEmojiPanel(): void {
    this.emojiPanel?.remove();
    this.emojiPanel = null;
    document.removeEventListener("pointerdown", this.emojiOutside, true);
  }

  private insertEmoji(z: string): void {
    const ta = this.editor;
    if (ta) {
      ta.setRangeText(z, ta.selectionStart, ta.selectionEnd, "end");
      ta.dispatchEvent(new Event("input"));
      ta.focus();
      return;
    }
    // Website: the cursor was last in the note on the left — the emoji goes there.
    if ((this.app as unknown as { web?: { noteEmoji?: (z: string) => boolean } }).web?.noteEmoji?.(z)) return;
    const id = this.firstSelected();
    if (!id) {
      new Notice(t("Erst eine Blase antippen oder bearbeiten — dann kommt das Zeichen in ihren Text."));
      return;
    }
    this.closeEmojiPanel();
    this.beginEdit(id, false, z);
  }

  /**
   * Texteingabe auf Handy und Tablet.
   *
   * ⚠️ Ein frei über der Karte schwebendes Eingabefeld war auf Android
   * unbrauchbar (gemeldet 03.08.): die Karte sprang weg, das Feld ließ sich
   * nicht schließen, und der S Pen bot keine Handschrifterkennung an. Ein
   * gewöhnliches Fenster löst alle drei Punkte auf einmal — das System
   * platziert es selbst über der Tastatur, es hat sichtbare Knöpfe zum
   * Verlassen, und sein Textfeld verhält sich wie jedes andere.
   */
  private editInModal(id: string, isNew: boolean, append = ""): void {
    const node = findNode(this.doc, id);
    if (!node) return;

    this.selected.clear();
    this.selected.add(id);
    this.editingId = id; // nur zur Hervorhebung — kein Inline-Feld
    this.render();
    // Einmal ins Bild holen, falls nötig — danach steht die Karte still.
    this.ensureVisible(id);

    const finish = () => {
      this.editingId = null;
      this.stopCanvasGuard();
      this.render();
      // Tastatur klappt verzögert zu — mehrfach nachfassen, bis die Fläche
      // ihre volle Höhe zurückhat.
      for (const ms of [60, 250, 600]) window.setTimeout(() => this.onViewportChange(), ms);
    };

    // Während der Eingabe die Fläche im Blick behalten.
    this.startCanvasGuard();

    new TextPromptModal(this.app, {
      title: isNew ? "Neuer Zweig" : "Zweig umbenennen", // nur für Vorlesehilfen
      value: node.text + append,
      placeholder: t("Text des Zweigs …"),
      multiline: true,
      compact: true, // schlank und oben — verdeckt die Karte nicht
      submitOnEnter: true, // Eingabetaste bestätigt, Umschalt+Eingabe bricht um
      submitLabel: "✓",
      onSubmit: (raw) => {
        const value = raw.trim();
        finish();
        if (!value) {
          // Leer bestätigt: ein frisch angelegter Zweig verschwindet wieder —
          // ⚠️ es sei denn, es steht ein Zeichen darauf. Das zählt wie Text.
          if (isNew && !findNode(this.doc, id)?.icon) {
            this.commit(t("Leerer Zweig verworfen"), () => {
              removeNode(this.doc, id);
              this.selected.delete(id);
            });
          }
          return;
        }
        if (value === node.text) return;
        this.commit(t("Text geändert"), () => {
          const n = findNode(this.doc, id);
          if (!n) return;
          n.text = value;
          // ⚠️ NICHT `n.parent === null` — ein loser Zweig ist ebenfalls
          // elternlos. Wer einen losen Zweig umbenannte, überschrieb damit
          // den Kartentitel (Falle 17).
          if (n.id === rootNode(this.doc).id) this.doc.title = value;
        });
      },
      onCancel: () => {
        finish();
        if (!isNew) return;
        // Auch beim Abbrechen gilt: ein Zeichen hält die Blase am Leben.
        if (findNode(this.doc, id)?.icon) return;
        this.commit(t("Leerer Zweig verworfen"), () => {
          removeNode(this.doc, id);
          this.selected.delete(id);
        });
      },
    }).open();
  }

  private repositionEditor(): void {
    if (!this.editor || !this.editingId) return;
    const node = findNode(this.doc, this.editingId);
    if (!node) return;
    const s = this.toScreen(node.x, node.y);
    const width = Math.max(150, this.measure(node).w * this.k);
    this.editor.style.left = `${s.x - width / 2}px`;
    this.editor.style.top = `${s.y - 20}px`;
    this.editor.style.width = `${width}px`;
    this.editor.style.fontSize = `${Math.max(11, 14 * this.k)}px`;
  }

  private closeEditor(apply: boolean): void {
    const ta = this.editor;
    const id = this.editingId;
    const wasNew = this.editingIsNew;
    if (!ta || !id) return;
    this.editor = null;
    this.editingId = null;
    this.editingIsNew = false;
    const value = ta.value.trim();
    ta.remove();

    const node = findNode(this.doc, id);
    if (!node) {
      this.render();
      return;
    }

    if (apply && value && value !== node.text) {
      this.commit(t("Text geändert"), () => {
        const n = findNode(this.doc, id);
        if (!n) return;
        n.text = value;
        // ⚠️ Siehe oben: lose Zweige sind auch elternlos (Falle 17).
        if (n.id === rootNode(this.doc).id) this.doc.title = value;
      });
      return;
    }
    // ⚠️ Ein Zeichen zählt wie Text. Wer nur ein Emoji setzt und sonst nichts
    // schreibt, will die Blase behalten — vorher verschwand sie wieder.
    if (!value && wasNew && !node?.icon) {
      // Leer bestaetigter neuer Knoten -> wieder entfernen
      this.commit(t("Leerer Zweig verworfen"), () => {
        removeNode(this.doc, id);
        this.selected.delete(id);
      });
      return;
    }
    if (!value && !wasNew) {
      this.render();
      return;
    }
    this.render();
  }
}

/* ------------------------------------------------------------------ */
/* Eingabe-Modal                                                       */
/* ------------------------------------------------------------------ */

/** Mehr Sicherungen zeigt die Liste nicht — sonst ruckelt sie auf dem Handy. */
const JSON_SICHERUNG_MAX = 300;

/**
 * Prüft, ob ein gelesenes JSON wirklich eine Mind Map ist.
 *
 * Lieber eine Sicherung zu wenig anzeigen als eine kaputte einspielen — im
 * Sicherungsordner können auch fremde JSON-Dateien liegen (Tagebuch-Export
 * zum Beispiel).
 */
function alsMindMapDoc(x: unknown): MindMapDoc | null {
  if (!x || typeof x !== "object") return null;
  const d = x as Partial<MindMapDoc>;
  if (d.version !== 1) return null;
  if (typeof d.title !== "string") return null;
  if (!Array.isArray(d.nodes) || d.nodes.length === 0) return null;
  for (const roh of d.nodes) {
    if (!roh || typeof roh !== "object") return null;
    const n = roh as Partial<MindNode>;
    if (typeof n.id !== "string" || typeof n.text !== "string") return null;
    if (!(n.parent === null || typeof n.parent === "string")) return null;
  }
  // Ohne Wurzel wäre es keine Karte, die man zeichnen könnte.
  if (!d.nodes.some((n) => n.parent === null)) return null;
  return d as MindMapDoc;
}

/**
 * Zeichen-Vorrat für die Blasen.
 *
 * ⚠️ Bewusst eine feste, kurze Auswahl statt einer vollständigen Emoji-Tabelle:
 * Auf dem Handy ist eine Liste mit 1800 Zeichen unbenutzbar, und wer etwas
 * anderes braucht, tippt es unten ins Feld (dort geht auch die
 * System-Tastatur mit ihrer eigenen Auswahl).
 */
const ICON_GRUPPEN: Array<{ name: string; zeichen: string[] }> = [
  {
    name: "Zustand",
    zeichen: ["✅", "❌", "⚠️", "❓", "❗", "⏳", "🔒", "🔓", "⭐", "🔥", "💤", "🚧"],
  },
  {
    name: "Arbeit",
    zeichen: ["💡", "🎯", "📌", "📋", "🗓", "💰", "📈", "🔧", "🧪", "🔍", "📦", "🚀"],
  },
  {
    name: "Menschen & Ort",
    zeichen: ["🙂", "😊", "😐", "😟", "👤", "👥", "🏠", "🏢", "🌍", "🚗", "✈️", "📍"],
  },
  {
    name: "Wissen",
    zeichen: ["📚", "📖", "✏️", "🧠", "💬", "🎬", "🎵", "📷", "🖥", "📱", "🤖", "🌱"],
  },
];

/** Emoji library behind 😊 in the toolbar (since 1.32.6) — a small, useful set, grouped like a phone keyboard. */
const EMOJI_LIBRARY: Array<{ name: string; zeichen: string[] }> = [
  { name: "Gesichter", zeichen: ["😀", "😄", "😁", "😊", "🙂", "😉", "😍", "🥰", "😎", "🤔", "😐", "😴", "😅", "😂", "🥲", "😢", "😟", "😡", "😮", "🤯", "🥳", "🤗", "🙄", "😇"] },
  { name: "Gesten & Menschen", zeichen: ["👍", "👎", "👏", "🙌", "🙏", "💪", "👋", "✌️", "🤝", "👉", "👀", "🧠", "👤", "👥", "🧑‍💻", "👨‍👩‍👧", "❤️", "💚", "💙", "💛", "🧡", "💜", "🖤", "💔"] },
  { name: "Natur", zeichen: ["🌱", "🌿", "🍀", "🌳", "🌲", "🌻", "🌸", "🌷", "🍁", "🍂", "🌍", "🏔️", "🌊", "☀️", "🌙", "⭐", "🌈", "☔", "❄️", "🔥", "💧", "🐝", "🦋", "🐶"] },
  { name: "Essen", zeichen: ["🍎", "🍐", "🍓", "🍇", "🍌", "🥕", "🥦", "🍅", "🥔", "🌽", "🥗", "🍞", "🧀", "🥚", "🍯", "☕", "🍵", "🍷", "🍕", "🍰"] },
  { name: "Dinge & Arbeit", zeichen: ["💡", "🎯", "📌", "📍", "📋", "📝", "✏️", "📚", "📖", "🗓️", "⏰", "⏳", "💰", "📈", "📉", "🔧", "🔨", "🧪", "🔍", "📦", "🚀", "💻", "📱", "🎵", "🎨", "📷", "🏠", "🚗", "✈️", "🎁"] },
  { name: "Zeichen", zeichen: ["✅", "☑️", "❌", "⚠️", "❓", "❗", "⭕", "🔴", "🟠", "🟡", "🟢", "🔵", "🟣", "⚫", "➕", "➖", "➡️", "⬅️", "⬆️", "⬇️", "🔁", "🔒", "🔓", "💤"] },
];

interface IconPickerOptions {
  aktuell: string;
  knotenText: string;
  onPick: (zeichen: string) => void;
}

interface JsonSicherung {
  pfad: string;
  /** Name des Tagesordners, z. B. `2026-08-27`. */
  tag: string;
  name: string;
  titel: string;
  knoten: number;
  doc: MindMapDoc;
}

interface JsonRestoreOptions {
  sicherungen: JsonSicherung[];
  aktuellerTitel: string;
  aktuelleKnoten: number;
  onPick: (s: JsonSicherung) => void;
}

interface TextPromptOptions {
  title: string;
  description?: string;
  value?: string;
  placeholder?: string;
  multiline?: boolean;
  /* ⚠️ Hier stand einmal `suggestions?: string[]` für eine `<datalist>`.
     NICHT wieder einführen: Auf Android macht Android daraus eine nackte,
     ewig lange Liste ohne Suchfeld, die über der Tastatur klebt (gemeldet
     15.08.2026). Für Notiz-Auswahl gibt es `NotePickerModal`. */
  onSubmit: (value: string) => void;
  /** Wird aufgerufen, wenn abgebrochen wurde (Abbrechen, Esc, Zurück-Taste). */
  onCancel?: () => void;
  /** Beschriftung des Bestätigen-Knopfes. */
  submitLabel?: string;
  /**
   * Schlanke Fassung: ohne Überschrift und Beschreibung, am oberen Rand
   * angedockt. Auf dem Handy verdeckte die volle Fassung die halbe Karte.
   */
  compact?: boolean;
  /** Eingabetaste bestätigt (Umschalt+Eingabe macht dann den Zeilenumbruch). */
  submitOnEnter?: boolean;
  /**
   * Zusaetzlicher Knopf links neben „Übernehmen". Bekommt den GERADE
   * getippten Text; das Fenster schliesst sich dabei.
   */
  extraButton?: { label: string; onClick: (value: string) => void };
  /**
   * Anklickbarer Verweis unter dem Eingabefeld — z. B. auf die Notiz, in die
   * dieser Text eingetragen wurde. Bekommt den getippten Text, damit nichts
   * verloren geht, bevor gesprungen wird.
   */
  footerLink?: { label: string; onClick: (value: string) => void };
}

/**
 * Ersatz fuer `window.prompt`, das Electron nicht unterstuetzt.
 */
/**
 * Auswahlfenster für die JSON-Sicherungen.
 *
 * Bewusst dieselben CSS-Klassen wie der Notiz-Wähler (`mms-chooser`,
 * `mms-tree-row`) — es soll sich anfühlen wie der Rest des Plugins, und es
 * braucht keine neue Gestaltung.
 */
/**
 * Auswahlfenster für das Zeichen einer Blase.
 *
 * Oben eine Vorschau, dann Gruppen mit Zeichen zum Antippen, unten ein freies
 * Feld für alles andere und ein Knopf zum Entfernen.
 */
class IconPickerModal extends Modal {
  private opts: IconPickerOptions;
  private wert: string;

  constructor(app: App, opts: IconPickerOptions) {
    super(app);
    this.opts = opts;
    this.wert = opts.aktuell;
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.addClass("mms-iconpicker");
    const kurz =
      this.opts.knotenText.length > 40
        ? `${this.opts.knotenText.slice(0, 40)}…`
        : this.opts.knotenText;
    contentEl.createEl("h3", { text: t("😊 Zeichen für „{0}“", kurz || "Blase") });
    contentEl.createEl("p", {
      cls: "mms-modal-hint",
      text:
        t("Das Zeichen steht ÜBER der Blase und ist grösser als der Text — ") +
        "damit man ohne Lesen sieht, worum es geht. Es gehört nicht zum Text.",
    });

    const vorschau = contentEl.createDiv({ cls: "mms-icon-preview" });
    const zeigeVorschau = () => vorschau.setText(this.wert || "—");
    zeigeVorschau();

    for (const gruppe of ICON_GRUPPEN) {
      contentEl.createDiv({ cls: "mms-chooser-group", text: gruppe.name });
      const raster = contentEl.createDiv({ cls: "mms-icon-grid" });
      for (const z of gruppe.zeichen) {
        const knopf = raster.createEl("button", { cls: "mms-icon-btn", text: z });
        if (z === this.wert) knopf.addClass("is-active");
        knopf.onclick = () => {
          this.wert = z;
          this.opts.onPick(z);
          this.close();
        };
      }
    }

    contentEl.createDiv({ cls: "mms-chooser-group", text: t("Eigenes Zeichen") });
    const feld = contentEl.createEl("input", { type: "text", cls: "mms-modal-input" });
    feld.value = this.wert;
    feld.placeholder = "z. B. 🦉 — auch die Tastatur-Auswahl geht hier";
    // Sonst greifen Obsidians Tastenkürzel in das Feld.
    feld.addEventListener("keydown", (ev: KeyboardEvent) => {
      ev.stopPropagation();
      if (ev.key === "Enter") {
        ev.preventDefault();
        this.uebernehmen(feld.value);
      }
    });
    feld.addEventListener("input", () => {
      this.wert = feld.value;
      zeigeVorschau();
    });

    const fuss = contentEl.createDiv({ cls: "mms-modal-actions" });
    const weg = fuss.createEl("button", { text: t("✖️ Zeichen entfernen") });
    weg.onclick = () => this.uebernehmen("");
    const ok = fuss.createEl("button", { cls: "mod-cta", text: t("Übernehmen") });
    ok.onclick = () => this.uebernehmen(feld.value);

    window.setTimeout(() => feld.focus(), 0);
  }

  /**
   * ⚠️ Auf zwei Zeichen begrenzt. Ein ganzer Satz im Zeichen-Feld würde über
   * die Blase hinauslaufen und die Karte unlesbar machen — dafür gibt es den
   * Text.
   */
  private uebernehmen(roh: string): void {
    const zeichen = Array.from(roh.trim()).slice(0, 4).join("");
    this.opts.onPick(zeichen);
    this.close();
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

class JsonRestoreModal extends Modal {
  private opts: JsonRestoreOptions;
  private query = "";
  private listEl!: HTMLElement;

  constructor(app: App, opts: JsonRestoreOptions) {
    super(app);
    this.opts = opts;
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.addClass("mms-chooser");
    contentEl.createEl("h3", { text: t("📥 Aus Daten (JSON) wiederherstellen") });
    contentEl.createEl("p", {
      cls: "mms-modal-hint",
      text:
        t("Offen ist „{0}“ mit {1} Knoten. ", this.opts.aktuellerTitel, this.opts.aktuelleKnoten) +
        "Der jetzige Stand wird vorher automatisch gesichert; Strg+Z holt ihn zurück.",
    });

    const suche = contentEl.createEl("input", { type: "text", cls: "mms-modal-input" });
    suche.placeholder = "Suchen … (Titel, Datum oder Dateiname)";
    suche.addEventListener("input", () => {
      this.query = suche.value.trim().toLowerCase();
      this.zeichne();
    });
    // Sonst greifen Obsidians eigene Tastenkürzel in das Suchfeld.
    suche.addEventListener("keydown", (ev: KeyboardEvent) => ev.stopPropagation());

    this.listEl = contentEl.createDiv({ cls: "mms-chooser-list mms-tree" });
    this.zeichne();
    window.setTimeout(() => suche.focus(), 0);
  }

  private zeichne(): void {
    this.listEl.empty();
    const treffer = this.opts.sicherungen.filter(
      (s) =>
        !this.query ||
        s.titel.toLowerCase().includes(this.query) ||
        s.name.toLowerCase().includes(this.query) ||
        s.tag.toLowerCase().includes(this.query)
    );
    if (!treffer.length) {
      this.listEl.createDiv({ cls: "mms-chooser-group", text: t("Nichts gefunden.") });
      return;
    }
    let letzterTag = "";
    for (const s of treffer) {
      if (s.tag !== letzterTag) {
        letzterTag = s.tag;
        this.listEl.createDiv({ cls: "mms-chooser-group", text: `📅 ${s.tag}` });
      }
      const zeile = this.listEl.createDiv({ cls: "mms-tree-row is-file" });
      zeile.createSpan({ cls: "mms-tree-name", text: `🧩 ${s.titel || s.name}` });
      zeile.createSpan({ cls: "mms-tree-count", text: t("{0} Knoten", s.knoten) });
      zeile.setAttr("title", s.pfad);
      zeile.onclick = () => {
        this.close();
        this.opts.onPick(s);
      };
    }
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

class TextPromptModal extends Modal {
  private opts: TextPromptOptions;
  private value: string;
  private submitted = false;

  constructor(app: App, opts: TextPromptOptions) {
    super(app);
    this.opts = opts;
    this.value = opts.value ?? "";
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.addClass("mms-prompt");

    if (this.opts.compact) {
      // Kein Kopftext, kein Rand: nur Feld und Knöpfe, oben angedockt.
      this.containerEl.addClass("mms-modal-top");
      this.modalEl.addClass("mms-modal-compact");
      // Karte bei offener Tastatur sichtbar halten (CSS `mms-typing`, seit 1.26.3).
      document.body.addClass("mms-typing");
    } else {
      contentEl.createEl("h3", { text: this.opts.title });
      if (this.opts.description)
        contentEl.createEl("p", { cls: "mms-modal-hint", text: this.opts.description });
    }

    const input = this.opts.multiline
      ? contentEl.createEl("textarea", { cls: "mms-modal-input mms-modal-area" })
      : contentEl.createEl("input", { type: "text", cls: "mms-modal-input" });
    input.value = this.value;
    if (this.opts.placeholder) input.placeholder = this.opts.placeholder;

    /* Handschrift-Eingabe (Samsung S Pen & Co.):
       Das System bietet „mit Stift schreiben" nur in Feldern an, die sich wie
       gewoehnliche Textfelder verhalten — also Textauswahl erlauben, eigene
       Touch-Behandlung zulassen und die ueblichen Eingabe-Hinweise tragen. */
    input.setAttr("inputmode", "text");
    // „Fertig" statt Zeilenumbruch auf der Bildschirmtastatur, wenn die
    // Eingabetaste bestätigt — sonst sucht man den Knopf hinter der Tastatur.
    const enterSubmits = this.opts.submitOnEnter ?? !this.opts.multiline;
    input.setAttr("enterkeyhint", enterSubmits ? "done" : "enter");
    input.setAttr("autocapitalize", "sentences");
    input.setAttr("autocorrect", "on");
    input.setAttr("spellcheck", "true");
    input.addClass("mms-handwriting");

    input.addEventListener("input", () => (this.value = input.value));
    input.addEventListener("keydown", (ev: KeyboardEvent) => {
      if (ev.key === "Enter") {
        const confirm = enterSubmits ? !ev.shiftKey : ev.ctrlKey || ev.metaKey;
        if (confirm) {
          ev.preventDefault();
          this.submit();
          return;
        }
      }
      ev.stopPropagation();
    });

    if (this.opts.footerLink) {
      const link = contentEl.createDiv({ cls: "mms-modal-link" });
      link.setText(this.opts.footerLink.label);
      link.onclick = () => {
        const wert = this.value;
        this.submitted = true; // gilt als bestaetigt, nicht als Abbruch
        this.close();
        this.opts.footerLink?.onClick(wert);
      };
    }

    const row = contentEl.createDiv({ cls: "mms-modal-row" });
    if (this.opts.extraButton) {
      const extra = row.createEl("button", {
        text: this.opts.extraButton.label,
        cls: "mms-modal-extra",
      });
      extra.onclick = () => {
        const wert = this.value;
        // Gilt als bestätigt — sonst meldete onClose einen Abbruch.
        this.submitted = true;
        this.close();
        this.opts.extraButton?.onClick(wert);
      };
    }
    const ok = row.createEl("button", {
      text: this.opts.submitLabel ?? "Übernehmen",
      cls: "mod-cta",
    });
    ok.onclick = () => this.submit();
    const cancel = row.createEl("button", { text: t("Abbrechen") });
    cancel.onclick = () => this.close();

    window.setTimeout(() => {
      input.focus();
      // Bestehenden Text ans Ende stellen statt markieren: Wer nur ergänzen
      // will, löscht sonst mit dem ersten Zeichen alles.
      const end = input.value.length;
      try {
        input.setSelectionRange(end, end);
      } catch {
        /* bei manchen Feldtypen nicht möglich */
      }
    }, 30);
  }

  private submit(): void {
    this.submitted = true;
    this.close();
    this.opts.onSubmit(this.value);
  }

  onClose(): void {
    this.contentEl.empty();
    document.body.removeClass("mms-typing");
    // Auch Esc, die Android-Zurück-Taste und ein Tipp neben das Fenster
    // landen hier — dann gilt es als abgebrochen.
    if (!this.submitted) this.opts.onCancel?.();
  }
}

interface NotePickerOptions {
  title: string;
  /** Pfad, der NICHT angeboten wird (die eigene Karte). */
  exclude?: string;
  /** Other files than the notes (since 1.39.2) — e.g. the vault's .json files for importing settings. */
  files?: TFile[];
  /** Zweiter Wert: Stand des Häkchens (`check`), falls es eines gibt. */
  onChoose: (file: TFile, checked: boolean) => void | Promise<void>;
  /** Ein Häkchen im Fuß des Fensters — z. B. „Einbetten". */
  check?: { label: string; value: boolean };
  /**
   * Zusaetzliche Knoepfe links im Fuss — z. B. „Verknüpfung entfernen" oder
   * „Namen von Hand eingeben". Das Fenster schliesst sich vorher.
   */
  actions?: Array<{ label: string; onClick: () => void | Promise<void> }>;
  /**
   * Ordner wählen statt Notiz (seit 1.27.2): nur Ordner im Baum, jede Zeile
   * mit „Wählen“, im Fuß „Vault-Wurzel“. Bekommt den Pfad ("" = Wurzel).
   */
  ordnerWahl?: (pfad: string) => void | Promise<void>;
}

/**
 * Ordner sortieren wie Obsidians Dateiliste links: nach Namen, ohne Groß/klein,
 * Zahlen der Größe nach (`getSortedFolderItems` in Obsidian 1.15).
 */
const ORDNER_COLLATOR = new Intl.Collator(undefined, { usage: "sort", sensitivity: "base", numeric: true });
const ORDNER_SORT = (a: string, b: string): number => ORDNER_COLLATOR.compare(a, b);

/** Ein Ordner im Auswahlbaum. */
interface OrdnerKnoten {
  name: string;
  pfad: string;
  ordner: Map<string, OrdnerKnoten>;
  dateien: TFile[];
  /** Anzahl Notizen im Ordner UND allen Unterordnern. */
  gesamt: number;
}

/** Eine gezeichnete Zeile — fuer Pfeiltasten und Eingabetaste. */
interface BaumZeile {
  el: HTMLElement;
  file?: TFile;
  ordner?: OrdnerKnoten;
}

/**
 * Auswahlfenster fuer eine bestehende Notiz: **Suchfeld oben, Ordnerbaum
 * darunter** — wie Obsidians Dateiliste, mit Auf- und Zuklappen.
 *
 * ⚠️ Warum nicht Obsidians `FuzzySuggestModal` und schon gar kein `<datalist>`:
 * Auf Android zeigte die Datalist-Fassung nur eine nackte, ewig lange Liste
 * ohne Suchfeld direkt ueber der Tastatur (gemeldet 15.08.2026 mit Bildschirm-
 * foto). Ein Vault mit ein paar hundert Notizen ist so unbedienbar.
 *
 * Verhalten:
 * - **Ohne Suchbegriff** nur die Ordner der obersten Ebene, zugeklappt. Tippen
 *   auf einen Ordner klappt ihn auf (▸ / ▾).
 * - **Mit Suchbegriff** werden alle passenden Notizen gezeigt und die Ordner
 *   auf dem Weg dorthin automatisch aufgeklappt.
 * - Pfeiltasten wandern durch die sichtbaren Zeilen, Eingabetaste waehlt.
 */
export class NotePickerModal extends Modal {
  private opts: NotePickerOptions;
  private query = "";
  private offen = new Set<string>();
  private listEl!: HTMLElement;
  private infoEl!: HTMLElement;
  private zeilen: BaumZeile[] = [];
  private markiert = -1;
  private wurzel!: OrdnerKnoten;
  private checked = false;

  /** Bei sehr vielen Treffern nicht alles zeichnen — sonst ruckelt das Handy. */
  private static readonly MAX_TREFFER = 300;

  constructor(app: App, opts: NotePickerOptions) {
    super(app);
    this.opts = opts;
  }

  private static leererOrdner(name: string, pfad: string): OrdnerKnoten {
    return { name, pfad, ordner: new Map(), dateien: [], gesamt: 0 };
  }

  /** Baut den Ordnerbaum aus den Pfaden aller Notizen. */
  private baueBaum(): OrdnerKnoten {
    const wurzel = NotePickerModal.leererOrdner("", "");
    const dateien = (this.opts.files ?? this.app.vault.getMarkdownFiles())
      .filter((f) => f.path !== this.opts.exclude)
      .sort((a, b) => a.path.localeCompare(b.path, "de"));

    for (const f of dateien) {
      const teile = f.path.split("/");
      teile.pop(); // Dateiname
      let cur = wurzel;
      cur.gesamt++;
      let pfad = "";
      for (const t of teile) {
        pfad = pfad ? `${pfad}/${t}` : t;
        let next = cur.ordner.get(t);
        if (!next) {
          next = NotePickerModal.leererOrdner(t, pfad);
          cur.ordner.set(t, next);
        }
        next.gesamt++;
        cur = next;
      }
      cur.dateien.push(f);
    }
    // Ordnerwahl: auch Ordner ohne Notizen gehören in den Baum.
    if (this.opts.ordnerWahl)
      for (const f of this.app.vault.getAllLoadedFiles()) {
        if (!(f instanceof TFolder) || !f.path || f.path === "/") continue;
        let cur = wurzel;
        let pfad = "";
        for (const t of f.path.split("/")) {
          pfad = pfad ? `${pfad}/${t}` : t;
          let next = cur.ordner.get(t);
          if (!next) cur.ordner.set(t, (next = NotePickerModal.leererOrdner(t, pfad)));
          cur = next;
        }
      }
    return wurzel;
  }

  /** Alle Ordner, deren Pfad zum Suchbegriff passt (Ordnerwahl). */
  private ordnerTreffer(o: OrdnerKnoten, out: OrdnerKnoten[] = []): OrdnerKnoten[] {
    for (const u of o.ordner.values()) {
      if (u.pfad.toLowerCase().includes(this.query.toLowerCase())) out.push(u);
      this.ordnerTreffer(u, out);
    }
    return out;
  }

  private waehleOrdner(pfad: string): void {
    this.close();
    void this.opts.ordnerWahl?.(pfad);
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.addClass("mms-chooser");
    contentEl.createEl("h3", { text: this.opts.title });
    this.wurzel = this.baueBaum();

    const suche = contentEl.createEl("input", {
      type: "text",
      cls: "mms-modal-input",
      placeholder: this.opts.ordnerWahl
        ? t("Ordner suchen … (leer lassen = durchblättern)")
        : t("Notiz suchen … (leer lassen = Ordner durchblättern)"),
    });
    // Wie im Notizfeld: echtes Textfeld-Verhalten, damit Android Tastatur und
    // Stifteingabe anbietet.
    suche.setAttr("inputmode", "search");
    suche.setAttr("enterkeyhint", "go");
    suche.setAttr("autocapitalize", "off");
    suche.setAttr("autocorrect", "off");
    suche.setAttr("spellcheck", "false");
    suche.addClass("mms-handwriting");

    // ⚠️ Das Häkchen steht OBEN. Ein Tipp auf eine Notiz schließt das Fenster
    // sofort — unter der Liste sah es niemand, bevor es zu spät war
    // (Bedienprobe 12.10.2026: „add the option").
    if (this.opts.check) {
      const zeile = contentEl.createEl("label", { cls: "mms-modal-check" });
      const box = zeile.createEl("input", { type: "checkbox" });
      box.checked = this.checked = this.opts.check.value;
      box.onchange = () => (this.checked = box.checked);
      zeile.createSpan({ text: " " + this.opts.check.label });
    }

    this.infoEl = contentEl.createDiv({ cls: "mms-chooser-count" });
    this.listEl = contentEl.createDiv({ cls: "mms-chooser-list mms-tree" });

    suche.addEventListener("input", () => {
      this.query = suche.value.trim();
      this.markiert = -1;
      this.zeichne();
    });
    suche.addEventListener("keydown", (ev: KeyboardEvent) => {
      if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
        ev.preventDefault();
        this.bewege(ev.key === "ArrowDown" ? 1 : -1);
        return;
      }
      if (ev.key === "Enter") {
        ev.preventDefault();
        this.aktiviere(this.markiert >= 0 ? this.markiert : 0);
        return;
      }
      // Esc soll das Fenster schliessen — nicht an die Karte durchreichen.
      if (ev.key !== "Escape") ev.stopPropagation();
    });

    const fuss = contentEl.createDiv({ cls: "mms-modal-row" });
    if (this.opts.ordnerWahl) fuss.createEl("button", { text: t("／ (Vault-Wurzel)") }).onclick = () => this.waehleOrdner("");
    if (this.opts.actions?.length) {
      const links = fuss.createDiv({ cls: "mms-modal-actions" });
      for (const a of this.opts.actions) {
        const b = links.createEl("button", { text: a.label });
        b.onclick = () => {
          this.close();
          void a.onClick();
        };
      }
    }
    const abbrechen = fuss.createEl("button", { text: t("Abbrechen") });
    abbrechen.onclick = () => this.close();

    this.zeichne();
    window.setTimeout(() => suche.focus(), 30);
  }

  /** Passt eine Notiz zum Suchbegriff? Verglichen wird der ganze Pfad. */
  private passt(f: TFile): boolean {
    return f.path.toLowerCase().includes(this.query.toLowerCase());
  }

  private trefferIn(o: OrdnerKnoten): TFile[] {
    const out = o.dateien.filter((f) => this.passt(f));
    for (const u of o.ordner.values()) out.push(...this.trefferIn(u));
    return out;
  }

  private zeichne(): void {
    this.listEl.empty();
    this.zeilen = [];
    const suchmodus = this.query.length > 0;

    if (this.opts.ordnerWahl) {
      if (suchmodus) {
        const treffer = this.ordnerTreffer(this.wurzel).sort((a, b) => ORDNER_SORT(a.pfad, b.pfad));
        this.infoEl.setText(t("{0} Ordner gefunden", treffer.length));
        for (const o of treffer.slice(0, NotePickerModal.MAX_TREFFER)) this.ordnerZeile(o, 0, true);
      } else {
        this.infoEl.setText(t("Antippen klappt auf · „Wählen“ übernimmt den Ordner"));
        this.ordnerInhalt(this.wurzel, 0);
      }
    } else if (suchmodus) {
      const treffer = this.trefferIn(this.wurzel);
      this.infoEl.setText(
        treffer.length > NotePickerModal.MAX_TREFFER
          ? t("{0} Treffer — die ersten {1} werden gezeigt, Suche verfeinern", treffer.length, NotePickerModal.MAX_TREFFER)
          : t("{0} Treffer", treffer.length)
      );
      for (const f of treffer.slice(0, NotePickerModal.MAX_TREFFER)) {
        this.dateiZeile(f, 0, true);
      }
      if (!treffer.length) {
        this.listEl.createDiv({ cls: "mms-chooser-group", text: t("Nichts gefunden.") });
      }
    } else {
      this.infoEl.setText(t("{0} Notizen — Ordner antippen zum Aufklappen", this.wurzel.gesamt));
      this.ordnerInhalt(this.wurzel, 0);
    }

    if (this.zeilen.length) this.markiere(Math.min(Math.max(this.markiert, 0), this.zeilen.length - 1));
  }

  /** Zeichnet Unterordner und Dateien eines Ordners. */
  private ordnerInhalt(o: OrdnerKnoten, tiefe: number): void {
    for (const u of [...o.ordner.values()].sort((a, b) => ORDNER_SORT(a.name, b.name))) {
      this.ordnerZeile(u, tiefe, false);
      if (this.offen.has(u.pfad)) this.ordnerInhalt(u, tiefe + 1);
    }
    if (!this.opts.ordnerWahl) for (const f of o.dateien) this.dateiZeile(f, tiefe, false);
  }

  /** Eine Ordnerzeile: antippen klappt auf/zu; bei Ordnerwahl dazu „Wählen“. */
  private ordnerZeile(u: OrdnerKnoten, tiefe: number, mitPfad: boolean): void {
    const auf = this.offen.has(u.pfad);
    const row = this.listEl.createDiv({ cls: "mms-tree-row is-folder" });
    row.style.paddingLeft = `${8 + tiefe * 14}px`;
    row.createSpan({ cls: "mms-tree-chevron", text: auf ? "▾" : "▸" });
    row.createSpan({ cls: "mms-tree-name", text: mitPfad ? u.pfad : u.name });
    row.createSpan({ cls: "mms-tree-count", text: String(u.gesamt) });
    if (this.opts.ordnerWahl) {
      const w = row.createEl("button", { cls: "mms-tree-pick", text: t("Wählen") });
      w.onclick = (ev) => {
        ev.stopPropagation();
        this.waehleOrdner(u.pfad);
      };
    }
    row.onclick = () => {
      if (auf) this.offen.delete(u.pfad);
      else this.offen.add(u.pfad);
      this.markiert = -1;
      this.zeichne();
    };
    this.zeilen.push({ el: row, ordner: u });
  }

  private dateiZeile(f: TFile, tiefe: number, mitPfad: boolean): void {
    const row = this.listEl.createDiv({ cls: "mms-tree-row is-file" });
    row.style.paddingLeft = `${8 + tiefe * 14}px`;
    row.createSpan({ cls: "mms-tree-chevron", text: "·" });
    row.createSpan({ cls: "mms-tree-name", text: f.basename });
    // Im Suchmodus steht der Ordner dabei — sonst weiss man nicht, welche
    // von drei gleichnamigen Notizen man erwischt.
    if (mitPfad && f.parent?.path && f.parent.path !== "/")
      row.createSpan({ cls: "mms-tree-count", text: f.parent.path });
    row.onclick = () => this.waehle(f);
    this.zeilen.push({ el: row, file: f });
  }

  private markiere(i: number): void {
    for (const z of this.zeilen) z.el.removeClass("is-active");
    this.markiert = i;
    const z = this.zeilen[i];
    if (!z) return;
    z.el.addClass("is-active");
    z.el.scrollIntoView({ block: "nearest" });
  }

  private bewege(schritt: number): void {
    if (!this.zeilen.length) return;
    const next = (this.markiert + schritt + this.zeilen.length) % this.zeilen.length;
    this.markiere(next);
  }

  /** Eingabetaste: Datei waehlen bzw. Ordner auf-/zuklappen. */
  private aktiviere(i: number): void {
    const z = this.zeilen[i];
    if (!z) return;
    if (z.file) this.waehle(z.file);
    else z.el.click();
  }

  private waehle(f: TFile): void {
    this.close();
    void this.opts.onChoose(f, this.checked);
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

/* ------------------------------------------------------------------ */
/* Hilfsfunktionen                                                     */
/* ------------------------------------------------------------------ */

/** Notizname aus einem Vault-Pfad — ohne Ordner, ohne `.md`. */
function basenameOf(pfad: string): string {
  return pfad.split("/").pop()?.replace(/\.md$/, "") ?? pfad;
}

function isoToday(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** The MarkDown MindMap logo (two lines: MARK DOWN | MIND MAP) — first item of the map's toolbar in Obsidian. */
const LOGO_SVG = `<svg class="mms-logo" width="64" height="28" viewBox="147 228 286 125" role="img" aria-label="MarkDown MindMap"><defs> <style> .mmlogo-1{font-family:&apos;Segoe UI&apos;,system-ui,sans-serif;font-size:37px;font-weight:600;fill:currentColor;letter-spacing:2.923px} .mmlogo-2{font-family:&apos;Segoe UI&apos;,system-ui,sans-serif;font-size:37px;font-weight:600;fill:currentColor;letter-spacing:-0.666px} .mmlogo-3{fill:none;stroke:currentColor;stroke-width:2.5;stroke-linecap:round} .mmlogo-4{fill:none;stroke:#7cc24f;stroke-width:4.5} .mmlogo-5{fill:#fdf0e3;stroke:#f0953a;stroke-width:4.5} .mmlogo-6{fill:#edf6e6;stroke:#7cc24f;stroke-width:4.5} .mmlogo-7{font-family:&apos;Segoe UI&apos;,system-ui,sans-serif;font-size:25.5px;font-weight:600;fill:#0f2620;letter-spacing:1.504px} </style> </defs> <g id="Layer_1" data-name="Layer 1"> <text transform="matrix(1 0 0 1 149.875 268.625)" x="0" y="0" xml:space="preserve" class="mmlogo-1"><tspan x="0" y="0" textLength="116.282" lengthAdjust="spacingAndGlyphs">MARK</tspan></text> <text transform="matrix(1 0 0 1 149.875 341.625)" x="0" y="0" xml:space="preserve" class="mmlogo-2"><tspan x="0" y="0" textLength="115.58" lengthAdjust="spacingAndGlyphs">DOWN</tspan></text> <path d="M282.375 233.676 L282.375 344.625" class="mmlogo-3"/> <path d="M364.125 276.375 L364.125 302.021" class="mmlogo-4"/> <path d="M322.875 231.375 L405.375 231.375 C406.112 231.375 406.847 231.411 407.58 231.483 C408.314 231.556 409.042 231.664 409.764 231.807 C410.487 231.951 411.201 232.13 411.906 232.344 C412.612 232.558 413.305 232.806 413.985 233.088 C414.666 233.37 415.331 233.684 415.981 234.032 C416.631 234.379 417.263 234.758 417.875 235.167 C418.488 235.576 419.079 236.015 419.649 236.482 C420.218 236.95 420.764 237.444 421.285 237.965 C421.806 238.486 422.3 239.032 422.768 239.601 C423.235 240.171 423.674 240.762 424.083 241.375 C424.492 241.987 424.871 242.619 425.218 243.269 C425.566 243.918 425.88 244.584 426.162 245.265 C426.444 245.945 426.692 246.638 426.906 247.344 C427.12 248.049 427.299 248.763 427.443 249.485 C427.586 250.208 427.694 250.936 427.767 251.67 C427.839 252.403 427.875 253.138 427.875 253.875 C427.875 254.612 427.839 255.347 427.767 256.08 C427.694 256.814 427.586 257.542 427.443 258.265 C427.299 258.987 427.12 259.701 426.906 260.406 C426.692 261.112 426.444 261.805 426.162 262.485 C425.88 263.166 425.566 263.832 425.218 264.481 C424.871 265.131 424.492 265.763 424.083 266.375 C423.674 266.988 423.235 267.579 422.768 268.149 C422.3 268.718 421.806 269.264 421.285 269.785 C420.764 270.306 420.218 270.8 419.649 271.268 C419.079 271.735 418.488 272.174 417.875 272.583 C417.263 272.992 416.631 273.371 415.981 273.718 C415.331 274.066 414.666 274.38 413.985 274.662 C413.305 274.944 412.612 275.192 411.906 275.406 C411.201 275.62 410.487 275.799 409.764 275.943 C409.042 276.086 408.314 276.194 407.58 276.267 C406.847 276.339 406.112 276.375 405.375 276.375 L322.875 276.375 C322.138 276.375 321.403 276.339 320.67 276.267 C319.936 276.194 319.208 276.086 318.485 275.943 C317.763 275.799 317.049 275.62 316.344 275.406 C315.638 275.192 314.945 274.944 314.265 274.662 C313.584 274.38 312.918 274.066 312.269 273.718 C311.619 273.371 310.987 272.992 310.375 272.583 C309.762 272.174 309.171 271.735 308.601 271.268 C308.032 270.8 307.486 270.306 306.965 269.785 C306.444 269.264 305.95 268.718 305.482 268.149 C305.015 267.579 304.576 266.988 304.167 266.375 C303.758 265.763 303.379 265.131 303.032 264.481 C302.684 263.832 302.37 263.166 302.088 262.485 C301.806 261.805 301.558 261.112 301.344 260.406 C301.13 259.701 300.951 258.987 300.807 258.265 C300.664 257.542 300.556 256.814 300.483 256.08 C300.411 255.347 300.375 254.612 300.375 253.875 C300.375 253.138 300.411 252.403 300.483 251.67 C300.556 250.936 300.664 250.208 300.807 249.485 C300.951 248.763 301.13 248.049 301.344 247.344 C301.558 246.638 301.806 245.945 302.088 245.265 C302.37 244.584 302.684 243.918 303.032 243.269 C303.379 242.619 303.758 241.987 304.167 241.375 C304.576 240.762 305.015 240.171 305.482 239.601 C305.95 239.032 306.444 238.486 306.965 237.965 C307.486 237.444 308.032 236.95 308.601 236.482 C309.171 236.015 309.762 235.576 310.375 235.167 C310.987 234.758 311.619 234.379 312.269 234.032 C312.918 233.684 313.584 233.37 314.265 233.088 C314.945 232.806 315.638 232.558 316.344 232.344 C317.049 232.13 317.763 231.951 318.485 231.807 C319.208 231.664 319.936 231.556 320.67 231.483 C321.403 231.411 322.138 231.375 322.875 231.375 Z" class="mmlogo-5"/> <path d="M331.875 304.125 L396.375 304.125 C397.112 304.125 397.847 304.161 398.58 304.233 C399.314 304.306 400.042 304.414 400.765 304.557 C401.487 304.701 402.201 304.88 402.906 305.094 C403.612 305.308 404.305 305.556 404.985 305.838 C405.666 306.12 406.332 306.434 406.981 306.782 C407.631 307.129 408.263 307.508 408.875 307.917 C409.488 308.326 410.079 308.765 410.649 309.232 C411.218 309.7 411.764 310.194 412.285 310.715 C412.806 311.236 413.3 311.782 413.768 312.351 C414.235 312.921 414.674 313.512 415.083 314.125 C415.492 314.737 415.871 315.369 416.218 316.019 C416.566 316.668 416.88 317.334 417.162 318.015 C417.444 318.695 417.692 319.388 417.906 320.094 C418.12 320.799 418.299 321.513 418.443 322.235 C418.586 322.958 418.694 323.686 418.767 324.42 C418.839 325.153 418.875 325.888 418.875 326.625 C418.875 327.362 418.839 328.097 418.767 328.83 C418.694 329.564 418.586 330.292 418.443 331.015 C418.299 331.737 418.12 332.451 417.906 333.156 C417.692 333.862 417.444 334.555 417.162 335.235 C416.88 335.916 416.566 336.582 416.218 337.231 C415.871 337.881 415.492 338.513 415.083 339.125 C414.674 339.738 414.235 340.329 413.768 340.899 C413.3 341.468 412.806 342.014 412.285 342.535 C411.764 343.056 411.218 343.55 410.649 344.018 C410.079 344.485 409.488 344.924 408.875 345.333 C408.263 345.742 407.631 346.121 406.981 346.468 C406.332 346.816 405.666 347.13 404.985 347.412 C404.305 347.694 403.612 347.942 402.906 348.156 C402.201 348.37 401.487 348.549 400.765 348.693 C400.042 348.836 399.314 348.944 398.58 349.017 C397.847 349.089 397.112 349.125 396.375 349.125 L331.875 349.125 C331.138 349.125 330.403 349.089 329.67 349.017 C328.936 348.944 328.208 348.836 327.485 348.693 C326.763 348.549 326.049 348.37 325.344 348.156 C324.638 347.942 323.945 347.694 323.265 347.412 C322.584 347.13 321.918 346.816 321.269 346.468 C320.619 346.121 319.987 345.742 319.375 345.333 C318.762 344.924 318.171 344.485 317.601 344.018 C317.032 343.55 316.486 343.056 315.965 342.535 C315.444 342.014 314.95 341.468 314.482 340.899 C314.015 340.329 313.576 339.738 313.167 339.125 C312.758 338.513 312.379 337.881 312.032 337.231 C311.684 336.582 311.37 335.916 311.088 335.235 C310.806 334.555 310.558 333.862 310.344 333.156 C310.13 332.451 309.951 331.737 309.807 331.015 C309.664 330.292 309.556 329.564 309.483 328.83 C309.411 328.097 309.375 327.362 309.375 326.625 C309.375 325.888 309.411 325.153 309.483 324.42 C309.556 323.686 309.664 322.958 309.807 322.235 C309.951 321.513 310.13 320.799 310.344 320.094 C310.558 319.388 310.806 318.695 311.088 318.015 C311.37 317.334 311.684 316.668 312.032 316.019 C312.379 315.369 312.758 314.737 313.167 314.125 C313.576 313.512 314.015 312.921 314.482 312.351 C314.95 311.782 315.444 311.236 315.965 310.715 C316.486 310.194 317.032 309.7 317.601 309.232 C318.171 308.765 318.762 308.326 319.375 307.917 C319.987 307.508 320.619 307.129 321.269 306.782 C321.918 306.434 322.584 306.12 323.265 305.838 C323.945 305.556 324.638 305.308 325.344 305.094 C326.049 304.88 326.763 304.701 327.485 304.557 C328.208 304.414 328.936 304.306 329.67 304.233 C330.403 304.161 331.138 304.125 331.875 304.125 Z" class="mmlogo-6"/> <text transform="matrix(1 0 0 1 326.695 263.625)" x="0" y="0" xml:space="preserve" class="mmlogo-7"><tspan x="0" y="0">MIND</tspan></text> <text transform="matrix(1 0 0 1 334.066 336.375)" x="0" y="0" xml:space="preserve" class="mmlogo-7"><tspan x="0" y="0">MAP</tspan></text> </g> </svg>`;
