/**
 * Eingebettete Karten — `![[Notiz]]` (Auftrag 11.10.2026).
 *
 * Eine Blase mit `embed` fuehrt die Aeste der verknuepften Notiz als eigene
 * Unteraeste mit. Beide Karten zeigen dann dasselbe; wo gezeichnet wird, ist
 * egal. Jede Kopie merkt sich in `src`, welcher Knoten DORT sie ist — daran
 * finden sich beide Seiten wieder, auch nach dem Umbenennen.
 *
 * Mitgefuehrt werden Text, Kaestchen, Verknuepfung, Aufbau und Reihenfolge. Aeste
 * aus der anderen Karte tragen EINE Farbe — deren Leitfarbe (Ansage 13.10.2026:
 * „only take one color … the most used"): die unter den eigenen Aesten der
 * Herkunftskarte meistbenutzte. Platz, Farbe der eigenen Aeste
 * und Form bleiben Sache jeder Karte.
 *
 * Jede Seite schaltet nur, was SIE zeigt (Ansage 13.10.2026): `embed` an der
 * Blase = „die Aeste von dort hier zeigen", `noGuests` an der anderen Karte =
 * „die Aeste von hier dort nicht zeigen". Solange die Blase verknuepft bleibt
 * (`share`), werden die Aeste von hier weiter angeboten.
 *
 * Woher ein Ast stammt, merkt sich `guest`: Was von der anderen Karte kam,
 * ist hier nur zu Gast. `releaseEmbed` macht die Einbettung damit sauber
 * rueckgaengig — jede Karte behaelt, was in ihr entstanden ist.
 *
 * Ablauf (macht die View): erst `pullEmbed` — was dort neu ist, kommt her —,
 * dann `pushEmbed` — was hier neu ist, geht hin. Beim ersten Mal heisst das:
 * zusammenlegen. Was hier schon unter der Blase haengt, kommt dort dazu, und
 * umgekehrt; nichts wird geloescht.
 *
 * ⚠️ Nur EINE Ebene: Was die andere Karte ihrerseits einbettet, erscheint hier
 * als gewoehnliche Verknuepfung. Sonst wuechsen zwei Karten, die sich
 * gegenseitig einbetten, bei jedem Abgleich weiter.
 *
 * Frei von Obsidian und damit ohne Geraet pruefbar.
 */

import { MindMapDoc, MindNode, colorOf, newId, removeNode, rootNode } from "./model";

/**
 * Die EINE Farbe, mit der Aeste in der anderen Karte erscheinen: die unter
 * ihnen **meistbenutzte** (Ansage 13.10.2026). Gezaehlt werden nur eigene
 * Aeste; bei Gleichstand gewinnt, was zuerst kommt. `sonst`, wenn es keine gibt.
 */
function leitfarbe(doc: MindMapDoc, aeste: MindNode[], sonst: string): string {
  const zahl = new Map<string, number>();
  let beste = sonst;
  let meiste = 0;
  for (const n of aeste) {
    if (n.guest) continue;
    const farbe = colorOf(doc, n);
    const z = (zahl.get(farbe) ?? 0) + 1;
    zahl.set(farbe, z);
    if (z > meiste) {
      meiste = z;
      beste = farbe;
    }
  }
  return beste;
}

/** Setzt die Farbe eines Gastes: oben die Leitfarbe, darunter erbt er sie. */
function faerbe(gast: MindNode, eltern: MindNode, farbe: string): boolean {
  const soll = eltern.guest ? undefined : farbe;
  if (gast.color === soll) return false;
  gast.color = soll;
  return true;
}

/** Was von den Knoten DORT zuletzt bekannt war — daran zeigt sich, was dort geaendert wurde. */
export type EmbedSnap = Map<string, { text: string; parent: string; link?: string; check?: boolean }>;

export interface EmbedResult {
  /** Neu angelegte Knoten — sie brauchen noch einen Platz. */
  added: string[];
  changed: boolean;
}

/**
 * Die Knoten unter `start`, Eltern vor Kindern, Geschwister in ihrer Reihenfolge.
 * In eingebettete Aeste wird nicht hineingegangen — sie gehoeren einer dritten
 * Karte. `own` laesst zusaetzlich fremde Kopien aus (Knoten mit `src`).
 */
