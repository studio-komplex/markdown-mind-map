/**
 * Datenmodell einer Mind Map.
 *
 * Eine Mind Map = EINE Markdown-Notiz. Dieses Modell ist die Arbeitsform im
 * Speicher; `serialize.ts` uebersetzt sie verlustfrei in Markdown und zurueck.
 */

export type LayoutMode = "free" | "map" | "right" | "down" | "radial";

export type NodeShape = "pill" | "box" | "leaf" | "ellipse" | "none" | "sticky" | "line";

/**
 * Größe einer Blase — vier feste Stufen.
 *
 * Ohne Angabe entscheidet die Tiefe (Wurzel groß, Hauptast mittel, alles
 * darunter klein) — das bleibt die Vorgabe. Wer eine einzelne Blase
 * hervorheben oder zurücknehmen will, setzt hier eine Stufe fest; sie gilt
 * dann unabhängig von der Tiefe und wird NICHT vererbt (dieselbe Ansage wie
 * bei der Form: jede Blase einzeln).
 */
export type NodeSize = "klein" | "normal" | "gross" | "sehr-gross" | "xs" | "xl";

/** Die vier Stufen in der Reihenfolge, in der sie im Menü stehen. */
export const NODE_SIZES: NodeSize[] = ["klein", "normal", "gross", "sehr-gross"];

/**
 * Die Stufen im Menü bei „Größen: neu" (Vorgabe seit 1.24.0): „Klein" und
 * „Sehr groß" sind ECHT kleiner bzw. größer (`xs`, `xl`). Die alten Werte
 * bleiben gültig und sehen aus wie immer — bestehende Karten ändern sich nicht.
 */
export const NODE_SIZES_NEU: NodeSize[] = ["xs", "normal", "gross", "xl"];

/** Auf welcher Seite der Wurzel ein Ast liegt. Fehlt der Wert: automatisch. */
export type NodeSide = "left" | "right";

