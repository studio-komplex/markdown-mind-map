/**
 * Auto-Layouts. Sie setzen `x`/`y` aller Knoten neu.
 *
 * `free` = Handarbeit des Nutzers (kein Layout). Alle anderen Modi ordnen den
 * Baum ueberschneidungsarm an; der Nutzer kann danach jeden Ast weiterziehen —
 * das schaltet die Map automatisch auf `free`.
 */

import {
  BRANCH_COLORS,
  LayoutMode,
  MindMapDoc,
  MindNode,
  childrenOf,
  findNode,
  rootNode,
  sideOf,
  visibleNodes,
} from "./model";

export interface Size {
  w: number;
  h: number;
}

export type Measure = (node: MindNode) => Size;

const H_GAP = 64; // waagerechter Abstand zwischen zwei Ebenen
const V_GAP = 22; // senkrechter Abstand zwischen Geschwistern
const RING_GAP = 190; // Ringabstand im radialen Modus

function visibleChildren(doc: MindMapDoc, node: MindNode): MindNode[] {
  return node.collapsed ? [] : childrenOf(doc, node.id);
}

/* ------------------------------------------------------------------ */
/* Waagerechter Baum (Grundlage fuer map / right / down)                */
/* ------------------------------------------------------------------ */

/** Gesamthoehe eines Teilbaums inkl. Abstaenden. */
function subtreeHeight(
  doc: MindMapDoc,
  node: MindNode,
  measure: Measure,
  cache: Map<string, number>
): number {
  const hit = cache.get(node.id);
  if (hit !== undefined) return hit;
  const kids = visibleChildren(doc, node);
  const own = measure(node).h + V_GAP;
  let h: number;
  if (!kids.length) {
    h = own;
  } else {
    h = kids.reduce((sum, k) => sum + subtreeHeight(doc, k, measure, cache), 0);
    h = Math.max(h, own);
  }
  cache.set(node.id, h);
  return h;
}

/**
 * Legt einen Teilbaum ab `node` nach rechts (`dir = 1`) oder links (`dir = -1`).
 * `xEdge` ist die Kante, an der die Ebene beginnt; `yTop` die obere Kante des Bandes.
 */
function placeHorizontal(
  doc: MindMapDoc,
  node: MindNode,
  measure: Measure,
  cache: Map<string, number>,
  xEdge: number,
  yTop: number,
  dir: 1 | -1
): void {
  const size = measure(node);
  const height = subtreeHeight(doc, node, measure, cache);
  node.x = xEdge + dir * (size.w / 2);
  node.y = yTop + height / 2;

  const kids = visibleChildren(doc, node);
  if (!kids.length) return;
  const childEdge = xEdge + dir * (size.w + H_GAP);
  let cursor = yTop;
  for (const kid of kids) {
    placeHorizontal(doc, kid, measure, cache, childEdge, cursor, dir);
    cursor += subtreeHeight(doc, kid, measure, cache);
  }
}

/**
 * Klassische Mind Map: Hauptaeste wechseln zwischen rechts und links.
 * Aeste mit fest eingestellter Seite (`side`) bleiben dort, wo der Nutzer sie
 * haben will; nur die uebrigen werden abwechselnd verteilt.
 */
function layoutMap(doc: MindMapDoc, measure: Measure): void {
  const root = rootNode(doc);
  const cache = new Map<string, number>();
  const branches = visibleChildren(doc, root);
  root.x = 0;
  root.y = 0;

  const right: MindNode[] = [];
  const left: MindNode[] = [];
  let autoCount = 0;
  for (const b of branches) {
    if (b.side === "right") right.push(b);
    else if (b.side === "left") left.push(b);
    else (autoCount++ % 2 === 0 ? right : left).push(b);
  }

  const rootSize = measure(root);
  const run = (list: MindNode[], dir: 1 | -1) => {
    const total = list.reduce((s, n) => s + subtreeHeight(doc, n, measure, cache), 0);
    let cursor = -total / 2;
    const edge = dir * (rootSize.w / 2 + H_GAP);
    for (const n of list) {
      placeHorizontal(doc, n, measure, cache, edge, cursor, dir);
      cursor += subtreeHeight(doc, n, measure, cache);
    }
  };
  run(right, 1);
  run(left, -1);
}