function under(doc: MindMapDoc, start: string, own: boolean): MindNode[] {
  const kids = new Map<string, MindNode[]>();
  for (const n of doc.nodes) {
    if (!n.parent || (own && n.src)) continue;
    const list = kids.get(n.parent);
    if (list) list.push(n);
    else kids.set(n.parent, [n]);
  }
  const out: MindNode[] = [];
  const visit = (id: string) => {
    const list = kids.get(id);
    if (!list) return;
    list.sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
    for (const k of list) {
      out.push(k);
      if (!k.embed) visit(k.id);
    }
  };
  visit(start);
  return out;
}

const push = (map: Map<string, string[]>, key: string, id: string) => {
  const list = map.get(key);
  if (list) list.push(id);
  else map.set(key, [id]);
};

/** Setzt die Kinder in die Reihenfolge `ids`; was nicht dazugehoert, bleibt dahinter. */
function order(doc: MindMapDoc, folge: Map<string, string[]>): boolean {
  let changed = false;
  const byId = new Map(doc.nodes.map((n) => [n.id, n]));
  for (const [parent, ids] of folge) {
    const dabei = new Set(ids);
    const rest = doc.nodes
      .filter((n) => n.parent === parent && !dabei.has(n.id))
      .sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
    [...ids.map((id) => byId.get(id) as MindNode), ...rest].forEach((n, i) => {
      if (n.order === i) return;
      n.order = i;
      changed = true;
    });
  }
  return changed;
}

/** Stand der eigenen Knoten einer Karte — nach jedem Abgleich festhalten. */
export function embedSnap(target: MindMapDoc): EmbedSnap {
  const snap: EmbedSnap = new Map();
  for (const t of under(target, rootNode(target).id, true))
    snap.set(t.id, { text: t.text, parent: t.parent as string, link: t.link, check: t.check });
  return snap;
}

/**
 * Dort -> hier: uebernimmt unter `w`, was in der eingebetteten Karte neu,
 * anders oder weg ist.
 *
 * `base` = Stand von dort beim letzten Abgleich. Nur was sich DORT seither
 * geaendert hat, wird uebernommen — was hier inzwischen gezeichnet wurde,
 * bleibt. Ohne `base` (erstes Mal, frisch geladen) gilt die Karte dort.
 */
export function pullEmbed(host: MindMapDoc, w: MindNode, target: MindMapDoc, base?: EmbedSnap): EmbedResult {
  const wurzel = rootNode(target).id;
  const hier = under(host, w.id, false);
  const bySrc = new Map<string, MindNode>();
  for (const h of hier) if (h.src) bySrc.set(h.src, h);
  const dort = under(target, wurzel, true);
  const farbeDort = leitfarbe(target, dort, colorOf(target, rootNode(target)));
  const folge = new Map<string, string[]>();
  const added: string[] = [];
  let changed = false;

  for (const t of dort) {
    const hp = t.parent === wurzel ? w : bySrc.get(t.parent as string);
    if (!hp) continue; // der Elternast fehlt hier — dann fehlt auch das Kind
    const was = base?.get(t.id);
    let h = bySrc.get(t.id);
    if (!h) {
      if (was) continue; // hier geloescht, dort unveraendert: bleibt weg (pushEmbed loescht es dort)
      // Dort neu. Haengt derselbe Ast schon hier, IST er es — nicht doppelt anlegen.
      const eltern = hp.id;
      h = hier.find((n) => !n.src && n.parent === eltern && n.text === t.text);
      if (h) h.src = t.id;
      else {
        h = {
          id: newId(),
          text: t.text,
          parent: eltern,
          // Vorlaeufig — die View setzt neue Blasen ordentlich hin.
          x: hp.x + 220,
          y: hp.y + 44 * (folge.get(eltern)?.length ?? 0),
          order: 0,
          src: t.id,
          guest: true,
        };
        if (t.link) h.link = t.link;
        if (t.check !== undefined) h.check = t.check;
        // Ein Absatz dort ist auch hier ein Absatz — keine Ueberschrift.
        if (t.kind === "text") h.kind = "text";
        faerbe(h, hp, farbeDort);
        host.nodes.push(h);
        added.push(h.id);
      }
      bySrc.set(t.id, h);
      changed = true;
    } else {
      if ((!was || was.text !== t.text) && h.text !== t.text) {
        h.text = t.text;
        changed = true;
      }
      if ((!was || was.check !== t.check) && h.check !== t.check) {
        h.check = t.check;
        changed = true;
      }
      // Die Einbettung selbst wandert nicht mit — nur die Verknuepfung.
      if ((!was || was.link !== t.link) && !h.embed && h.link !== t.link) {
        h.link = t.link;
        changed = true;
      }
      if ((!was || was.parent !== t.parent) && h.parent !== hp.id) {
        h.parent = hp.id;
        changed = true;
      }
      if (h.guest && faerbe(h, hp, farbeDort)) changed = true;
    }
    push(folge, hp.id, h.id);
  }

  // Dort geloescht -> hier auch. Mit Stand: was der Stand kannte. Ohne Stand
  // nur Gaeste — Eigenes, das dort fehlt (nach „Rueckgaengig", nach dem Loesen
  // einer Einbettung), bleibt und geht beim Schreiben wieder hinueber.
  const gibt = new Set(dort.map((t) => t.id));
  for (const [src, h] of bySrc) {
    if (gibt.has(src) || !host.nodes.includes(h)) continue;
    // Eigenes bleibt, wenn es dort fehlt, weil niemand den Stand kennt — oder
    // weil die Karte dort die Aeste von hier nicht (mehr) zeigt.
    if (!h.guest && (!base || target.noGuests)) h.src = undefined;
    else if (!base || base.has(src)) {
      removeNode(host, h.id);
      changed = true;
    }
  }

  if (order(host, folge)) changed = true;
  return { added, changed };
}