export interface MindNode {
  id: string;
  /** Sichtbarer Text (roher Markdown-Text, z. B. mit **fett** oder Emoji). */
  text: string;
  /** `null` = Wurzel. Es gibt genau eine Wurzel. */
  parent: string | null;
  /** Weltkoordinaten (Mittelpunkt des Knotens). */
  x: number;
  y: number;
  /** Explizite Farbe. Fehlt sie, erbt der Knoten die Farbe seines Hauptastes. */
  color?: string;
  shape?: NodeShape;
  /** Feste Größenstufe. Fehlt sie, entscheidet die Tiefe. */
  size?: NodeSize;
  /**
   * Zeichen (Emoji) ÜBER der Blase — bewusst gross, damit man ohne Lesen
   * erkennt, worum es geht. Nicht Teil des Textes: So bleibt der Text sauber
   * für Mermaid, Gliederung und Suche, und das Zeichen lässt sich einzeln
   * wieder entfernen.
   */
  icon?: string;
  /**
   * Text AUF dem Ast, der zu diesem Knoten führt.
   *
   * Gehört zum Kind, nicht zum Elternteil: Ein Knoten hat genau einen Ast nach
   * oben, aber beliebig viele nach unten — am Kind ist die Zuordnung eindeutig
   * und übersteht Umhängen, Löschen und Kopieren von selbst.
   */
  edgeText?: string;
  /** Eingeklappt = Kinder sind versteckt (bleiben aber im Dokument). */
  collapsed?: boolean;
  /** Optionale Detail-Notiz zum Knoten (landet im Markdown unter der Gliederung). */
  note?: string;
  /**
   * Pfad der Notiz, in die diese Knoten-Notiz zuletzt **eingetragen** wurde
   * (`📤`). Nur ein Merker fuer den Sprung dorthin — nicht dasselbe wie `link`,
   * das eine bewusst gesetzte Verknuepfung ist.
   */
  noteRef?: string;
  /** Optionales Wikilink-Ziel, z. B. `Meine Notiz` fuer `[[Meine Notiz]]`. */
  link?: string;
  /**
   * Die verknuepfte Notiz ist **eingebettet** (`![[…]]`): Ihre Aeste haengen
   * als Unteraeste an dieser Blase und gehoeren beiden Karten.
   */
  embed?: boolean;
  /**
   * Die Äste unter dieser Blase werden der verknüpften Notiz **angeboten** —
   * auch wenn diese Karte deren Äste gerade nicht zeigt (`embed` aus). Ob sie
   * dort erscheinen, entscheidet die andere Karte (`doc.noGuests`).
   */
  share?: boolean;
  /**
   * Stammt aus einer eingebetteten Karte: die ID desselben Knotens DORT. Daran
   * finden sich beide Seiten wieder, auch nach dem Umbenennen.
   */
  src?: string;
  /**
   * Dieser Ast stammt aus der ANDEREN Karte einer Einbettung (hier nur zu
   * Gast). Wird die Einbettung gelöst, verschwindet er hier wieder — in seiner
   * eigenen Karte bleibt er.
   */
  guest?: boolean;
  /**
   * Wie der Knoten im Text der Notiz steht (nur bei `doc.sync`): als Absatz
   * oder als Aufzaehlungspunkt. Ohne Angabe ist er eine Ueberschrift.
   */
  kind?: "text" | "bullet";
  /**
   * Kaestchen einer Aufgabe (`- [ ]` / `- [x]` in der Notiz): `false` = offen,
   * `true` = abgehakt. Ohne Angabe hat die Blase kein Kaestchen.
   */
  check?: boolean;
  /**
   * Hervorhebung (seit 1.24.0): `fill` = ganz in der Randfarbe gefüllt,
   * `ring` = roter Rand, `off` = ausdrücklich normal (ein loser Zweig ist
   * sonst gefüllt). In der Notiz steht eine hervorgehobene Blase als `==Text==`.
   */
  hl?: "fill" | "ring" | "off";
  /** Aus dem Text der Notiz entstanden (seit 1.24.0) — „✍️ Notiz-Blasen ausblenden" blendet sie aus. */
  nt?: boolean;
  /** Number of a numbered list item in the note, e.g. "1." (since 1.32.4) — display only, never saved. */
  num?: string;
  /**
   * Feste Seite (links/rechts der Wurzel). Fehlt der Wert, entscheidet das
   * Layout automatisch bzw. der Ast erbt die Seite seines Elternteils.
   */
  side?: NodeSide;
  /**
   * **Loser Zweig** — haengt an keinem Baum (`parent === null`), ist aber
   * nicht die Wurzel.
   *
   * Gedacht fuer Einfaelle, die noch keinen Platz haben: erst hinschreiben,
   * spaeter anhaengen (Ziehen auf einen Knoten oder Kontextmenue). Ein loser
   * Zweig darf eigene Kinder haben — er verhaelt sich wie eine zweite Wurzel,
   * nur ohne Anspruch auf den Kartentitel.
   */
  loose?: boolean;
  /** Manuelle Reihenfolge unter den Geschwistern. */
  order: number;
}

/** Freie Querverbindung zwischen zwei beliebigen Knoten (gestrichelt gezeichnet). */
export interface CrossLink {
  from: string;
  to: string;
  label?: string;
}

export interface MindMapDoc {
  version: 1;
  title: string;
  layout: LayoutMode;
  nodes: MindNode[];
  links: CrossLink[];
  /**
   * Zwei-Wege-Abgleich: Der Text der Notiz (`#`, Absaetze, Punkte) und die
   * Karte sind dasselbe. Aus = wie bis 1.14: nur die Karte schreibt, und nur
   * in ihren eigenen Bereich.
   */
  sync?: boolean;
  /**
   * Notizen, die DIESE Karte einbetten (ihre Link-Ziele) — von dort
   * eingetragen. Daran zeigt die Wurzel ihr 🔗 und bietet das Häkchen an.
   */
  hosts?: string[];
  /**
   * Diese Karte zeigt die Äste der Notizen, die sie einbetten, NICHT. Dort
   * ändert das nichts: Wer einbettet, sieht weiter die Äste von hier.
   */
  noGuests?: boolean;
  /** Form, in der die losen Zweige zuletzt in den Text geschrieben wurden: 2 = je eine eigene `#`. */
  looseForm?: 2;
  /** Main branches in the note (since 1.33.0): 2 = `##` (the title `# 🧠 …` is the only `#`); missing = `#` as before. */
  headStart?: 2;
}