/** Alles nach rechts (aufgeraeumter Gliederungsbaum). */
function layoutRight(doc: MindMapDoc, measure: Measure): void {
  const root = rootNode(doc);
  const cache = new Map<string, number>();
  const total = subtreeHeight(doc, root, measure, cache);
  placeHorizontal(doc, root, measure, cache, -measure(root).w / 2, -total / 2, 1);
}

/** Organigramm von oben nach unten. */
function layoutDown(doc: MindMapDoc, measure: Measure): void {
  // Erst waagerecht rechnen, dann Achsen tauschen — spart eine zweite Routine.
  const swapped: Measure = (n) => {
    const s = measure(n);
    return { w: s.h + 34, h: s.w + 26 };
  };
  layoutRight(doc, swapped);
  for (const n of doc.nodes) {
    const x = n.x;
    n.x = n.y;
    n.y = x;
  }
}

/** Stern: Tiefe = Radius, Kinder erben das Winkelfenster ihres Elternteils. */
function layoutRadial(doc: MindMapDoc, measure: Measure): void {
  const root = rootNode(doc);
  root.x = 0;
  root.y = 0;

  const leafCache = new Map<string, number>();
  const leafCount = (node: MindNode): number => {
    const hit = leafCache.get(node.id);
    if (hit !== undefined) return hit;
    const kids = visibleChildren(doc, node);
    const c = kids.length ? kids.reduce((s, k) => s + leafCount(k), 0) : 1;
    leafCache.set(node.id, c);
    return c;
  };

  const place = (node: MindNode, depth: number, a0: number, a1: number) => {
    if (depth > 0) {
      const mid = (a0 + a1) / 2;
      const radius = depth * RING_GAP + measure(node).w / 6;
      node.x = Math.cos(mid) * radius;
      node.y = Math.sin(mid) * radius;
    }
    const kids = visibleChildren(doc, node);
    if (!kids.length) return;
    const total = kids.reduce((s, k) => s + leafCount(k), 0) || 1;
    let a = a0;
    for (const kid of kids) {
      const span = ((a1 - a0) * leafCount(kid)) / total;
      place(kid, depth + 1, a, a + span);
      a += span;
    }
  };
  place(root, 0, -Math.PI / 2, (3 * Math.PI) / 2);
}

export function applyLayout(doc: MindMapDoc, mode: LayoutMode, measure: Measure): void {
  switch (mode) {
    case "map":
      layoutMap(doc, measure);
      break;
    case "right":
      layoutRight(doc, measure);
      break;
    case "down":
      layoutDown(doc, measure);
      break;
    case "radial":
      layoutRadial(doc, measure);
      break;
    case "free":
    default:
      break;
  }
}

/* ------------------------------------------------------------------ */
/* Ueberlappungen aufloesen                                            */
/* ------------------------------------------------------------------ */

export interface DeclutterResult {
  /** Knoten, die sich sichtbar bewegt haben. */
  moved: number;
  /** Gebrauchte Durchgaenge. */
  passes: number;
  /** Noch ueberlappende Paare — 0 heisst sauber. */
  remaining: number;
}

/** Abstand, den zwei Knoten mindestens halten sollen. */
const DECLUTTER_MARGIN = 16;
/**
 * Daempfung: Jedes Paar wird pro Durchgang nur teilweise auseinandergeschoben.
 * Voll zu trennen loest das eine Paar sofort — und schiebt den Knoten dafuer in
 * den naechsten. Mit Daempfung pendelt sich das Feld ein.
 */
const DECLUTTER_DAMPING = 0.55;