/**
 * Hier -> dort: schreibt in die eingebettete Karte, was unter `w` steht.
 *
 * ⚠️ Nur nach `pullEmbed` aufrufen, sobald sich die Karte dort geaendert hat:
 * Was hier unter `w` fehlt, wird dort GELOESCHT.
 */
export function pushEmbed(host: MindMapDoc, w: MindNode, target: MindMapDoc): EmbedResult {
  const wurzel = rootNode(target);
  const tById = new Map(target.nodes.map((n) => [n.id, n]));
  const hById = new Map(host.nodes.map((n) => [n.id, n]));
  const eigen = new Set(under(target, wurzel.id, true).map((t) => t.id));
  const farbeHier = leitfarbe(host, under(host, w.id, false), colorOf(host, w));
  const eltern = new Set(host.nodes.map((n) => n.parent));
  const bleibt = new Set<string>();
  const folge = new Map<string, string[]>();
  const added: string[] = [];
  let changed = false;

  for (const h of under(host, w.id, false)) {
    const hp = hById.get(h.parent as string) as MindNode;
    const tp = hp === w ? wurzel : hp.src && eigen.has(hp.src) ? tById.get(hp.src) : undefined;
    if (!tp) continue;
    let t = h.src && eigen.has(h.src) ? tById.get(h.src) : undefined;
    if (!t) {
      if (target.noGuests) continue; // dort will man die Aeste von hier nicht sehen
      if (!h.text.trim() && !eltern.has(h.id)) continue; // leere Blase: entsteht gerade erst
      t = {
        id: newId(),
        text: h.text,
        parent: tp.id,
        x: tp.x + 220,
        y: tp.y + 44 * (folge.get(tp.id)?.length ?? 0),
        order: Math.max(-1, ...target.nodes.filter((n) => n.parent === tp.id).map((n) => n.order)) + 1,
        guest: true, // dort nur zu Gast: es stammt von hier
      };
      if (h.link && !h.embed) t.link = h.link;
      if (h.check !== undefined) t.check = h.check;
      if (h.kind === "text") t.kind = "text";
      faerbe(t, tp, farbeHier);
      target.nodes.push(t);
      tById.set(t.id, t);
      eigen.add(t.id);
      h.src = t.id;
      added.push(t.id);
      changed = true;
    } else {
      if (t.text !== h.text) {
        t.text = h.text;
        changed = true;
      }
      if (t.check !== h.check) {
        t.check = h.check;
        changed = true;
      }
      if (!t.embed && !h.embed && t.link !== h.link) {
        t.link = h.link;
        changed = true;
      }
      if (t.parent !== tp.id) {
        t.parent = tp.id;
        changed = true;
      }
      if (t.guest && faerbe(t, tp, farbeHier)) changed = true;
    }
    bleibt.add(t.id);
    push(folge, tp.id, t.id);
  }

  // Hier geloescht -> dort auch. ⚠️ Zeigt diese Karte die Aeste von dort gar
  // nicht (`embed` aus), fehlen sie hier ABSICHTLICH — dann faellt dort nur
  // weg, was von hier stammte, und die Reihenfolge dort bleibt, wie sie ist.
  for (const id of eigen) {
    const t = tById.get(id);
    if (bleibt.has(id) || !t || !(w.embed || t.guest) || !target.nodes.includes(t)) continue;
    removeNode(target, id);
    changed = true;
  }

  if (w.embed && order(target, folge)) changed = true;
  return { added, changed };
}