/** Farbe des Wurzelknotens (neutral, traegt in Light und Dark weissen Text). */
export const ROOT_COLOR = "#3a4150";

/** Kraeftige Palette fuer die Hauptaeste — funktioniert in Light und Dark. */
export const BRANCH_COLORS = [
  "#e8543f",
  "#f0932b",
  "#f6c342",
  "#7bc043",
  "#2fbf9f",
  "#3aa0e6",
  "#6c5ce7",
  "#d63bad",
  "#8d6e63",
  "#546e7a",
];

let idCounter = 0;

export function newId(): string {
  idCounter += 1;
  return (
    "n" +
    Date.now().toString(36) +
    "-" +
    idCounter.toString(36) +
    Math.floor(Math.random() * 1296).toString(36)
  );
}

export function emptyDoc(title: string): MindMapDoc {
  const root: MindNode = {
    id: newId(),
    text: title,
    parent: null,
    x: 0,
    y: 0,
    // Neue Karten: die Wurzel eckig, alles andere rund (Wunsch 22.10.2026).
    // Bestehende Karten tragen ihre Form im Datenblock und bleiben, wie sie sind.
    shape: "box",
    order: 0,
  };
  return { version: 1, title, layout: "map", nodes: [root], links: [] };
}

/* ------------------------------------------------------------------ */
/* Baum-Helfer                                                         */
/* ------------------------------------------------------------------ */

export function findNode(doc: MindMapDoc, id: string | null): MindNode | null {
  if (!id) return null;
  return doc.nodes.find((n) => n.id === id) ?? null;
}

/** Ist das ein loser Zweig (elternlos, aber nicht die Wurzel)? */
export function isLoose(node: MindNode): boolean {
  return node.parent === null && node.loose === true;
}

/** Alle losen Zweige, in Dokumentreihenfolge. */
export function looseNodes(doc: MindMapDoc): MindNode[] {
  return doc.nodes.filter(isLoose);
}

export function rootNode(doc: MindMapDoc): MindNode {
  // ⚠️ Lose Zweige haben ebenfalls `parent === null` — sie duerfen hier nie
  // gewinnen, sonst wandert der Kartentitel auf einen losen Einfall.
  const r = doc.nodes.find((n) => n.parent === null && !n.loose);
  if (r) return r;
  // Selbstheilung: verwaistes Dokument bekommt wieder eine Wurzel.
  const fallback = doc.nodes[0];
  if (fallback) {
    fallback.parent = null;
    return fallback;
  }
  const created = emptyDoc(doc.title).nodes[0];
  doc.nodes.push(created);
  return created;
}

export function childrenOf(doc: MindMapDoc, id: string): MindNode[] {
  return doc.nodes
    .filter((n) => n.parent === id)
    .sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
}

export function siblingsOf(doc: MindMapDoc, node: MindNode): MindNode[] {
  if (node.parent === null) return [node];
  return childrenOf(doc, node.parent);
}

/** Alle Nachfahren (ohne den Knoten selbst), Eltern vor Kindern. */
export function descendantsOf(doc: MindMapDoc, id: string): MindNode[] {
  const out: MindNode[] = [];
  const queue = childrenOf(doc, id);
  while (queue.length) {
    const n = queue.shift() as MindNode;
    out.push(n);
    queue.push(...childrenOf(doc, n.id));
  }
  return out;
}

export function ancestorsOf(doc: MindMapDoc, id: string): MindNode[] {
  const out: MindNode[] = [];
  let cur = findNode(doc, id);
  while (cur && cur.parent) {
    const p = findNode(doc, cur.parent);
    if (!p) break;
    out.push(p);
    cur = p;
  }
  return out;
}