/**
 * Schiebt einander ueberdeckende Knoten auseinander, **ohne** die Anordnung neu
 * zu bauen. Gedacht fuer den Stern und fuer frei gezogene Karten, bei denen
 * Beschriftungen uebereinander liegen und unlesbar werden.
 *
 * Verfahren: Jedes Paar wird entlang der Achse der **geringsten Durchdringung**
 * getrennt — so bewegt sich am wenigsten und die Anmutung der Karte bleibt.
 * Die Wurzel bleibt fest, sonst wandert die ganze Karte davon.
 *
 * ⚠️ Ohne Zufall: Liegen zwei Knoten exakt aufeinander, entscheidet die
 * Reihenfolge im Dokument, wer nach links geht. Sonst saehe dieselbe Karte
 * nach jedem Aufruf anders aus — und der Selbsttest waere wertlos.
 */
export function resolveOverlaps(
  doc: MindMapDoc,
  measure: Measure,
  opts: { margin?: number; maxPasses?: number; maxExpansions?: number } = {}
): DeclutterResult {
  const margin = opts.margin ?? DECLUTTER_MARGIN;
  const passesProRunde = opts.maxPasses ?? 40;
  const maxExpansions = opts.maxExpansions ?? 14;
  const root = rootNode(doc);

  // Nur was man sieht: eingeklappte Teilbaeume stoeren niemanden.
  const sichtbar = visibleNodes(doc);
  if (sichtbar.length < 2) return { moved: 0, passes: 0, remaining: 0 };

  const kaesten = sichtbar.map((n) => {
    const s = measure(n);
    return { n, w: s.w + margin, h: s.h + margin };
  });
  const start = new Map(sichtbar.map((n) => [n.id, { x: n.x, y: n.y }]));

  /** Ein Durchgang ueber alle Paare. Gibt die Zahl der Ueberdeckungen zurueck. */
  const durchgang = (): number => {
    let kollisionen = 0;
    for (let a = 0; a < kaesten.length; a++) {
      for (let b = a + 1; b < kaesten.length; b++) {
        const A = kaesten[a];
        const B = kaesten[b];
        const dx = B.n.x - A.n.x;
        const dy = B.n.y - A.n.y;
        const ueberX = (A.w + B.w) / 2 - Math.abs(dx);
        const ueberY = (A.h + B.h) / 2 - Math.abs(dy);
        if (ueberX <= 0 || ueberY <= 0) continue; // beruehren sich nicht
        kollisionen++;

        // Achse der geringsten Durchdringung. Bei exakt gleicher Lage
        // (dx bzw. dy = 0) gilt „B nach rechts/unten" — fest, nicht zufaellig.
        let schubX = 0;
        let schubY = 0;
        if (ueberX < ueberY) schubX = (dx < 0 ? -1 : 1) * ueberX * DECLUTTER_DAMPING;
        else schubY = (dy < 0 ? -1 : 1) * ueberY * DECLUTTER_DAMPING;

        const aFest = A.n.id === root.id;
        const bFest = B.n.id === root.id;
        const anteilA = aFest ? 0 : bFest ? 1 : 0.5;
        const anteilB = bFest ? 0 : aFest ? 1 : 0.5;
        A.n.x -= schubX * anteilA;
        A.n.y -= schubY * anteilA;
        B.n.x += schubX * anteilB;
        B.n.y += schubY * anteilB;
      }
    }
    return kollisionen;
  };

  let passes = 0;
  let kollisionen = 0;
  for (let runde = 0; runde <= maxExpansions; runde++) {
    for (let p = 0; p < passesProRunde; p++) {
      passes++;
      kollisionen = durchgang();
      if (!kollisionen) break;
    }
    if (!kollisionen) break;

    // ⚠️ Seitliches Schieben allein reicht nicht. Stehen 15 Hauptzweige auf
    // EINEM Ring, ist der Ring zu klein — dann drueckt jedes geloeste Paar in
    // das naechste, und die Entspannung pendelt sich mit Restueberdeckung ein
    // (gemessen am Stern seiner echten Karte). Also Platz schaffen: alles vom
    // Wurzelpunkt weg dehnen und noch einmal entspannen. Das erhaelt die
    // Anmutung — der Stern bleibt ein Stern, er wird nur groesser.
    if (runde < maxExpansions) {
      for (const k of kaesten) {
        if (k.n.id === root.id) continue;
        k.n.x = root.x + (k.n.x - root.x) * 1.09;
        k.n.y = root.y + (k.n.y - root.y) * 1.09;
      }
    }
  }

  // Erst runden, DANN zaehlen: sonst gilt ein Knoten als bewegt, der nur um
  // Bruchteile gezuckt ist, und die Karte gaelte grundlos als veraendert.
  let moved = 0;
  for (const n of sichtbar) {
    n.x = Math.round(n.x);
    n.y = Math.round(n.y);
    const s = start.get(n.id);
    if (s && (n.x !== Math.round(s.x) || n.y !== Math.round(s.y))) moved++;
  }
  return { moved, passes, remaining: kollisionen };
}