/**
 * Entfernt aus `doc` die Aeste `weg`. Was nicht dazugehoert, aber darunter
 * haengt, rueckt zum naechsten bleibenden Ast hinauf (`sonst`, wenn es keinen gibt).
 */
function entferne(doc: MindMapDoc, weg: Set<string>, sonst: MindNode): void {
  const byId = new Map(doc.nodes.map((n) => [n.id, n]));
  for (const n of doc.nodes) {
    if (weg.has(n.id) || !n.parent || !weg.has(n.parent)) continue;
    let p = byId.get(n.parent);
    while (p && weg.has(p.id)) p = p.parent ? byId.get(p.parent) : undefined;
    n.parent = (p ?? sonst).id;
  }
  // removeNode nimmt mit, was noch darunter haengt (Kopien einer dritten Karte).
  for (const id of weg) removeNode(doc, id);
}

/**
 * Loest die Einbettung unter `w` — und macht sie rueckgaengig.
 *
 * Hier verschwinden die Aeste, die von dort kamen; dort (`target`, falls
 * mitgegeben) die, die von hier kamen. **Nichts geht verloren:** Jeder Ast
 * bleibt in der Karte, in der er entstanden ist. Eigenes, das unter einem
 * Gast haengt, rueckt eine Ebene hinauf.
 *
 * Aeste ohne Herkunft (vor 1.18 eingebettet) gelten als eigene und bleiben.
 * Gibt zurueck, ob sich `target` geaendert hat.
 */
export function releaseEmbed(host: MindMapDoc, w: MindNode, target?: MindMapDoc): boolean {
  const hier = under(host, w.id, false);
  const vonHier = new Set<string>(); // IDs dort, deren Gegenstueck hier ein EIGENER Ast ist
  for (const n of hier) {
    if (n.guest) continue;
    if (n.src) vonHier.add(n.src);
    n.src = undefined;
  }
  entferne(host, new Set(hier.filter((n) => n.guest).map((n) => n.id)), w);
  w.embed = w.share = undefined;
  if (!target) return false;
  const dort = new Set(target.nodes.filter((t) => t.guest && vonHier.has(t.id)).map((t) => t.id));
  if (dort.size) entferne(target, dort, rootNode(target));
  return dort.size > 0;
}

/**
 * Nimmt aus einer eingebetteten Karte alle Aeste heraus, die aus den Notizen
 * stammen, die sie einbetten. Eigenes darunter rueckt hinauf. Gibt die Zahl zurueck.
 *
 * (Gaeste MIT `src` bleiben — das sind Kopien einer Karte, die diese hier selbst einbettet.)
 */
export function dropGuests(doc: MindMapDoc): number {
  const weg = new Set(doc.nodes.filter((n) => n.guest && !n.src).map((n) => n.id));
  if (weg.size) entferne(doc, weg, rootNode(doc));
  return weg.size;
}

/** Haengt unter `w` etwas, das dort noch fehlt? */
export function hasUnpushed(host: MindMapDoc, w: MindNode): boolean {
  return under(host, w.id, false).some((h) => !h.src && !!h.text.trim());
}

/**
 * Haken an der Blase weg: Die Aeste von dort verschwinden HIER — sonst nichts.
 * Die eigenen Aeste bleiben verbunden und werden dort weiter gezeigt, solange
 * die andere Karte das will. Eigenes unter einem Gast rueckt hinauf.
 */
export function hideEmbed(host: MindMapDoc, w: MindNode): void {
  entferne(host, new Set(under(host, w.id, false).filter((n) => n.guest).map((n) => n.id)), w);
  w.embed = undefined;
  w.share = true;
}