/**
 * Tiefe eines Knotens. Die Wurzel ist 0, ihre Hauptaeste sind 1 …
 *
 * ⚠️ Ein loser Zweig zaehlt als **1**, obwohl er keinen Vorfahren hat. Sonst
 * bekaeme er die Schrift und Fuellung der Wurzel und saehe aus wie ein zweiter
 * Kartentitel — er soll aber wie ein Hauptast wirken.
 */
export function depthOf(doc: MindMapDoc, id: string): number {
  const node = findNode(doc, id);
  const tiefe = ancestorsOf(doc, id).length;
  if (node && isLoose(node)) return 1;
  if (node) {
    const wurzelLos = ancestorsOf(doc, id).some((a) => isLoose(a));
    if (wurzelLos) return tiefe + 1;
  }
  return tiefe;
}

/** Ist `maybeAncestor` ein Vorfahre von `id` (oder derselbe Knoten)? */
export function isAncestor(doc: MindMapDoc, maybeAncestor: string, id: string): boolean {
  if (maybeAncestor === id) return true;
  return ancestorsOf(doc, id).some((a) => a.id === maybeAncestor);
}

/** Der Hauptast (Tiefe 1), unter dem dieser Knoten haengt — oder er selbst. */
export function mainBranchOf(doc: MindMapDoc, node: MindNode): MindNode | null {
  // Ein loser Zweig ist sein eigener Hauptast — sonst faerbte er sich wie die
  // Wurzel und alle losen Zweige saehen gleich aus.
  if (isLoose(node)) return node;
  if (node.parent === null) return null;
  let cur: MindNode = node;
  const guard = new Set<string>();
  while (cur.parent !== null) {
    const p = findNode(doc, cur.parent);
    if (!p || guard.has(cur.id)) break;
    guard.add(cur.id);
    if (p.parent === null) return cur;
    cur = p;
  }
  return cur;
}

/** Effektive Farbe: eigene Farbe, sonst die des Hauptastes, sonst Palettenfarbe. */
export function colorOf(doc: MindMapDoc, node: MindNode): string {
  if (node.color) return node.color;

  // ⚠️ Den NÄCHSTEN gefärbten Vorfahren suchen, nicht gleich zum Hauptast
  // springen. Vorher wirkte eine Farbe, die man mitten im Baum setzte, nur auf
  // diese eine Blase — die Unteräste behielten stur die Farbe des Hauptastes.
  // Erwartet wird das Gegenteil: nach unten vererbt sich Farbe, nach oben nie
  // (Wunsch vom 29.08.2026).
  const root = rootNode(doc);
  let cur: MindNode = node;
  const gesehen = new Set<string>([node.id]);
  // Die Wurzel bleibt aussen vor: Ihre Farbe soll NICHT den ganzen Baum
  // einfärben, sonst wäre der Regenbogen der Hauptäste hin.
  while (cur.parent && cur.parent !== root.id) {
    const eltern = findNode(doc, cur.parent);
    if (!eltern || gesehen.has(eltern.id)) break;
    gesehen.add(eltern.id);
    if (eltern.color) return eltern.color;
    cur = eltern;
  }

  const branch = mainBranchOf(doc, node);
  if (!branch) return ROOT_COLOR;
  if (branch.color) return branch.color;
  const idx = childrenOf(doc, root.id).findIndex((c) => c.id === branch.id);
  return BRANCH_COLORS[(idx < 0 ? 0 : idx) % BRANCH_COLORS.length];
}

/**
 * Effektive Seite eines Knotens: eigene Festlegung, sonst die des Elternteils
 * (geerbt), sonst aus der aktuellen Position abgelesen. Bestimmt, wohin neue
 * Kinder wachsen und auf welcher Seite Griffe und Knoepfe sitzen.
 */