/** Wie viele Knotenpaare ueberdecken sich gerade? (0 = alles lesbar) */
export function countOverlaps(doc: MindMapDoc, measure: Measure, margin = DECLUTTER_MARGIN): number {
  const sichtbar = visibleNodes(doc);
  let treffer = 0;
  for (let a = 0; a < sichtbar.length; a++) {
    for (let b = a + 1; b < sichtbar.length; b++) {
      const A = sichtbar[a];
      const B = sichtbar[b];
      const sa = measure(A);
      const sb = measure(B);
      const ueberX = (sa.w + sb.w) / 2 + margin - Math.abs(B.x - A.x);
      const ueberY = (sa.h + sb.h) / 2 + margin - Math.abs(B.y - A.y);
      if (ueberX > 0 && ueberY > 0) treffer++;
    }
  }
  return treffer;
}

/**
 * Startposition fuer einen frisch angelegten Knoten: rechts (bzw. links, je nach
 * Seite des Elternteils) neben dem Elternknoten, unterhalb seiner Geschwister.
 */
export function suggestPosition(
  doc: MindMapDoc,
  parent: MindNode,
  measure: Measure
): { x: number; y: number } {
  const root = rootNode(doc);
  // An der Wurzel abwechselnd nach rechts und links, sonst der Seite des
  // Elternastes folgen (dessen feste Einstellung schlaegt die Position).
  const dir =
    parent.id === root.id && !parent.side
      ? childrenOf(doc, parent.id).length % 2 === 0
        ? 1
        : -1
      : sideOf(doc, parent) === "right"
      ? 1
      : -1;
  const siblings = childrenOf(doc, parent.id);
  const pw = measure(parent).w;
  const x = parent.x + dir * (pw / 2 + H_GAP + 70);
  if (!siblings.length) return { x, y: parent.y };
  const lowest = Math.max(...siblings.map((s) => s.y));
  return { x, y: lowest + measure(siblings[siblings.length - 1]).h + V_GAP };
}

/**
 * Setzt Blasen, die nicht gezeichnet wurden (aus dem Text der Notiz oder aus
 * einer eingebetteten Karte), an einen freien Platz — und gibt neuen
 * Hauptaesten ihre Palettenfarbe, wie der ＋-Knopf es tut.
 *
 * Eine Stelle fuer die View und fuer den Nachzug bei geschlossener Karte.
 */
