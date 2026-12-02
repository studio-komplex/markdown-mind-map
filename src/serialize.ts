/**
 * Uebersetzung Mind Map <-> Markdown.
 *
 * Die erzeugte Notiz hat vier Teile:
 *   1. Frontmatter (vorhandene Felder des Nutzers bleiben erhalten)
 *   2. ```mermaid mindmap```-Block  -> in Obsidian sofort sichtbar
 *   3. Gliederung als Sprungmarken-Liste (Vault-Regel)  -> such- und verlinkbar
 *   4. `%% mindmap-studio:v1 ... %%` -> Maschinendaten (Positionen, Farben, IDs)
 *
 * Bei `doc.sync` gehoert zusaetzlich der eigene TEXT der Notiz zur Karte
 * (Ueberschriften, Absaetze, Punkte) — den Abgleich macht `notesync.ts`.
 *
 * Fehlt Teil 4 (z. B. weil der Nutzer die Mindmap von Hand geschrieben hat),
 * wird die Map aus der Gliederung bzw. aus dem Mermaid-Block rekonstruiert.
 * So laesst sich JEDE bestehende Mermaid-Mindmap im Vault visuell weiterbauen.
 */

import {
  BRANCH_COLORS,
  CrossLink,
  LayoutMode,
  MindMapDoc,
  MindNode,
  NodeShape,
  NodeSide,
  childrenOf,
  colorOf,
  emptyDoc,
  looseNodes,
  newId,
  rootNode,
  sanitize,
  einzeilig,
  NodeSize,
} from "./model";
import { LOOSE_TITLE, NoteMirror, PullResult, looseTitle, mirrorOf, pullNote, syncNote } from "./notesync";
import { t } from "./i18n";

/**
 * Kennzeile des Maschinenblocks.
 *
 * ⚠️ Das `%%` MUSS allein auf seiner Zeile stehen — steht Text dahinter
 * (`%% mindmap-studio:v1`), liest Obsidian das als *einzeiligen* Kommentar und
 * zeigt den ganzen Rest als normalen Notiztext an (so geschehen am 31.07.).
 */
export const DATA_MARKER = "mindmap-studio:v1";
/** Für Plugin und Selbsttest: dieselbe Abgleich-Einstellung wie hier drin. */
export { configureNoteSync } from "./notesync";
export const DATA_OPEN = `%%\n${DATA_MARKER}`;
export const DATA_CLOSE = "%%";

/**
 * Grenzen des **vom Plugin verwalteten Bereichs**.
 *
 * ⚠️ Alles zwischen diesen Marken wird bei jedem Speichern neu geschrieben —
 * alles ausserhalb bleibt unangetastet. Ohne diese Grenze baute das Plugin die
 * ganze Datei neu und **loeschte eigenen Text des Nutzers** (gemeldet
 * 10.08.2026: ein Traumprotokoll zwischen Ueberschrift und Mermaid-Block war
 * nach dem naechsten Zeichnen verschwunden).
 *
 * Die Marken sind einzeilige Obsidian-Kommentare, in der Lese-Ansicht also
 * unsichtbar.
 */
export const REGION_START =
  "%% mindmap-studio ⬇ automatisch erzeugt — Text außerhalb bleibt erhalten %%";
/**
 * Seit 1.27.0 für NEUE Karten: englische Marke, kein Banner (Wunsch 09.11.2026).
 * Bestehende Notizen behalten Marke und Banner — sie ändern sich nicht.
 */
export const REGION_START_EN = "%% mindmap-studio ⬇ auto-generated — text outside is kept %%";
export const REGION_END = "%% mindmap-studio ⬆ %%";
/**
 * Ueberschrift, unter der lose Zweige in Mermaid und Gliederung erscheinen.
 *
 * ⚠️ Eine Mermaid-Mindmap vertraegt **genau eine Wurzel**. Ein zweiter Knoten
 * auf oberster Ebene ist ein Parse-Fehler und Obsidian zeigt statt der Karte
 * „Error parsing Mermaid diagram". Lose Zweige haengen deshalb sichtbar unter
 * einem Sammelast — ehrlicher als sie wegzulassen und ungefaehrlicher als sie
 * unter die echten Aeste zu mischen.
 *
 * Beim Einlesen gewinnt ohnehin der %%-Datenblock; nur wenn der fehlt, kommen
 * sie als gewoehnlicher Ast unter dieser Ueberschrift zurueck.
 */
const LOOSE_HEADING = LOOSE_TITLE;
const OUTLINE_HEADING = "## 🔖 Gliederung (Sprungmarken)";
const NOTES_HEADING = "## 📝 Knoten-Notizen";
const BANNER =
  "> 🤖 **Mind Map Studio** · Diese Notiz wird beim Zeichnen automatisch geschrieben. " +
  "Zum visuellen Weiterbauen: Datei-Rechtsklick → **„🧠 In Mind Map Studio öffnen“**.";

/* ------------------------------------------------------------------ */
/* Doc -> Markdown                                                     */
/* ------------------------------------------------------------------ */