export function sideOf(doc: MindMapDoc, node: MindNode): NodeSide {
  if (node.side) return node.side;
  const root = rootNode(doc);
  if (node.id === root.id) return "right";
  const guard = new Set<string>([node.id]);
  let cur: MindNode | null = node;
  while (cur && cur.parent) {
    const p: MindNode | null = findNode(doc, cur.parent);
    if (!p || guard.has(p.id)) break;
    if (p.side && p.id !== root.id) return p.side;
    guard.add(p.id);
    cur = p;
  }
  return node.x >= root.x ? "right" : "left";
}

/**
 * Legt die Seite eines Astes fest — und **der ganze Teilbaum folgt**.
 *
 * ⚠️ Das Löschen der Untereinträge ist der eigentliche Kern. `sideOf()` erbt
 * die Seite zwar vom Elternteil, aber nur solange der Unterzweig KEINE eigene
 * trägt — und die bekommt er beim Ziehen oder aus einer früheren Ausrichtung.
 * Ohne das Zurücksetzen musste der Nutzer jeden Zweig einzeln umstellen
 * (gemeldet 15.08.2026: „ich möchte auf einen Knoten klicken und die
 * Ausrichtung ändern“).
 *
 * Gibt `false` zurück, wenn es den Knoten nicht gibt oder es die Wurzel ist —
 * die hat keine Seite.
 */
export function setSideCascade(
  doc: MindMapDoc,
  id: string,
  side: NodeSide | undefined
): boolean {
  const node = findNode(doc, id);
  if (!node || node.parent === null) return false;
  node.side = side;
  for (const d of descendantsOf(doc, id)) d.side = undefined;
  return true;
}

/** Spiegelt einen Teilbaum an einer senkrechten Achse (fuer den Seitenwechsel). */
export function mirrorSubtree(doc: MindMapDoc, id: string, axisX: number): void {
  const node = findNode(doc, id);
  if (!node) return;
  for (const n of [node, ...descendantsOf(doc, id)]) n.x = 2 * axisX - n.x;
}

/**
 * Klappt alle Hauptaeste ein, sodass nur noch Wurzel + Hauptzweige sichtbar
 * sind. Tiefere Klappzustaende bleiben erhalten und kommen beim Ausklappen
 * unveraendert zurueck.
 */
export function collapseToMainBranches(doc: MindMapDoc): number {
  const root = rootNode(doc);
  let changed = 0;
  root.collapsed = false;
  for (const branch of childrenOf(doc, root.id)) {
    if (childrenOf(doc, branch.id).length && !branch.collapsed) {
      branch.collapsed = true;
      changed++;
    }
  }
  return changed;
}

/** Klappt alles auf. */
export function expandAll(doc: MindMapDoc): number {
  let changed = 0;
  for (const n of doc.nodes) {
    if (n.collapsed) {
      n.collapsed = false;
      changed++;
    }
  }
  return changed;
}

/** Sind bereits alle Hauptaeste (mit Kindern) eingeklappt? */
export function isCollapsedToMain(doc: MindMapDoc): boolean {
  const root = rootNode(doc);
  const branches = childrenOf(doc, root.id).filter((b) => childrenOf(doc, b.id).length);
  return branches.length > 0 && branches.every((b) => b.collapsed);
}

/** Tiefen-erste Reihenfolge (Gliederungsreihenfolge). */
export function walkDepthFirst(
  doc: MindMapDoc,
  cb: (node: MindNode, depth: number) => void,
  opts: { includeLoose?: boolean } = {}
): void {
  const visit = (n: MindNode, depth: number) => {
    cb(n, depth);
    for (const c of childrenOf(doc, n.id)) visit(c, depth + 1);
  };
  visit(rootNode(doc), 0);
  // Standardmaessig NICHT mitlaufen: Wer den Baum durchgeht, meint meist den
  // Baum. Die Gliederung holt sich die losen Zweige ausdruecklich dazu.
  if (opts.includeLoose) for (const l of looseNodes(doc)) visit(l, 1);
}