export function placeNew(doc: MindMapDoc, ids: string[], measure: Measure): void {
  if (!ids.length) return;
  const root = rootNode(doc);
  const neu = new Set(ids);
  const oberste: string[] = [];
  for (const id of ids) {
    const node = findNode(doc, id);
    const parent = node?.parent ? findNode(doc, node.parent) : null;
    if (!node || !parent) continue; // lose Zweige behalten ihren vorlaeufigen Platz
    if (parent.id === root.id && !node.color) {
      const i = childrenOf(doc, root.id).findIndex((k) => k.id === id);
      node.color = BRANCH_COLORS[Math.max(i, 0) % BRANCH_COLORS.length];
    }
    // Was unter einem ebenfalls neuen Ast haengt, legt tidyBranches mit ihm.
    if (doc.layout !== "free" || neu.has(parent.id)) continue;
    // suggestPosition setzt unter die Geschwister — der Neue zaehlt dabei nicht mit.
    node.parent = "";
    const pos = suggestPosition(doc, parent, measure);
    node.parent = parent.id;
    node.x = pos.x;
    node.y = pos.y;
    oberste.push(id);
  }
  if (doc.layout !== "free") applyLayout(doc, doc.layout, measure);
  // Kommt ein ganzer Ast auf einmal (eingebettete Notiz, eingefuegter Text),
  // laegen seine Unterzweige sonst alle aufeinander (gemeldet 12.10.2026).
  else tidyBranches(doc, oberste, measure);
}

/** Wie ein einzelner Ast gelegt wird (`tidyBranches`). */
export type BranchForm = "auto" | "right" | "left" | "down" | "radial";

/**
 * Raeumt Aeste auf — **nur diese**, der Rest der Karte bleibt, wo er ist.
 *
 * Jeder Ast bleibt an seiner Stelle und bekommt seine Unterzweige als sauberen
 * Baum zur Seite. Danach rueckt er als Ganzes so weit hinauf oder hinunter,
 * bis er nichts mehr ueberdeckt — weder den Rest der Karte noch die Aeste, die
 * vor ihm dran waren. Der kuerzere Weg gewinnt.
 *
 * `ids`: Was unter einem ebenfalls genannten Ast haengt, wird mit ihm
 * geordnet und nicht einzeln. Gibt zurueck, wie viele Knoten sich bewegt haben.
 *
 * `form`: `auto` = zur Seite, auf der der Ast liegt · `right`/`left` = Baum
 * nach dieser Seite · `down` = Baum nach unten · `radial` = Stern um den Ast,
 * vom Elternknoten weg gefaechert.
 */