/** Entfernt Markdown-Syntax, die den Mermaid-Parser stoert. */
function plainText(text: string): string {
  return text
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2")
    .replace(/\[\[([^\]]+)\]\]/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|__)(.*?)\1/g, "$2")
    .replace(/(\*|_)(.*?)\1/g, "$2")
    .replace(/`/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Zeichen maskieren, die der Mermaid-Parser sonst als Syntax liest.
 * Reihenfolge zaehlt: erst die Raute (sonst wuerde sie die gleich erzeugten
 * Entities selbst wieder zerlegen), dann das Anfuehrungszeichen.
 *
 * Belegt mit `tools/mermaid-probe.mjs` gegen Mermaid 11: ein echtes `"` im
 * Label ist ein Parse-Fehler, `#quot;` ist gueltig; Klammern, eckige und
 * geschweifte Klammern, `|`, `\`, `%`, `€` und Emoji sind INNERHALB von
 * `["…"]` unproblematisch.
 */
function mermaidEscape(text: string): string {
  return text.replace(/#/g, "#35;").replace(/"/g, "#quot;");
}

/**
 * Braucht dieses Label eine Anfuehrungszeichen-Verpackung?
 *
 * Bewusst knapp gehalten: gegen Mermaid 11 gemessen sind Bindestrich,
 * Doppelpunkt, Semikolon, `&`, `%`, `€`, `#`, `|`, `/`, `<`, `>`, Apostroph,
 * Backtick, Emoji und fuehrende Ziffern in nackten Labels **gueltig**. Nur die
 * Klammer-Familie und `"` schliessen eine Form vorzeitig. Alles andere zu
 * verpacken wuerde den Mermaid-Block ohne Not unleserlich machen.
 */
function needsQuoting(text: string): boolean {
  return (
    /[()[\]{}"]/.test(text) ||
    /^::/.test(text) || // Mermaids Klassen-/Icon-Syntax
    // ⚠️ Ein nacktes Label, das mit dem WORT „mindmap" beginnt, liest Mermaid
    // als Schluesselwort (Lexer-Regel `/^mindmap\b/i`) — „MindMap Studio" als
    // Astname ergab „Parse error … got 'MINDMAP'" (gemeldet 12.10.2026).
    // `%%` am Anfang waere ein Kommentar: der Ast fehlte dann stillschweigend.
    /^(?:mindmap\b|%%)/i.test(text) ||
    /#\w+;/.test(text) // saehe aus wie eine HTML-Entity
  );
}

/**
 * Ein Label so verpacken, dass Mermaid es sicher frisst.
 *
 * ⚠️ Der erste Bau schrieb `root((Titel (mit Klammern)))` — die Klammern aus
 * dem Titel schlossen die Form vorzeitig und Obsidian zeigte statt der Karte
 * „Error parsing Mermaid diagram". Deshalb wird jede unsichere Wurzel jetzt
 * als `root(("…"))` geschrieben.
 *
 * ⚠️ Die Verpackung darf die Form nicht verbiegen. Bis 1.6.1 wurde JEDES
 * unsichere Label als `["…"]` geschrieben — also **eckig**. Solange eckig
 * nichts bedeutete, fiel das nicht auf; seit der Nutzer die Form waehlen kann
 * (1.7.0), erschien eine runde Blase mit einer Klammer im Text im
 * Mermaid-Block faelschlich als Kasten. Mit `tools/mermaid-probe.mjs` gegen
 * Mermaid 11 gemessen: `("…")` und `(("…"))` sind gueltig — die
 * Anfuehrungszeichen passen also in jede Form.
 *
 * Die Wurzel bleibt immer `root((…))`. Das verlangt der Parser; eine eckige
 * Wurzel gibt es im Mermaid-Block deshalb nicht, im Editor sehr wohl.
 */
function mermaidLabel(text: string, shape: NodeShape | undefined, isRoot: boolean): string {
  const clean = plainText(text) || "…";
  const escaped = mermaidEscape(clean);
  const quote = needsQuoting(clean);
  if (isRoot) return quote ? `root(("${escaped}"))` : `root((${clean}))`;
  const body = quote ? `"${escaped}"` : clean;
  switch (shape) {
    case "box":
      return `[${body}]`;
    case "ellipse":
      return `((${body}))`;
    // `leaf` (`)X(`) kommt nur aus Fremd-Importen und ist mit
    // Anfuehrungszeichen ungeprueft — dann lieber die runde Form.
    case "leaf":
      return quote ? `(${body})` : `)${clean}(`;
    default:
      return quote ? `(${body})` : clean;
  }
}

function mermaidBlock(doc: MindMapDoc, looseWord = LOOSE_HEADING): string {
  const lines: string[] = ["```mermaid", "mindmap"];
  const root = rootNode(doc);
  const visit = (node: MindNode, depth: number) => {
    const indent = "  ".repeat(depth + 1);
    // ⚠️ `root((…))` NUR fuer die echte Wurzel. Ein loser Zweig hat ebenfalls
    // `parent === null`; mit der alten Pruefung bekam er eine zweite
    // `root((…))`-Zeile — und zwei Wurzeln sind ein Mermaid-Parse-Fehler
    // (gemessen 25.08.2026 im Simulator).
    // Ein Kaestchen kennt Mermaid nicht — also steht es als Zeichen vor dem Text.
    const haken = node.check === undefined ? "" : node.check ? "☑ " : "☐ ";
    lines.push(indent + mermaidLabel(haken + node.text, node.shape, node.id === root.id));
    for (const c of childrenOf(doc, node.id)) visit(c, depth + 1);
  };
  visit(root, 0);

  const lose = looseNodes(doc);
  if (lose.length) {
    lines.push("    " + mermaidLabel(looseWord, undefined, false));
    for (const l of lose) visit(l, 2);
  }

  lines.push("```");
  return lines.join("\n");
}

/** Zeilentext fuer die Gliederung — hier bleibt der Markdown des Nutzers erhalten. */
function outlineLabel(node: MindNode): string {
  const text = node.text.replace(/\r?\n/g, " ").trim() || "…";
  if (node.link) {
    const target = node.link.replace(/[[\]|]/g, "").trim();
    if (target) return plainText(text) === target ? `[[${target}]]` : `[[${target}|${text}]]`;
  }
  return text;
}

/**
 * New maps (since 1.31.0): section headings in the chosen interface language;
 * the outline sits in an Obsidian fold-out box, closed by default. Existing maps
 * keep their German headings — they must not change.
 */
function outlineBlock(doc: MindMapDoc, neu = false, looseWord = LOOSE_HEADING): string {
  const lines: string[] = [neu ? `> [!abstract]- ${t("🔖 Gliederung (Sprungmarken)")}` : OUTLINE_HEADING, ""];
  const root = rootNode(doc);
  const visit = (node: MindNode, depth: number) => {
    const indent = "\t".repeat(depth);
    const label = depth === 0 ? `**${outlineLabel(node)}**` : outlineLabel(node);
    lines.push(`${indent}- ${label}`);
    for (const c of childrenOf(doc, node.id)) visit(c, depth + 1);
  };
  visit(root, 0);

  const lose = looseNodes(doc);
  if (lose.length) {
    lines.push("\t- *" + looseWord + "*");
    for (const l of lose) visit(l, 2);
  }

  return neu ? [lines[0], ...lines.slice(2).map((l) => `> ${l}`)].join("\n") : lines.join("\n");
}

function notesBlock(doc: MindMapDoc, neu = false): string {
  const withNotes = doc.nodes.filter((n) => (n.note ?? "").trim().length > 0);
  if (!withNotes.length) return "";
  const lines: string[] = [neu ? `## ${t("📝 Knoten-Notizen")}` : NOTES_HEADING, ""];
  for (const n of withNotes) {
    lines.push(`### ${plainText(n.text) || "…"}`);
    lines.push((n.note ?? "").trim());
    lines.push("");
  }
  return lines.join("\n").trimEnd();
}

function crossLinkBlock(doc: MindMapDoc, neu = false): string {
  if (!doc.links.length) return "";
  const byId = new Map(doc.nodes.map((n) => [n.id, n]));
  const lines: string[] = [`## ${neu ? t("🔗 Querverbindungen") : "🔗 Querverbindungen"}`, ""];
  for (const l of doc.links) {
    const a = byId.get(l.from);
    const b = byId.get(l.to);
    if (!a || !b) continue;
    const label = l.label ? ` — *${l.label}*` : "";
    lines.push(`- ${plainText(a.text)} ↔ ${plainText(b.text)}${label}`);
  }
  return lines.length > 2 ? lines.join("\n") : "";
}

/** Kompaktes, diff-freundliches JSON: eine Zeile pro Knoten. */
function dataBlock(doc: MindMapDoc): string {
  const nodeLine = (n: MindNode) => {
    const o: Record<string, unknown> = {
      id: n.id,
      t: n.text,
      p: n.parent,
      x: Math.round(n.x),
      y: Math.round(n.y),
      o: n.order,
    };
    if (n.color) o.c = n.color;
    if (n.shape && n.shape !== "pill") o.s = n.shape;
    if (n.size) o.z = n.size;
    if (n.icon) o.i = n.icon;
    if (n.edgeText) o.e = n.edgeText;
    if (n.collapsed) o.f = true;
    if (n.link) o.l = n.link;
    if (n.side) o.d = n.side; // d = direction (links/rechts)
    if (n.note && n.note.trim()) o.n = n.note;
    if (n.noteRef) o.r = n.noteRef; // r = Referenz: wohin eingetragen wurde
    if (n.loose) o.lo = true; // lo = lose, haengt an keinem Baum
    if (n.kind) o.k = n.kind === "text" ? "t" : "b"; // k = wie er im Text steht
    if (n.check !== undefined) o.ck = n.check ? 1 : 0; // ck = Kaestchen: offen / abgehakt
    if (n.embed) o.em = true; // em = die verknuepfte Notiz ist eingebettet
    if (n.share) o.sh = true; // sh = die Aeste hier werden der verknuepften Notiz angeboten
    if (n.src) o.sr = n.src; // sr = Knoten-ID in der eingebetteten Karte
    if (n.guest) o.g = 1; // g = Gast: stammt aus der anderen Karte der Einbettung
    if (n.hl) o.hl = n.hl[0]; // hl = hervorgehoben: f = gefuellt, r = roter Rand, o = ausdruecklich normal
    if (n.nt) o.nt = 1; // nt = aus dem Text der Notiz entstanden
    return JSON.stringify(o);
  };
  const head =
    `{"v":1,"title":${JSON.stringify(doc.title)},"layout":${JSON.stringify(doc.layout)},` +
    (doc.sync ? `"sync":true,` : "") +
    (doc.hosts?.length ? `"hosts":${JSON.stringify(doc.hosts)},` : "") +
    (doc.noGuests ? `"ng":true,` : "") +
    (doc.looseForm === 2 ? `"lf":2,` : "") +
    (doc.headStart === 2 ? `"hs":2,` : "");
  const nodes = doc.nodes.map(nodeLine).join(",\n");
  const links = JSON.stringify(doc.links ?? []);
  return [
    DATA_OPEN,
    head,
    '"nodes":[',
    nodes,
    "],",
    `"links":${links}}`,
    DATA_CLOSE,
  ].join("\n");
}

/**
 * Frontmatter des bestehenden Dokuments uebernehmen. Pflicht ist nur
 * `mindmap-studio: true` — daran erkennt das Plugin eine Karte.
 *
 * Seit 1.24.0 (Wunsch 22.10.2026) kommen `typ`, `tags`, `erstellt` und
 * `aktualisiert` nicht mehr dazu: Wer sie loescht, bekommt sie nicht zurueck.
 * Steht `aktualisiert` schon da, wird es weiter nachgefuehrt — bestehende
 * Notizen verhalten sich wie bisher.
 */
function buildFrontmatter(existing: string | null, doc: MindMapDoc, today: string): string {
  const out = existing ? existing.split(/\r?\n/) : [];
  const idx = out.findIndex((l) => /^aktualisiert\s*:/i.test(l));
  if (idx >= 0) out[idx] = `aktualisiert: ${today}`;
  if (!out.some((l) => /^mindmap-studio\s*:/i.test(l))) out.push("mindmap-studio: true");
  return ["---", ...out.filter((l) => l.trim().length > 0), "---"].join("\n");
}

export interface RenderOptions {
  /** Frontmatter der bestehenden Datei (ohne die `---`-Zeilen). */
  existingFrontmatter?: string | null;
  /** Datum im Format YYYY-MM-DD. */
  today: string;
  /**
   * Nur bei `doc.sync`: Abbild des zuletzt gelesenen Texts (aus
   * `pullMarkdown`). Fehlt es, gilt der Datenblock der Datei als Stand.
   */
  mirror?: NoteMirror;
}

/** Der Teil, den das Plugin besitzt — zwischen den beiden Marken. */
/**
 * Titel und Knotentexte einzeilig machen — die EINE Stelle vor dem Schreiben.
 *
 * ⚠️ Muss ganz am Anfang stehen, nicht mittendrin: Die Überschrift wird
 * frueher gebaut als der verwaltete Bereich. Wer nur dort bereinigt, hat den
 * Umbruch in der Überschrift immer noch drin — und genau die haengt bei jedem
 * Speichern eine Zeile an die Notiz (Falle 17).
 *
 * Das Dokument wird dabei mitbereinigt, damit der Umbruch beim naechsten Laden
 * nicht wieder auftaucht.
 */
function normalisiereTexte(doc: MindMapDoc): void {
  doc.title = einzeilig(doc.title);
  for (const n of doc.nodes) n.text = einzeilig(n.text);
}

/**
 * Neue Form (englische Marke, ohne Banner): Notizen, die sie schon tragen, und
 * Notizen, die noch nie eine Karte waren (keine alte Marke, kein Banner, kein
 * Datenblock). Alles andere ist eine bestehende Karte und bleibt, wie es ist.
 */
function neueForm(body: string): boolean {
  if (body.includes(REGION_START_EN)) return true;
  return !body.includes(REGION_START) && !body.includes("> 🤖 **Mind Map Studio**") && !DATA_HEAD_RE.test(body);
}

/** `looseWord` = word for loose branches (`looseTitle`): the one the note already uses, else the interface language. */
function managedRegion(doc: MindMapDoc, neu = true, looseWord = LOOSE_HEADING): string {
  const parts: string[] = neu
    ? [REGION_START_EN, "", mermaidBlock(doc, looseWord), "", outlineBlock(doc, true, looseWord)]
    : [REGION_START, "", BANNER, "", mermaidBlock(doc, looseWord), "", outlineBlock(doc, false, looseWord)];
  const cross = crossLinkBlock(doc, neu);
  if (cross) parts.push("", cross);
  const notes = notesBlock(doc, neu);
  if (notes) parts.push("", notes);
  // New maps (since 1.31.0): the data block inside an HTML comment, so every
  // Markdown viewer hides it. Inside it stays the same %% block the reader
  // looks for; "-->" in a text is written as JSON ">" so it can't end the comment.
  if (neu) parts.push("", "<!--", dataBlock(doc).replace(/-->/g, "--\\u003e"), "-->", "", REGION_END);
  else parts.push("", dataBlock(doc), "", REGION_END);
  return parts.join("\n");
}

/** Ganze Datei erzeugen — fuer frisch angelegte Notizen. */
export function docToMarkdown(doc: MindMapDoc, opts: RenderOptions): string {
  normalisiereTexte(doc);
  const frontmatter = buildFrontmatter(opts.existingFrontmatter ?? null, doc, opts.today);
  // Abgeglichen: die Aeste stehen auch als Text da. (Erst der Text, dann der
  // Bereich — der Abgleich legt fest, wie die Knoten im Text stehen.)
  const kopf = doc.sync ? syncNote("", doc, mirrorOf(doc, true)).text : `# 🧠 ${doc.title}\n\n`;
  return `${frontmatter}\n\n${kopf}${managedRegion(doc, true, looseTitle(kopf))}\n`;
}

/* ------------------------------------------------------------------ */
/* Abgleich mit dem Text der Notiz (doc.sync)                           */
/* ------------------------------------------------------------------ */

/** Alles nach dem Frontmatter. */
function bodyOf(md: string): string {
  const m = md.match(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/);
  return m ? md.slice(m[0].length) : md;
}

/**
 * Der eigene Text der Notiz: alles ausserhalb des verwalteten Bereichs.
 * Text HINTER dem Bereich rueckt dabei nach vorn — der Bereich steht bei
 * abgeglichenen Notizen immer am Ende („Text oben, Karte unten").
 */
function ownText(body: string): string {
  const r = findManagedRegion(body);
  if (!r) return body;
  const davor = body.slice(0, r.start);
  const danach = body.slice(r.end).replace(/^\s+/, "");
  return danach ? `${davor.replace(/\s*$/, "\n\n")}${danach}` : davor;
}

/**
 * Der Stand, gegen den der Text gelesen wird.
 *
 * Schreibt das Plugin, stehen Text und Datenblock zueinander passend in der
 * Datei. Weicht der Text spaeter vom Datenblock ab, hat der Nutzer geschrieben
 * — auch wenn die Karte dabei gar nicht offen war.
 *
 * ⚠️ Das gilt nur, wenn der Datenblock selbst schon abgeglichen war. Sonst
 * haben Text und Karte nichts miteinander zu tun (Abgleich gerade erst
 * eingeschaltet): dann wird zusammengelegt, nie geloescht.
 */
function standOf(body: string, doc: MindMapDoc): NoteMirror {
  const daten = parseDataBlock(body);
  return daten?.sync ? mirrorOf(daten) : mirrorOf(doc, true);
}

/**
 * Notiz -> Karte: uebernimmt, was im Text der Datei geaendert wurde.
 *
 * `mirror` = Abbild des vorigen Aufrufs, solange die Datei seither nur vom
 * Nutzer veraendert wurde; sonst weglassen.
 */
export function pullMarkdown(md: string, doc: MindMapDoc, mirror?: NoteMirror): PullResult {
  const body = bodyOf(readable(md));
  return pullNote(ownText(body), doc, mirror ?? standOf(body, doc));
}

/** Der rohe Datenblock — zum Vergleich, ob ein ANDERER die Karte geschrieben hat. */
export function dataBlockOf(md: string): string {
  const head = md.match(DATA_HEAD_RE);
  if (!head || head.index === undefined) return "";
  const from = head.index + head[0].length;
  const end = md.indexOf(`\n${DATA_CLOSE}`, from);
  return end < 0 ? md.slice(from) : md.slice(from, end);
}

/* ------------------------------------------------------------------ */
/* Bestehende Datei aktualisieren, ohne fremden Text zu verlieren      */
/* ------------------------------------------------------------------ */

/**
 * Findet den verwalteten Bereich im Text.
 *
 * Erst nach den Marken suchen. Fehlen sie (Datei stammt aus einer aelteren
 * Fassung), wird der zusammenhaengende Bereich der bekannten Bloecke bestimmt:
 * vom Banner bzw. Mermaid-Block bis zum Ende des Datenblocks. So bekommen auch
 * Altdateien beim naechsten Speichern ihre Marken — und der Text davor und
 * danach bleibt erhalten.
 */
function findManagedRegion(body: string): { start: number; end: number } | null {
  let s = body.indexOf(REGION_START);
  if (s < 0) s = body.indexOf(REGION_START_EN);
  if (s >= 0) {
    const e = body.indexOf(REGION_END, s);
    if (e >= 0) return { start: s, end: e + REGION_END.length };
    return { start: s, end: body.length };
  }

  // --- Altdatei: Anfang des ersten bekannten Blocks suchen ---
  const kandidaten: number[] = [];
  const banner = body.indexOf("> 🤖 **Mind Map Studio**");
  if (banner >= 0) kandidaten.push(banner);
  const mermaid = body.search(/```mermaid\s*\r?\n\s*mindmap/);
  if (mermaid >= 0) kandidaten.push(mermaid);
  const outline = body.indexOf("## 🔖 Gliederung");
  if (outline >= 0) kandidaten.push(outline);
  const daten = body.search(DATA_HEAD_RE);
  if (daten >= 0) kandidaten.push(daten === 0 ? 0 : daten + 1); // führendes \n überspringen
  if (!kandidaten.length) return null;
  const start = Math.min(...kandidaten);

  // --- Ende: hinter dem schliessenden %% des Datenblocks ---
  let end = body.length;
  if (daten >= 0) {
    const nachKopf = body.search(DATA_HEAD_RE) + (body.match(DATA_HEAD_RE) ?? [""])[0].length;
    const schluss = body.indexOf(`\n${DATA_CLOSE}`, nachKopf);
    if (schluss >= 0) end = schluss + 1 + DATA_CLOSE.length;
  } else {
    // Kein Datenblock: bis zum Ende der Gliederung bzw. des Mermaid-Blocks
    const nachOutline = outline >= 0 ? body.indexOf("\n## ", outline + 5) : -1;
    if (nachOutline >= 0) end = nachOutline;
    else if (mermaid >= 0) {
      const zu = body.indexOf("```", body.indexOf("\n", mermaid) + 1);
      if (zu >= 0) end = zu + 3;
    }
  }
  return { start, end: Math.max(end, start) };
}

/**
 * Schreibt die Karte in eine **bestehende** Datei — und laesst alles stehen,
 * was nicht zum Plugin gehoert.
 *
 * Erhalten bleiben: Frontmatter-Felder des Nutzers, die Ueberschrift, und
 * jeder Text vor oder nach dem verwalteten Bereich. Nur die Ueberschrift wird
 * nachgezogen, wenn sich der Titel der Karte geaendert hat.
 */
export function applyToMarkdown(existing: string, doc: MindMapDoc, opts: RenderOptions): string {
  existing = readable(existing); // nie in eine Datei mit Git-Konflikt schreiben; Harmloses verschwindet dabei
  normalisiereTexte(doc);
  if (!existing.trim()) return docToMarkdown(doc, opts);

  // 1. Frontmatter abtrennen und auffrischen
  const fm = extractFrontmatter(existing);
  let body = existing;
  if (fm !== null) {
    const m = existing.match(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/);
    body = m ? existing.slice(m[0].length) : existing;
  }
  const frontmatter = buildFrontmatter(fm, doc, opts.today);
  const neu = neueForm(body); // bestehende Karten behalten Marke und Banner
  const looseWord = looseTitle(body); // existing maps keep their word for loose branches

  // Abgeglichene Notiz: Text und Karte gehoeren zusammen. Erst lesen, was im
  // Text neu ist, dann schreiben — und zwar nur die Zeilen, die sich aendern.
  if (doc.sync) {
    let text = syncNote(ownText(body), doc, opts.mirror ?? standOf(body, doc)).text;
    if (!/^\r?\n/.test(text)) text = "\n" + text; // Leerzeile nach dem Frontmatter
    // ⚠️ Leerzeilen am Textende NIE kuerzen: Dort tippt der Nutzer gerade
    // weiter, und der Cursor stuende sonst ploetzlich im verwalteten Bereich.
    const naht = /\n[ \t]*\r?\n$/.test(text) ? "" : "\n";
    return `${frontmatter}\n${text}${naht}${managedRegion(doc, neu, looseWord)}\n`;
  }

  // 2. Verwalteten Bereich ersetzen (oder anfuegen, wenn es noch keinen gibt)
  const region = findManagedRegion(body);
  if (region) {
    body = body.slice(0, region.start) + managedRegion(doc, neu, looseWord) + body.slice(region.end);
  } else {
    body = `${body.replace(/\s+$/, "")}\n\n${managedRegion(doc, neu, looseWord)}\n`;
  }

  // 3. Ueberschrift nachziehen — oder eine anlegen, falls keine da ist
  //
  // ⚠️ Der Titel wird hier ZWINGEND einzeilig gemacht. Eine Markdown-Ueber-
  // schrift ist eine Zeile; steht ein Umbruch im Titel, entstehen zwei, der
  // Vergleich unten schlaegt danach IMMER fehl (`.` erfasst keinen Umbruch)
  // und bei jedem Speichern haengt eine weitere Zeile an der Notiz. Genau so
  // sind am 27.08.2026 255 Zeilen zusammengekommen (Falle 17).
  const h1 = body.match(/^#[ \t]+(.+)$/m);
  const titel = einzeilig(doc.title);
  // A title line without 🧠 stays without (the user removed it); otherwise as before.
  const gewuenscht = h1 && !/^🧠/.test(h1[1]) ? `# ${titel}` : `# 🧠 ${titel}`;
  if (h1) {
    const vorhanden = h1[0].trim();
    const ohneEmoji = h1[1].replace(/^🧠\s*/, "").trim();
    if (ohneEmoji !== titel) {
      body = body.replace(h1[0], gewuenscht);
    } else if (vorhanden !== gewuenscht && /^#\s+🧠/.test(vorhanden)) {
      body = body.replace(h1[0], gewuenscht);
    }
  } else {
    body = `${gewuenscht}\n\n${body.replace(/^\s+/, "")}`;
  }

  return `${frontmatter}\n\n${body.replace(/^\n+/, "").replace(/\s+$/, "")}\n`;
}

/* ------------------------------------------------------------------ */
/* Zwischenablage: Knoten kopieren und einfuegen                        */
/* ------------------------------------------------------------------ */

/** Kennung im Zwischenablage-Text — daran erkennt das Einfuegen sein Format. */
export const CLIP_MARKER = "mindmap-studio-clip:v1";

export interface ClipPayload {
  marker: typeof CLIP_MARKER;
  /** Titel der Karte, aus der kopiert wurde (nur zur Anzeige). */
  from?: string;
  /** Die kopierten Knoten. Der erste ist die Wurzel des Ausschnitts. */
  nodes: MindNode[];
}

/**
 * Packt einen Knoten samt Teilbaum in Text fuer die Zwischenablage.
 *
 * ⚠️ Bewusst als **Text in der Systemzwischenablage**, nicht als Variable im
 * Programm. Nur so laesst sich zwischen zwei Karten, zwei Fenstern und sogar
 * zwischen Plugin und eigenstaendiger App einfuegen — genau das ist mit
 * „uebergreifend" gemeint. Eine interne Variable waere beim Kartenwechsel weg.
 *
 * Der Ausschnitt behaelt seine IDs; erst `pasteNodes` vergibt neue. Sonst
 * kollidierte ein zweimaliges Einfuegen mit sich selbst.
 */
export function copyNodes(doc: MindMapDoc, ids: string[]): string {
  const gesammelt: MindNode[] = [];
  const gesehen = new Set<string>();
  for (const id of ids) {
    const node = doc.nodes.find((n) => n.id === id);
    if (!node || gesehen.has(id)) continue;
    // Nur die oberste Auswahl mitnehmen: Ist ein Vorfahre schon dabei, kommt
    // dieser Knoten ohnehin als Nachfahre mit.
    const vorfahrenDabei = ids.some(
      (anderer) => anderer !== id && istNachfahre(doc, id, anderer)
    );
    if (vorfahrenDabei) continue;
    for (const n of [node, ...nachfahren(doc, id)]) {
      if (gesehen.has(n.id)) continue;
      gesehen.add(n.id);
      gesammelt.push(JSON.parse(JSON.stringify(n)) as MindNode);
    }
  }
  const payload: ClipPayload = { marker: CLIP_MARKER, from: doc.title, nodes: gesammelt };
  return JSON.stringify(payload, null, 1);
}

function nachfahren(doc: MindMapDoc, id: string): MindNode[] {
  const out: MindNode[] = [];
  const queue = childrenOf(doc, id);
  while (queue.length) {
    const n = queue.shift() as MindNode;
    out.push(n);
    queue.push(...childrenOf(doc, n.id));
  }
  return out;
}

function istNachfahre(doc: MindMapDoc, id: string, moeglicherVorfahre: string): boolean {
  let cur = doc.nodes.find((n) => n.id === id);
  const guard = new Set<string>();
  while (cur && cur.parent && !guard.has(cur.id)) {
    guard.add(cur.id);
    if (cur.parent === moeglicherVorfahre) return true;
    cur = doc.nodes.find((n) => n.id === cur!.parent);
  }
  return false;
}

/** Liest einen Zwischenablage-Text. Gibt `null`, wenn es keiner von uns ist. */
export function parseClip(text: string): ClipPayload | null {
  const roh = (text ?? "").trim();
  if (!roh.includes(CLIP_MARKER)) return null;
  try {
    const p = JSON.parse(roh) as ClipPayload;
    if (p?.marker !== CLIP_MARKER || !Array.isArray(p.nodes) || !p.nodes.length) return null;
    return p;
  } catch {
    return null;
  }
}

export interface PasteResult {
  /** IDs der eingefuegten Knoten, der erste ist die Wurzel des Ausschnitts. */
  ids: string[];
  /** Wie viele Knoten dazugekommen sind. */
  count: number;
}

/**
 * Fuegt einen Ausschnitt ein.
 *
 * `parentId` = wohin. `null` erzeugt einen **losen** Zweig — so laesst sich auf
 * freie Flaeche einfuegen, ohne dass etwas an die Wurzel gehaengt wird.
 *
 * ⚠️ Alle IDs werden neu vergeben und die Eltern-Verweise mit uebersetzt.
 * Ohne das kollidiert zweimaliges Einfuegen mit sich selbst und `sanitize`
 * wirft die Haelfte weg.
 */
export function pasteNodes(
  doc: MindMapDoc,
  clip: ClipPayload,
  parentId: string | null,
  at: { x: number; y: number },
  neueId: () => string
): PasteResult {
  const alt2neu = new Map<string, string>();
  for (const n of clip.nodes) alt2neu.set(n.id, neueId());

  // Der erste Knoten ist die Wurzel des Ausschnitts; alles wird relativ zu ihm
  // verschoben, damit die innere Form erhalten bleibt.
  const wurzel = clip.nodes[0];
  const dx = at.x - wurzel.x;
  const dy = at.y - wurzel.y;
  const drin = new Set(clip.nodes.map((n) => n.id));

  const ids: string[] = [];
  for (const n of clip.nodes) {
    const kopie = JSON.parse(JSON.stringify(n)) as MindNode;
    kopie.id = alt2neu.get(n.id) as string;
    kopie.src = kopie.guest = kopie.nt = undefined; // eine Kopie ist ein eigener Ast, kein zweites Abbild der eingebetteten Karte
    kopie.x = Math.round(n.x + dx);
    kopie.y = Math.round(n.y + dy);
    if (n.id === wurzel.id) {
      kopie.parent = parentId;
      kopie.loose = parentId === null ? true : undefined;
      kopie.side = undefined;
      kopie.order = parentId
        ? doc.nodes.filter((k) => k.parent === parentId).length
        : doc.nodes.filter((k) => k.parent === null && k.loose).length;
    } else {
      // Eltern innerhalb des Ausschnitts uebersetzen; zeigt ein Elternteil nach
      // draussen (kann bei Teilauswahl passieren), haengt der Knoten an die
      // Ausschnitt-Wurzel statt ins Leere.
      const p = n.parent;
      kopie.parent = p && drin.has(p) ? (alt2neu.get(p) as string) : (alt2neu.get(wurzel.id) as string);
      kopie.loose = undefined;
    }
    doc.nodes.push(kopie);
    ids.push(kopie.id);
  }
  return { ids, count: ids.length };
}

/* ------------------------------------------------------------------ */
/* Knoten-Notiz in eine FREMDE Notiz eintragen                          */
/* ------------------------------------------------------------------ */

export interface NoteEntry {
  /** Text des Knotens — wird die Überschrift des Eintrags. */
  nodeText: string;
  /** Der Notiztext des Nutzers. Wird WÖRTLICH übernommen. */
  note: string;
  /** Titel der Mind-Map-Notiz, aus der der Eintrag stammt. */
  source: string;
  /** Datum im Format YYYY-MM-DD. */
  today: string;
}

/**
 * Baut den Block, der in die Zielnotiz wandert.
 *
 * Der Notiztext bleibt unangetastet — keine Einrückung, kein Blockzitat, keine
 * Umformulierung (Vault-Regel: 🗣️ Nutzer-Text ist unantastbar). Drumherum nur
 * eine Überschrift mit Datum und eine Herkunftszeile, damit später klar ist,
 * woher der Absatz kam.
 */
export function noteEntryBlock(entry: NoteEntry): string {
  const titel = plainText(entry.nodeText).replace(/\r?\n+/g, " ").trim() || "…";
  const quelle = entry.source.replace(/[[\]|]/g, "").trim();
  const lines = [`## 📥 ${titel} · ${entry.today}`, "", entry.note.trim()];
  if (quelle) lines.push("", `*Aus Mind Map [[${quelle}]]*`);
  return lines.join("\n");
}

/**
 * Stelle, an der ein neuer Abschnitt „oben" eingefügt wird.
 *
 * ⚠️ Nicht an Zeichen 0: Steht Frontmatter am Anfang, zerstört ein Einschub
 * davor die YAML-Klammer und Obsidian zeigt die ganze Datei als Rohtext.
 * Ebenso wird eine direkt folgende `# Überschrift` übersprungen — sie ist der
 * Titel der Notiz, und Inhalt ÜBER dem Titel liest sich falsch.
 *
 * Alles Weitere (Banner, Mermaid, eigener Text) bleibt darunter stehen.
 */
export function topInsertOffset(md: string): number {
  let pos = 0;
  const fm = md.match(/^---\r?\n[\s\S]*?\r?\n---[ \t]*\r?\n?/);
  if (fm) pos = fm[0].length;

  const rest = md.slice(pos);
  // Leerzeilen und eine einzelne H1 direkt danach überspringen.
  const h1 = rest.match(/^(\r?\n)*#[ \t]+[^\n]*(\r?\n)?/);
  if (h1) pos += h1[0].length;
  return pos;
}

/**
 * Trägt eine Knoten-Notiz oben in eine bestehende Notiz ein.
 *
 * Der übrige Dateiinhalt wird nur verschoben, nie verändert — dieselbe Regel
 * wie bei `applyToMarkdown`: fremden Text niemals neu bauen.
 */
export function insertNoteEntry(md: string, entry: NoteEntry): string {
  const block = noteEntryBlock(entry);
  const pos = topInsertOffset(md);
  const kopf = md.slice(0, pos).replace(/\s+$/, "");
  const rumpf = md.slice(pos).replace(/^\s+/, "");
  const teile: string[] = [];
  if (kopf) teile.push(kopf, "");
  teile.push(block);
  if (rumpf) teile.push("", rumpf);
  return teile.join("\n").replace(/\s+$/, "") + "\n";
}

/* ------------------------------------------------------------------ */
/* Doc -> lesbare Notiz (ohne KI)                                       */
/* ------------------------------------------------------------------ */

export interface NoteOptions {
  /** Name der Mind-Map-Notiz, auf die zurückverwiesen wird. */
  source: string;
  /** Datum im Format YYYY-MM-DD. */
  today: string;
}

/**
 * Macht aus der Karte eine **normale** Notiz zum Lesen und Weiterschreiben.
 *
 * ⚠️ Das Ergebnis ist bewusst KEINE verwaltete Mind-Map-Notiz: kein
 * `%%`-Datenblock, keine Marken, kein Mermaid. Sonst würde das Plugin sie beim
 * nächsten Öffnen als Karte behandeln und beim Zeichnen überschreiben — der
 * Nutzer will hier aber frei weiterschreiben.
 *
 * Aufbau: Hauptäste werden Überschriften, tiefere Ebenen Listen. Knoten-Notizen
 * kommen als Absatz darunter, Ast-Beschriftungen als kursiver Zusatz.
 */
export function docToNote(doc: MindMapDoc, opts: NoteOptions): string {
  const root = rootNode(doc);
  const zeilen: string[] = [];

  zeilen.push("---");
  zeilen.push("typ: notiz");
  zeilen.push("tags:");
  zeilen.push("  - aus-mindmap");
  zeilen.push(`erstellt: ${opts.today}`);
  zeilen.push("---");
  zeilen.push("");
  zeilen.push(`# ${einzeilig(doc.title)}`);
  zeilen.push("");
  zeilen.push(`> Aus der Mind Map [[${opts.source}]] erzeugt am ${opts.today}.`);
  zeilen.push("> Diese Notiz wird **nicht** automatisch aktualisiert — hier kann frei weitergeschrieben werden.");
  zeilen.push("");

  const beschriftung = (n: MindNode): string => {
    const zeichen = n.icon ? `${n.icon} ` : "";
    const ast = n.edgeText ? ` *(${einzeilig(n.edgeText)})*` : "";
    return `${zeichen}${einzeilig(n.text)}${ast}`;
  };

  const schreibe = (n: MindNode, tiefe: number): void => {
    if (tiefe === 1) {
      zeilen.push(`## ${beschriftung(n)}`);
      zeilen.push("");
    } else if (tiefe === 2) {
      zeilen.push(`### ${beschriftung(n)}`);
      zeilen.push("");
    } else {
      zeilen.push(`${"  ".repeat(Math.max(0, tiefe - 3))}- ${beschriftung(n)}`);
    }
    if (n.note) {
      // Die Notiz des Nutzers wörtlich, als eigener Absatz.
      zeilen.push("");
      zeilen.push(n.note.trim());
      zeilen.push("");
    }
    for (const k of childrenOf(doc, n.id)) schreibe(k, tiefe + 1);
    if (tiefe <= 2) zeilen.push("");
  };

  for (const ast of childrenOf(doc, root.id)) schreibe(ast, 1);

  const lose = doc.nodes.filter((n) => n.parent === null && n.loose);
  if (lose.length) {
    zeilen.push(`## ${looseTitle("")}`);
    zeilen.push("");
    for (const l of lose) {
      zeilen.push(`- ${beschriftung(l)}`);
      for (const k of childrenOf(doc, l.id)) zeilen.push(`  - ${beschriftung(k)}`);
    }
    zeilen.push("");
  }

  if (doc.links.length) {
    zeilen.push("## 🔗 Querverbindungen");
    zeilen.push("");
    for (const l of doc.links) {
      const a = doc.nodes.find((n) => n.id === l.from);
      const b = doc.nodes.find((n) => n.id === l.to);
      if (!a || !b) continue;
      const text = l.label ? ` — *${einzeilig(l.label)}*` : "";
      zeilen.push(`- ${einzeilig(a.text)} → ${einzeilig(b.text)}${text}`);
    }
    zeilen.push("");
  }

  // Mehrfache Leerzeilen zusammenziehen, damit die Notiz ruhig aussieht.
  return zeilen.join("\n").replace(/\n{3,}/g, "\n\n").replace(/\s+$/, "") + "\n";
}

/* ------------------------------------------------------------------ */
/* Markdown -> Doc                                                     */
/* ------------------------------------------------------------------ */

export function extractFrontmatter(md: string): string | null {
  const m = md.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  return m ? m[1] : null;
}

/**
 * Findet den Maschinenblock in BEIDEN Schreibweisen:
 *   alt  `%% mindmap-studio:v1`  (bis 31.07.2026 — in der Lese-Ansicht sichtbar)
 *   neu  `%%` + Zeilenumbruch + `mindmap-studio:v1`
 * So bleiben bereits gezeichnete Karten lesbar.
 */
const DATA_HEAD_RE = /(?:^|\n)%%[ \t]*(?:\r?\n)?[ \t]*mindmap-studio:v1[ \t]*\r?\n/;

function parseDataBlock(md: string): MindMapDoc | null {
  const head = md.match(DATA_HEAD_RE);
  if (!head || head.index === undefined) return null;
  const after = head.index + head[0].length;
  const end = md.indexOf(`\n${DATA_CLOSE}`, after);
  const json = (end < 0 ? md.slice(after) : md.slice(after, end)).trim();
  if (!json) return null;
  try {
    const raw = JSON.parse(json) as {
      title?: string;
      layout?: string;
      sync?: boolean;
      hosts?: unknown;
      ng?: boolean;
      lf?: number;
      hs?: number;
      nodes?: Array<Record<string, unknown>>;
      links?: CrossLink[];
    };
    if (!Array.isArray(raw.nodes) || !raw.nodes.length) return null;
    // Im Datenblock stehen nur Texte und Zahlen; String(…) auf `unknown` lehnt das Prüfprogramm ab.
    const txt = (v: unknown): string => (typeof v === "string" ? v : (JSON.stringify(v) ?? ""));
    const nodes: MindNode[] = raw.nodes.map((r, i) => ({
      id: txt(r.id ?? newId()),
      text: txt(r.t ?? ""),
      parent: r.p === null || r.p === undefined ? null : txt(r.p),
      x: Number(r.x ?? 0),
      y: Number(r.y ?? 0),
      order: Number(r.o ?? i),
      color: r.c ? txt(r.c) : undefined,
      shape: r.s ? (txt(r.s) as NodeShape) : undefined,
      size: r.z ? (txt(r.z) as NodeSize) : undefined,
      icon: r.i ? txt(r.i) : undefined,
      edgeText: r.e ? txt(r.e) : undefined,
      collapsed: r.f === true ? true : undefined,
      link: r.l ? txt(r.l) : undefined,
      side: r.d === "left" || r.d === "right" ? r.d : undefined,
      note: r.n ? txt(r.n) : undefined,
      noteRef: r.r ? txt(r.r) : undefined,
      loose: r.lo === true ? true : undefined,
      kind: r.k === "t" ? "text" : r.k === "b" ? "bullet" : undefined,
      check: r.ck === 1 ? true : r.ck === 0 ? false : undefined,
      embed: r.em === true ? true : undefined,
      share: r.sh === true ? true : undefined,
      src: r.sr ? txt(r.sr) : undefined,
      guest: r.g === 1 ? true : undefined,
      hl: r.hl === "f" ? "fill" : r.hl === "r" ? "ring" : r.hl === "o" ? "off" : undefined,
      nt: r.nt === 1 ? true : undefined,
    }));
    const layout = (raw.layout ?? "map") as LayoutMode;
    const doc: MindMapDoc = {
      version: 1,
      title: String(raw.title ?? nodes.find((n) => n.parent === null)?.text ?? "Mind Map"),
      layout: ["free", "map", "right", "down", "radial"].includes(layout) ? layout : "map",
      nodes,
      links: Array.isArray(raw.links) ? raw.links : [],
    };
    if (raw.sync === true) doc.sync = true;
    if (Array.isArray(raw.hosts) && raw.hosts.length) doc.hosts = raw.hosts.map(String);
    if (raw.ng === true) doc.noGuests = true;
    if (raw.lf === 2) doc.looseForm = 2;
    if (raw.hs === 2) doc.headStart = 2;
    return sanitize(doc);
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* Git-Konflikte (Handy <-> PC): nie aus einer kaputten Datei lesen    */
/* ------------------------------------------------------------------ */

/**
 * Obsidian Git schreibt bei einem Konflikt beide Fassungen in die Datei
 * (`<<<<<<<` … `=======` … `>>>>>>>`). Dann ist der Datenblock kein JSON mehr —
 * bis 1.22 baute sich die Karte daraufhin STILL aus der Gliederung neu auf:
 * ohne Kästchen, ohne Abgleich, und beim nächsten ↔️ Sync stand jeder Eintrag
 * doppelt in der Notiz (21.10.2026, 37 Blöcke). Seit 1.23 löst die Karte nur
 * Harmloses selbst; sonst liest und schreibt sie die Datei nicht (`ConflictError`).
 */
export class ConflictError extends Error {}

/** Meldung dazu — Deutsch ist der Schlüssel (`t()`), Englisch steht in i18n.ts. */
export const KONFLIKT_HINWEIS =
  "Mind Map Studio: „{0}“ enthält einen Git-Konflikt (<<<<<<< … >>>>>>>) oder unlesbare Kartendaten. Die Karte fasst die Notiz nicht an, bis das in der Notiz gelöst ist.";

const KONFLIKT_RE = /^<{7}(?: [^\n]*)?\r?\n([\s\S]*?)^={7}[ \t]*\r?\n([\s\S]*?)^>{7}(?: [^\n]*)?(?:\r?\n|$)/gm;
const DATUM_RE = /^aktualisiert:[ \t]*(\S+)[ \t]*\r?\n$/;

/**
 * Harmlos = beide Seiten gleich, oder beide nur `aktualisiert: …` (schreibt
 * jedes Gerät bei jedem Speichern neu) — dann gilt das spätere Datum.
 * Jeder andere Konflikt bleibt stehen.
 */
export function resolveHarmlessConflicts(md: string): string {
  return md.replace(KONFLIKT_RE, (alles: string, a: string, b: string) => {
    if (a === b) return a;
    const da = a.match(DATUM_RE);
    const db = b.match(DATUM_RE);
    return da && db ? (da[1] >= db[1] ? a : b) : alles;
  });
}

/** Löst Harmloses — und wirft `ConflictError`, wenn die Datei sonst nicht sicher lesbar ist. */
export function readable(md: string): string {
  const fest = resolveHarmlessConflicts(md);
  if (/^<{7}(?: |\r?$)/m.test(fest) && /^>{7}(?: |\r?$)/m.test(fest)) throw new ConflictError("Git-Konflikt");
  const kopf = fest.match(DATA_HEAD_RE);
  if (kopf && kopf.index !== undefined) {
    const ab = kopf.index + kopf[0].length;
    const ende = fest.indexOf(`\n${DATA_CLOSE}`, ab);
    const json = (ende < 0 ? fest.slice(ab) : fest.slice(ab, ende)).trim();
    try {
      if (json) JSON.parse(json);
    } catch {
      throw new ConflictError("Kartendaten unlesbar");
    }
  }
  return fest;
}

interface OutlineItem {
  depth: number;
  text: string;
  /** Nur der Mermaid-Import setzt das — die Gliederung kennt keine Formen. */
  shape?: NodeShape;
}

/** Einrueckungs-Stufen robust bestimmen (Tabs und Leerzeichen gemischt). */
function indentWidth(prefix: string): number {
  let w = 0;
  for (const ch of prefix) w += ch === "\t" ? 4 : 1;
  return w;
}

function itemsToDoc(items: OutlineItem[], fallbackTitle: string): MindMapDoc | null {
  if (!items.length) return null;
  const doc = emptyDoc(items[0].text || fallbackTitle);
  const root = doc.nodes[0];
  root.text = items[0].text || fallbackTitle;
  doc.title = root.text;
  const stack: Array<{ depth: number; node: MindNode }> = [{ depth: items[0].depth, node: root }];
  for (let i = 1; i < items.length; i++) {
    const item = items[i];
    while (stack.length > 1 && item.depth <= stack[stack.length - 1].depth) stack.pop();
    const parent = stack[stack.length - 1].node;
    const node: MindNode = {
      id: newId(),
      text: item.text,
      parent: parent.id,
      x: 0,
      y: 0,
      order: doc.nodes.filter((n) => n.parent === parent.id).length,
    };
    if (item.shape) node.shape = item.shape;
    doc.nodes.push(node);
    stack.push({ depth: item.depth, node });
  }
  return doc;
}

/**
 * Gliederungs-Liste (`- …`) einlesen.
 *
 * `requireHeading` = nur die von uns erzeugte Sprungmarken-Gliederung lesen.
 * Ohne diese Schranke wuerde in einer gewachsenen Notiz die erstbeste
 * Aufzaehlung im Fliesstext als Mind Map missverstanden.
 */
function parseOutline(
  md: string,
  fallbackTitle: string,
  requireHeading: boolean
): MindMapDoc | null {
  const body = md.replace(/```[\s\S]*?```/g, "").replace(/%%[\s\S]*?%%/g, "");
  const lines = body.split(/\r?\n/);
  // Heading "## 🔖 …" or, in new maps, the fold-out box "> [!abstract]- 🔖 …" (lines then start with "> ").
  const headingIdx = lines.findIndex((l) => l.trim().startsWith("## 🔖") || /^> \[!\w+\]-? 🔖/.test(l.trim()));
  if (requireHeading && headingIdx < 0) return null;
  const box = headingIdx >= 0 && lines[headingIdx].trim().startsWith(">");
  const scan = (headingIdx >= 0 ? lines.slice(headingIdx + 1) : lines).map((l) => (box ? l.replace(/^> ?/, "") : l));

  const items: OutlineItem[] = [];
  let started = false;
  for (const line of scan) {
    const m = line.match(/^([\t ]*)[-*+]\s+(.*)$/);
    if (!m) {
      if (started && line.trim().startsWith("#")) break;
      if (started && line.trim() === "") continue;
      continue;
    }
    started = true;
    const text = m[2].replace(/^\*\*(.*)\*\*$/, "$1").trim();
    if (!text) continue;
    items.push({ depth: indentWidth(m[1]), text });
  }
  if (items.length < 1) return null;
  // Mehrere Wurzeln (alle auf Stufe 0)? Dann eine Titel-Wurzel darueber setzen.
  const minDepth = Math.min(...items.map((i) => i.depth));
  const topCount = items.filter((i) => i.depth === minDepth).length;
  if (topCount > 1) {
    items.unshift({ depth: minDepth - 1, text: fallbackTitle });
  }
  return itemsToDoc(items, fallbackTitle);
}

/**
 * Bestehenden ```mermaid mindmap```-Block einlesen.
 * Eine Notiz kann mehrere Mermaid-Bloecke haben (z. B. zusaetzlich ein
 * Flussdiagramm) — gesucht ist der erste, der mit `mindmap` beginnt.
 */
function parseMermaid(md: string, fallbackTitle: string): MindMapDoc | null {
  const blocks = md.match(/```mermaid\s*\r?\n[\s\S]*?```/g);
  if (!blocks) return null;
  let lines: string[] | null = null;
  let start = -1;
  for (const raw of blocks) {
    const inner = raw.replace(/^```mermaid\s*\r?\n/, "").replace(/```$/, "");
    const candidate = inner.split(/\r?\n/);
    const idx = candidate.findIndex((l) => l.trim() === "mindmap");
    if (idx >= 0) {
      lines = candidate;
      start = idx;
      break;
    }
  }
  if (!lines || start < 0) return null;

  const items: OutlineItem[] = [];
  for (const line of lines.slice(start + 1)) {
    if (!line.trim()) continue;
    const m = line.match(/^([\t ]*)(.*)$/);
    if (!m) continue;
    let text = m[2].trim();
    if (!text) continue;
    // Formen abstreifen: root((X)) | id["X"] | [X] | ((X)) | )X( | {{X}} | (X)
    text = text
      .replace(/^root\s*/i, "")
      .replace(/^[A-Za-z0-9_-]*(?=[[({])/, "");
    // Eckig BEVOR abgestreift wird merken — `[X]` und `{{X}}` sind die
    // Kastenformen. `((X))` (Kreis) und `(X)` bleiben rund, `["X"]` ist seit
    // 1.7.0 eindeutig eckig (vorher war es auch die Notverpackung fuer runde
    // Labels mit Klammern — deshalb koennen sehr alte, per Mermaid statt per
    // `%%`-Datenblock eingelesene Karten hier eckig hereinkommen).
    const boxed =
      (/^\[.*\]$/.test(text) && !/^\[\[.*\]\]$/.test(text)) || /^\{\{.*\}\}$/.test(text);
    text = text
      .replace(/^\{\{(.*)\}\}$/, "$1")
      .replace(/^\(\((.*)\)\)$/, "$1")
      .replace(/^\)(.*)\($/, "$1")
      .replace(/^\[\[(.*)\]\]$/, "$1")
      .replace(/^\[(.*)\]$/, "$1")
      .replace(/^\((.*)\)$/, "$1")
      .replace(/^"(.*)"$/, "$1")
      .replace(/#quot;/g, '"')
      .replace(/<br\s*\/?>/gi, " ")
      .trim();
    if (!text || text.startsWith("::")) continue;
    items.push({ depth: indentWidth(m[1]), text, shape: boxed ? "box" : undefined });
  }
  return itemsToDoc(items, fallbackTitle);
}

function titleFromMarkdown(md: string, fallback: string): string {
  const h1 = md.match(/^#\s+(.+)$/m);
  return h1 ? h1[1].replace(/^🧠\s*/, "").trim() : fallback;
}

/**
 * Liest eine Notiz ein.
 * `origin` sagt der View, ob exakte Positionen vorlagen (`data`) oder ob die Map
 * frisch aus Text rekonstruiert wurde (`outline`/`mermaid`/`new` → Auto-Layout noetig).
 */
export interface ParseResult {
  doc: MindMapDoc;
  /** `text` = aus Ueberschriften und Text der Notiz gebaut (und damit abgeglichen). */
  origin: "data" | "outline" | "mermaid" | "text" | "new";
  frontmatter: string | null;
  /** Nur bei `doc.sync`: was der Text seit dem letzten Schreiben geaendert hat. */
  added?: string[];
  changed?: boolean;
  mirror?: NoteMirror;
}

export function markdownToDoc(md: string, fallbackTitle: string): ParseResult {
  md = readable(md); // Git-Konflikt: lieber gar nicht lesen als still neu aufbauen
  const frontmatter = extractFrontmatter(md);
  const title = titleFromMarkdown(md, fallbackTitle);

  const fromData = parseDataBlock(md);
  if (fromData?.sync) {
    // Der Text kann juenger sein als der Datenblock — z. B. in der Notiz
    // weitergeschrieben, waehrend die Karte zu war.
    const r = pullNote(ownText(bodyOf(md)), fromData, mirrorOf(fromData));
    return { doc: fromData, origin: "data", frontmatter, ...r };
  }
  if (fromData) {
    fromData.title = title || fromData.title;
    const root = rootNode(fromData);
    if (!root.text) root.text = fromData.title;
    return { doc: fromData, origin: "data", frontmatter };
  }

  // Reihenfolge ist wichtig: erst unsere eigene Gliederung (verlustfrei, mit
  // Wikilinks), dann der Mermaid-Block (eindeutiges Signal), und erst ganz
  // zuletzt irgendeine Liste im Dokument.
  const fromHeadedOutline = parseOutline(md, title, true);
  if (fromHeadedOutline && fromHeadedOutline.nodes.length > 1) {
    fromHeadedOutline.title = title;
    return { doc: sanitize(fromHeadedOutline), origin: "outline", frontmatter };
  }

  const fromMermaid = parseMermaid(md, title);
  if (fromMermaid && fromMermaid.nodes.length > 1) {
    fromMermaid.title = title;
    return { doc: sanitize(fromMermaid), origin: "mermaid", frontmatter };
  }

  // Gewoehnliche Notiz: ihre Ueberschriften, Absaetze und Punkte SIND die
  // Karte — und bleiben es (Abgleich an). Titel ist die `# 🧠`-Zeile, sonst
  // der Dateiname; jede andere `#` ist ein Hauptast.
  const doc = emptyDoc(fallbackTitle);
  doc.sync = true;
  const own = ownText(bodyOf(md));
  // Main branches written as `##` under a `#` title (since 1.33.0): keep that form for new branches.
  const heads = [...own.matchAll(/^(#{1,6})[ \t]+(.*)$/gm)].map((m) => ({ level: m[1].length, text: m[2].trim() }));
  if (heads[0]?.level === 1 && (heads[0].text.startsWith("🧠") || heads[0].text === fallbackTitle)) heads.shift();
  if (heads.length && Math.min(...heads.map((h) => h.level)) === 2) doc.headStart = 2;
  const r = pullNote(own, doc, mirrorOf(doc, true));
  return { doc, origin: doc.nodes.length > 1 ? "text" : "new", frontmatter, mirror: r.mirror };
}

/** Gibt jedem Hauptast eine feste Farbe (fuer frisch importierte Maps). */
export function assignBranchColors(doc: MindMapDoc): void {
  const root = rootNode(doc);
  childrenOf(doc, root.id).forEach((branch, i) => {
    if (!branch.color) branch.color = BRANCH_COLORS[i % BRANCH_COLORS.length];
  });
  // Erzwingt die Farbberechnung einmal (deckt Selbstheilung in colorOf ab).
  colorOf(doc, root);
}