/** Nur die sichtbaren Knoten (eingeklappte Teilbaeume ausgeblendet). */
export function visibleNodes(doc: MindMapDoc): MindNode[] {
  const out: MindNode[] = [];
  const visit = (n: MindNode) => {
    out.push(n);
    if (n.collapsed) return;
    for (const c of childrenOf(doc, n.id)) visit(c);
  };
  visit(rootNode(doc));
  // ⚠️ Lose Zweige haengen an keinem Baum — ohne diese Zeile waeren sie
  // unsichtbar, wuerden beim Entzerren uebersehen und beim Einpassen nicht
  // mitgerechnet.
  for (const l of looseNodes(doc)) visit(l);
  return out;
}

/* ------------------------------------------------------------------ */
/* Mutationen (rein am Modell — das Speichern macht die View)           */
/* ------------------------------------------------------------------ */

export function nextOrder(doc: MindMapDoc, parentId: string): number {
  const kids = childrenOf(doc, parentId);
  return kids.length ? Math.max(...kids.map((k) => k.order)) + 1 : 0;
}

/**
 * Neuer Unterzweig.
 *
 * ⚠️ Die Form wird NICHT vererbt (Ansage 13.08.2026). Jede Blase wird einzeln
 * von Hand auf eckig gestellt; neue Zweige sind immer rund — auch unter einem
 * eckigen Elternteil und auch unter der Wurzel.
 */
export function addChild(
  doc: MindMapDoc,
  parentId: string,
  text: string,
  x: number,
  y: number
): MindNode {
  const node: MindNode = {
    id: newId(),
    text,
    parent: parentId,
    x,
    y,
    order: nextOrder(doc, parentId),
  };
  doc.nodes.push(node);
  return node;
}

/** Loescht einen Knoten samt Teilbaum. Die Wurzel wird nie geloescht. */
export function removeNode(doc: MindMapDoc, id: string): void {
  const node = findNode(doc, id);
  // Die Wurzel nie — lose Zweige sehr wohl.
  if (!node || (node.parent === null && !node.loose)) return;
  const doomed = new Set([id, ...descendantsOf(doc, id).map((n) => n.id)]);
  doc.nodes = doc.nodes.filter((n) => !doomed.has(n.id));
  doc.links = doc.links.filter((l) => !doomed.has(l.from) && !doomed.has(l.to));
}

/** Haengt einen Knoten unter einen neuen Elternknoten. Zyklen werden verhindert. */
export function reparent(doc: MindMapDoc, id: string, newParentId: string): boolean {
  const node = findNode(doc, id);
  const parent = findNode(doc, newParentId);
  // Die Wurzel bleibt die Wurzel; ein LOSER Zweig darf sehr wohl angehaengt
  // werden — genau dafuer gibt es ihn.
  if (!node || !parent) return false;
  if (node.parent === null && !node.loose) return false;
  if (isAncestor(doc, id, newParentId)) return false; // wuerde eine Schleife bauen
  if (node.parent === newParentId) return false;
  node.parent = newParentId;
  node.loose = undefined;
  node.order = nextOrder(doc, newParentId);
  return true;
}

/**
 * Loest einen Ast vom Baum — er wird zum losen Zweig und behaelt seine Kinder.
 * Die Wurzel laesst sich nicht loesen.
 */
export function detachNode(doc: MindMapDoc, id: string): boolean {
  const node = findNode(doc, id);
  if (!node || node.parent === null) return false;
  node.parent = null;
  node.loose = true;
  node.side = undefined;
  node.order = looseNodes(doc).length;
  return true;
}

/** Verschiebt einen Knoten samt Teilbaum um (dx, dy). */
export function moveSubtree(doc: MindMapDoc, id: string, dx: number, dy: number): void {
  const node = findNode(doc, id);
  if (!node) return;
  node.x += dx;
  node.y += dy;
  for (const d of descendantsOf(doc, id)) {
    d.x += dx;
    d.y += dy;
  }
}