export function tidyBranches(
  doc: MindMapDoc,
  ids: string[],
  measure: Measure,
  form: BranchForm = "auto",
  margin = DECLUTTER_MARGIN
): number {
  const root = rootNode(doc);
  const byId = new Map(doc.nodes.map((n) => [n.id, n]));
  const gewaehlt = new Set(ids);
  gewaehlt.delete(root.id); // die Wurzel selbst bleibt stehen
  const oberste = Array.from(gewaehlt)
    .map((id) => byId.get(id))
    .filter((n): n is MindNode => {
      if (!n) return false;
      for (let p = n.parent ? byId.get(n.parent) : undefined; p; p = p.parent ? byId.get(p.parent) : undefined)
        if (gewaehlt.has(p.id)) return false;
      return true;
    })
    .sort((a, b) => a.y - b.y || a.x - b.x || a.id.localeCompare(b.id));
  if (!oberste.length) return 0;

  const teilbaum = (n: MindNode): MindNode[] => {
    const out = [n];
    for (const k of visibleChildren(doc, n)) out.push(...teilbaum(k));
    return out;
  };
  const dabei = new Set(oberste.flatMap((n) => teilbaum(n).map((k) => k.id)));
  const fest = visibleNodes(doc).filter((n) => !dabei.has(n.id));
  const groessen = new Map<string, Size>();
  const groesse = (n: MindNode): Size => {
    let s = groessen.get(n.id);
    if (!s) groessen.set(n.id, (s = measure(n)));
    return s;
  };
  const cache = new Map<string, number>();
  let moved = 0;

  for (const ast of oberste) {
    const eigene = teilbaum(ast);
    const vorher = eigene.map((n) => [n.x, n.y]);
    const x0 = ast.x;
    const y0 = ast.y;
    if (form === "radial") {
      // Vom Elternknoten weg faechern; ohne Elternknoten rundherum.
      const eltern = ast.parent ? byId.get(ast.parent) : undefined;
      const mitte = eltern ? Math.atan2(y0 - eltern.y, x0 - eltern.x) : 0;
      const weite = eltern ? Math.PI * 1.5 : Math.PI * 2;
      const blaetter = (n: MindNode): number => {
        const kids = visibleChildren(doc, n);
        return kids.length ? kids.reduce((s, k) => s + blaetter(k), 0) : 1;
      };
      const ring = Math.max(RING_GAP, (blaetter(ast) * 44) / weite);
      const setze = (n: MindNode, tiefe: number, a0: number, a1: number): void => {
        const kids = visibleChildren(doc, n);
        const summe = kids.reduce((s, k) => s + blaetter(k), 0) || 1;
        let a = a0;
        for (const kid of kids) {
          const span = ((a1 - a0) * blaetter(kid)) / summe;
          kid.x = x0 + Math.cos(a + span / 2) * ring * tiefe;
          kid.y = y0 + Math.sin(a + span / 2) * ring * tiefe;
          setze(kid, tiefe + 1, a, a + span);
          a += span;
        }
      };
      setze(ast, 1, mitte - weite / 2, mitte + weite / 2);
      // Ein Stern bleibt ein Stern: dehnen, bis sich im Ast nichts mehr ueberdeckt.
      const eng = () =>
        eigene.some((a, i) =>
          eigene.some(
            (b, j) =>
              j > i &&
              Math.abs(a.x - b.x) < (groesse(a).w + groesse(b).w) / 2 + margin &&
              Math.abs(a.y - b.y) < (groesse(a).h + groesse(b).h) / 2 + margin
          )
        );
      for (let runde = 0; runde < 40 && eng(); runde++)
        for (const n of eigene) {
          n.x = x0 + (n.x - x0) * 1.12;
          n.y = y0 + (n.y - y0) * 1.12;
        }
    } else if (form === "down") {
      // Wie die Anordnung „nach unten": waagerecht rechnen, dann Achsen tauschen.
      const quer: Measure = (n) => ({ w: groesse(n).h + 34, h: groesse(n).w + 26 });
      const querCache = new Map<string, number>();
      const hoehe = subtreeHeight(doc, ast, quer, querCache);
      placeHorizontal(doc, ast, quer, querCache, x0 - quer(ast).w / 2, y0 - hoehe / 2, 1);
      for (const n of eigene) {
        const dx = n.x - x0;
        n.x = x0 + (n.y - y0);
        n.y = y0 + dx;
      }
    } else {
      const dir: 1 | -1 = form === "right" ? 1 : form === "left" ? -1 : sideOf(doc, ast) === "right" ? 1 : -1;
      const hoehe = subtreeHeight(doc, ast, measure, cache);
      placeHorizontal(doc, ast, measure, cache, x0 - dir * (groesse(ast).w / 2), y0 - hoehe / 2, dir);
    }

    /** Wie weit in diese Richtung, bis der Ast nichts mehr ueberdeckt. */
    const weg = (richtung: 1 | -1): number => {
      let dy = 0;
      for (let runde = 0; runde < 400; runde++) {
        let noetig = 0;
        for (const s of eigene) {
          const gs = groesse(s);
          for (const f of fest) {
            const gf = groesse(f);
            const hoch = (gs.h + gf.h) / 2 + margin;
            if (Math.abs(s.x - f.x) >= (gs.w + gf.w) / 2 + margin || Math.abs(s.y + dy - f.y) >= hoch) continue;
            noetig = Math.max(noetig, hoch - richtung * (s.y + dy - f.y));
          }
        }
        if (noetig <= 0) return dy;
        dy += richtung * (noetig + 0.5);
      }
      return dy;
    };
    const runter = weg(1);
    const hinauf = runter === 0 ? 0 : weg(-1);
    const dy = Math.abs(hinauf) < Math.abs(runter) ? hinauf : runter;
    eigene.forEach((n, i) => {
      n.y += dy;
      if (Math.abs(n.x - vorher[i][0]) > 0.5 || Math.abs(n.y - vorher[i][1]) > 0.5) moved++;
    });
    fest.push(...eigene);
  }
  return moved;
}