/** Repariert kaputte Verweise (verwaiste Eltern, Zyklen, doppelte Wurzeln). */
/**
 * Zeilenumbrüche zu einem Leerzeichen — Text, der einzeilig bleiben MUSS.
 *
 * ⚠️ Knotentext und Kartentitel landen beide in einzeiligen Formaten: der
 * Titel als Markdown-Überschrift (`# 🧠 …`), der Knotentext als eine Zeile im
 * Mermaid-Block und in der Gliederung. Ein Umbruch darin zerlegt die Notiz.
 * Siehe Falle 17 im HANDOFF — dort hat ein zweizeiliger Titel bei JEDEM
 * Speichern eine Zeile an die Datei angehängt, 255 Stück waren es am Ende.
 */
export function einzeilig(text: string): string {
  // ⚠️ NUR Zeilenumbrüche. Ein erster Entwurf hat zusätzlich mehrfache
  // Leerzeichen zusammengezogen — das ändert den Text des Nutzers, und der ist
  // unantastbar. Beim Reparieren der echten Notiz wäre aus
  // "Abschnitte in  der PDF" ungefragt "Abschnitte in der PDF" geworden.
  return text.replace(/\s*[\r\n]+\s*/g, " ").trim();
}

export function sanitize(doc: MindMapDoc): MindMapDoc {
  const byId = new Map(doc.nodes.map((n) => [n.id, n]));

  // ⚠️ Zuerst alles einzeilig machen. Das ist die EINE Stelle, an der jeder
  // Weg vorbeikommt: Umbenennen, Einfügen, Wiederherstellen, Import aus einer
  // von Hand bearbeiteten Notiz. Wer es nur beim Umbenennen abfängt, hat es
  // bei den anderen drei Wegen wieder offen.
  doc.title = einzeilig(doc.title);
  for (const n of doc.nodes) n.text = einzeilig(n.text);

  // Doppelte IDs entfernen.
  const seen = new Set<string>();
  doc.nodes = doc.nodes.filter((n) => {
    if (seen.has(n.id)) return false;
    seen.add(n.id);
    return true;
  });

  // Verwaiste Eltern -> an die Wurzel haengen.
  //
  // ⚠️ Lose Zweige sind ABSICHTLICH elternlos und muessen hier ueberlebt
  // werden. Vor 1.9.0 zog `sanitize` jeden elternlosen Knoten an die Wurzel —
  // ein loser Zweig waere beim naechsten Speichern angewachsen.
  const roots = doc.nodes.filter((n) => n.parent === null && !n.loose);
  const root = roots[0] ?? doc.nodes.find((n) => !n.loose) ?? doc.nodes[0];
  if (!root) return emptyDoc(doc.title || "Mind Map");
  root.parent = null;
  root.loose = undefined;
  for (const n of doc.nodes) {
    if (n === root) continue;
    if (n.parent === null) {
      // Elternlos und nicht als lose markiert -> das war ein Fehler, anhaengen.
      if (!n.loose) n.parent = root.id;
      continue;
    }
    if (!byId.has(n.parent)) n.parent = root.id;
  }

  // Zyklen aufbrechen.
  for (const n of doc.nodes) {
    const guard = new Set<string>([n.id]);
    let cur = n.parent ? byId.get(n.parent) : undefined;
    while (cur) {
      if (guard.has(cur.id)) {
        n.parent = root.id;
        break;
      }
      guard.add(cur.id);
      cur = cur.parent ? byId.get(cur.parent) : undefined;
    }
  }

  // Verweise auf verschwundene Knoten in Querlinks kappen.
  const alive = new Set(doc.nodes.map((n) => n.id));
  doc.links = (doc.links ?? []).filter(
    (l) => alive.has(l.from) && alive.has(l.to) && l.from !== l.to
  );

  for (const n of doc.nodes) {
    if (typeof n.order !== "number" || !isFinite(n.order)) n.order = 0;
    if (typeof n.x !== "number" || !isFinite(n.x)) n.x = 0;
    if (typeof n.y !== "number" || !isFinite(n.y)) n.y = 0;
  }

  doc.title = doc.title || root.text || "Mind Map";
  return doc;
}

export function cloneDoc(doc: MindMapDoc): MindMapDoc {
  return JSON.parse(JSON.stringify(doc)) as MindMapDoc;
}
