/**
 * Selbsttest der Kernlogik (ohne Obsidian).
 *
 *   node tools/selftest.mjs
 *
 * Prueft: Markdown-Round-Trip, Sonderzeichen in Mermaid, Import bestehender
 * Mermaid-Mindmaps und Gliederungen, Layout-Ueberschneidungen, Baum-Mutationen.
 */

import esbuild from "esbuild";
import { fileURLToPath } from "url";
import path from "path";
import fs from "fs";
import os from "os";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");

/* --- Quellen zu einem ESM-Modul buendeln (render/view/main bleiben aussen) --- */
const outfile = path.join(os.tmpdir(), `mms-selftest-${process.pid}.mjs`);
await esbuild.build({
  entryPoints: [path.join(root, "src", "serialize.ts")],
  bundle: true,
  format: "esm",
  platform: "node",
  target: "es2020",
  outfile,
  logLevel: "warning",
});
const layoutFile = path.join(os.tmpdir(), `mms-selftest-layout-${process.pid}.mjs`);
await esbuild.build({
  entryPoints: [path.join(root, "src", "layout.ts")],
  bundle: true,
  format: "esm",
  platform: "node",
  target: "es2020",
  outfile: layoutFile,
  logLevel: "warning",
});
const modelFile = path.join(os.tmpdir(), `mms-selftest-model-${process.pid}.mjs`);
await esbuild.build({
  entryPoints: [path.join(root, "src", "model.ts")],
  bundle: true,
  format: "esm",
  platform: "node",
  target: "es2020",
  outfile: modelFile,
  logLevel: "warning",
});

const ablageFile = path.join(os.tmpdir(), `mms-selftest-ablage-${process.pid}.mjs`);
await esbuild.build({
  entryPoints: [path.join(root, "src", "ablage.ts")],
  bundle: true,
  format: "esm",
  platform: "node",
  target: "es2020",
  outfile: ablageFile,
  logLevel: "warning",
});

// render.ts fasst das DOM erst INNERHALB seiner Funktionen an — die reinen
// Geometrie-Helfer (`cornerRadius`) lassen sich deshalb hier mitpruefen.
const renderFile = path.join(os.tmpdir(), `mms-selftest-render-${process.pid}.mjs`);
await esbuild.build({
  entryPoints: [path.join(root, "src", "render.ts")],
  bundle: true,
  format: "esm",
  platform: "node",
  target: "es2020",
  outfile: renderFile,
  logLevel: "warning",
});

const S = await import(`file://${outfile}`);
const L = await import(`file://${layoutFile}`);
const M = await import(`file://${modelFile}`);
const R = await import(`file://${renderFile}`);
const A = await import(`file://${ablageFile}`);

/* --- Mini-Testrahmen --- */
let pass = 0;
const failures = [];
function check(name, condition, detail = "") {
  if (condition) {
    pass++;
    console.log(`  ok   ${name}`);
  } else {
    failures.push(`${name}${detail ? ` — ${detail}` : ""}`);
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ""}`);
  }
}
function section(title) {
  console.log(`\n${title}`);
}

const TODAY = "2026-07-25";
const render = (doc, fm = null) =>
  S.docToMarkdown(doc, { existingFrontmatter: fm, today: TODAY });

/** Baum als eingerueckter Text — macht Vergleiche lesbar. */
function shape(doc) {
  const lines = [];
  M.walkDepthFirst(doc, (n, d) => lines.push("  ".repeat(d) + n.text));
  return lines.join("\n");
}

/**
 * Prueft jede Zeile eines Mermaid-mindmap-Blocks auf Syntax, die der echte
 * Parser ablehnt. Die Regeln sind mit `tools/mermaid-probe.mjs` gegen
 * Mermaid 11 gemessen — nicht geraten.
 *
 * ⚠️ Die Vorgaengerfassung dieses Tests nahm `root((…))`-Zeilen ausdruecklich
 * AUS. Genau dort steckte der Fehler, den der Nutzer am 31.07. meldete
 * („Error parsing Mermaid diagram") — ein Test mit eingebautem blindem Fleck.
 */
function mermaidProblems(block) {
  const problems = [];
  const lines = block.split("\n").map((l) => l.trim()).filter(Boolean);
  for (const line of lines) {
    if (line === "mindmap") continue;

    // Verpackte Form: alles zwischen den Anführungszeichen ist erlaubt,
    // solange kein echtes " darin steckt.
    //
    // ⚠️ Seit 1.7.0 gehoeren auch die RUNDEN verpackten Formen dazu. Vorher
    // wurde jedes unsichere Label eckig verpackt (`["…"]`) — das war
    // unauffaellig, solange eckig nichts bedeutete. Mit der Sonde gegen
    // Mermaid 11 gemessen: `("…")` und `(("…"))` sind gueltig.
    const quoted =
      line.match(/^root\(\("(.*)"\)\)$/) ||
      line.match(/^[A-Za-z0-9_-]*\["(.*)"\]$/) ||
      line.match(/^\(\("(.*)"\)\)$/) ||
      line.match(/^\("(.*)"\)$/);
    if (quoted) {
      if (quoted[1].includes('"')) problems.push(`echtes Anführungszeichen: ${line}`);
      continue;
    }

    // Unverpackte Formen: der Inhalt darf keine Syntaxzeichen tragen.
    const shaped = line.match(/^(?:root)?\(\((.*)\)\)$/) ||
      line.match(/^[A-Za-z0-9_-]*\[(.*)\]$/) ||
      line.match(/^\)(.*)\($/) ||
      line.match(/^\{\{(.*)\}\}$/);
    const inner = shaped ? shaped[1] : line;
    if (/[()[\]{}"]/.test(inner)) {
      problems.push(`unmaskiertes Sonderzeichen: ${line}`);
    }
    // Ein NACKTES Label, das mit dem Wort mindmap beginnt, liest der Lexer als
    // Schluesselwort (Regel /^mindmap\b/i im Mermaid-11-Quelltext); eines mit %%
    // am Anfang als Kommentar. Gemeldet 12.10.2026 an einem Ast namens
    // MindMap Studio: Parse error ... got MINDMAP.
    if (!shaped && /^(?:mindmap\b|%%)/i.test(line)) {
      problems.push(`Schluesselwort am Zeilenanfang: ${line}`);
    }
  }
  return problems;
}

/* ================================================================= */
section("1 · Leere Map und Round-Trip");

const doc1 = M.emptyDoc("Album-Konzept");
const root1 = M.rootNode(doc1);
const a = M.addChild(doc1, root1.id, "Klang", 200, -80);
const b = M.addChild(doc1, root1.id, "Struktur", 200, 80);
M.addChild(doc1, a.id, "Reverb & Raum", 420, -120);
M.addChild(doc1, a.id, "Tape-Sättigung", 420, -40);
M.addChild(doc1, b.id, "9 Stücke", 420, 80);
S.assignBranchColors(doc1);

const md1 = render(doc1);
const back1 = S.markdownToDoc(md1, "Album-Konzept");

check("Datenblock wird erkannt", back1.origin === "data", `origin=${back1.origin}`);
check("Knotenzahl bleibt", back1.doc.nodes.length === doc1.nodes.length,
  `${back1.doc.nodes.length} vs ${doc1.nodes.length}`);
check("Baumform bleibt", shape(back1.doc) === shape(doc1));
check("Positionen bleiben", back1.doc.nodes.every((n) => {
  const o = doc1.nodes.find((x) => x.id === n.id);
  return o && Math.round(o.x) === n.x && Math.round(o.y) === n.y;
}));
check("Farben bleiben", back1.doc.nodes.filter((n) => n.color).length ===
  doc1.nodes.filter((n) => n.color).length);
check("Titel bleibt", back1.doc.title === "Album-Konzept", back1.doc.title);

// Zweiter Durchlauf muss byte-gleich sein (sonst schreibt das Plugin endlos).
const md1b = render(back1.doc, back1.frontmatter);
check("Zweiter Durchlauf ist stabil (kein Schreib-Pingpong)", md1 === md1b);

section("2 · Erzeugtes Markdown");

check("Mermaid-Block vorhanden", /```mermaid\r?\nmindmap/.test(md1));
check("root((…)) vorhanden", /root\(\(Album-Konzept\)\)/.test(md1));
// 1.31: new maps — outline in a closed Obsidian fold-out box, heading in the UI language
check("Sprungmarken-Gliederung vorhanden", /\n> \[!abstract\]- 🔖 /.test(md1));
check("Gliederung ist verschachtelt", /\n> \t- Klang\n> \t\t- Reverb/.test(md1),
  "Tab-Einrückung erwartet");
check("Neue Karte: Datenblock in einem HTML-Kommentar (andere Programme blenden ihn aus)",
  /\n<!--\n%%\nmindmap-studio:v1\n[\s\S]*\n%%\n-->\n/.test(md1));
{
  const ohneDaten = md1.replace(/<!--[\s\S]*?-->/, "");
  check("Notfall ohne Datenblock: Karte kommt aus der eingeklappten Gliederung zurück",
    S.markdownToDoc(ohneDaten, "Album-Konzept").doc.nodes.length === doc1.nodes.length);
  const pfeil = M.emptyDoc("Pfeil");
  M.addChild(pfeil, M.rootNode(pfeil).id, "a --> b", 100, 0);
  const mdP = S.docToMarkdown(pfeil, { today: TODAY });
  check("„-->“ im Text beendet den Kommentar nicht und kommt unverändert zurück",
    mdP.slice(mdP.indexOf("-->", mdP.indexOf("<!--")) - 3).startsWith("%%\n-->") &&
      S.markdownToDoc(mdP, "Pfeil").doc.nodes.some((n) => n.text === "a --> b"));
}
check("H1 mit Titel", md1.includes("# 🧠 Album-Konzept"));
// Seit 1.24.0 nur noch das Pflichtfeld (Wunsch 22.10.2026) — keine Tags mehr.
check("Frontmatter erzeugt (nur mindmap-studio)", md1.startsWith("---\nmindmap-studio: true\n---") && !md1.includes("typ: mindmap") && !md1.includes("tags:"));
check("Datenblock am Ende", md1.includes("mindmap-studio:v1"));
check("Datenblock ist ein ECHTER Obsidian-Blockkommentar (%% allein auf der Zeile)",
  /\n%%\r?\nmindmap-studio:v1\r?\n/.test(md1),
  md1.slice(md1.indexOf("mindmap-studio:v1") - 12, md1.indexOf("mindmap-studio:v1") + 20));
check("Datenblock wird mit %% auf eigener Zeile geschlossen",
  /\n%%\r?\n/.test(md1.slice(md1.indexOf("mindmap-studio:v1"))));
check("Verwalteter Bereich ist umschlossen",
  md1.includes(S.REGION_START_EN) && md1.includes(S.REGION_END));
// 1.27: neue Karten — englische Marke, kein Banner; bestehende behalten beides.
check("Neue Karte: englische Marke, kein Banner",
  !md1.includes(S.REGION_START) && !md1.includes("> 🤖 **Mind Map Studio**"));
{
  const alt = md1.replace(S.REGION_START_EN, S.REGION_START + "\n\n> 🤖 **Mind Map Studio** · Banner");
  const altNeu = S.applyToMarkdown(alt, S.markdownToDoc(alt, "Album-Konzept").doc, { today: "2026-08-10" });
  check("Bestehende Karte behält deutsche Marke und Banner",
    altNeu.includes(S.REGION_START) && altNeu.includes("> 🤖 **Mind Map Studio** · Diese Notiz") && !altNeu.includes(S.REGION_START_EN));
  check("Neue Karte bleibt beim zweiten Speichern neu",
    S.applyToMarkdown(md1, S.markdownToDoc(md1, "Album-Konzept").doc, { today: "2026-08-10" }).includes(S.REGION_START_EN));
}
check("Ein Knoten pro Zeile im Datenblock (git-freundlich)",
  (md1.match(/\{"id":/g) || []).length === doc1.nodes.length);

section("3 · Sonderzeichen bleiben heil");

const doc3 = M.emptyDoc("Test (mit Klammern)");
const r3 = M.rootNode(doc3);
const tricky = [
  'Anführungszeichen "hier"',
  "Klammern (rund) [eckig] {geschweift}",
  "Doppelpunkt: und Semikolon; und #Raute",
  "[[Eine Notiz|mit Alias]]",
  "**fett** und *kursiv* und `code`",
  "Emoji 🎵 mit Text",
  "123 startet mit Ziffer",
  "Ein sehr langer Knotentext, der im Editor umbrechen muss und trotzdem heil bleiben soll",
];
for (const t of tricky) M.addChild(doc3, r3.id, t, 200, 0);

const md3 = render(doc3);
const back3 = S.markdownToDoc(md3, "Test");
check("Alle Sondertexte unverändert zurück", tricky.every((t) =>
  back3.doc.nodes.some((n) => n.text === t)),
  back3.doc.nodes.map((n) => n.text).join(" | "));

const mermaidBody = md3.split("```mermaid")[1].split("```")[0];
check("Mermaid-Labels sind sicher verpackt", mermaidProblems(mermaidBody).length === 0,
  mermaidProblems(mermaidBody).join(" / "));
check("Anführungszeichen als #quot; maskiert", mermaidBody.includes("#quot;"));
check("Wikilink im Mermaid-Label aufgelöst",
  mermaidBody.includes("mit Alias") && !mermaidBody.includes("[[Eine Notiz"));

section("4 · Bestehende Mermaid-Mindmap aus dem Vault importieren");

const heilung = path.resolve(
  root, "..", "..", "..",
  "MindMaps", "Example.md"
);
if (fs.existsSync(heilung)) {
  const md = fs.readFileSync(heilung, "utf8");
  const parsed = S.markdownToDoc(md, "Example");
  check("Vault-Notiz ergibt einen Baum", parsed.doc.nodes.length > 5,
    `${parsed.doc.nodes.length} Knoten, origin=${parsed.origin}`);
  const texts = parsed.doc.nodes.map((n) => n.text);
  check("Hauptäste erkannt", texts.length > 1, texts.slice(0, 6).join(" | "));
  check("Verschachtelung erkannt (nicht alles flach)",
    parsed.doc.nodes.some((n) => M.depthOf(parsed.doc, n.id) >= 2));
} else {
  console.log("  (übersprungen — Example.md nicht gefunden)");
}

section("5 · Handgeschriebene Mermaid-Mindmap (Formen-Vielfalt)");

const handwritten = `# Meine Karte

\`\`\`mermaid
mindmap
  root((Zentrum))
    A[Eckig]
      A1(Rund)
    B{{Sechseck}}
      B1["Mit #quot;Zitat#quot;"]
    C
\`\`\`
`;
const hw = S.markdownToDoc(handwritten, "Meine Karte");
check("Mermaid-Import erkannt", hw.origin === "mermaid" || hw.origin === "outline",
  hw.origin);
const hwTexts = hw.doc.nodes.map((n) => n.text);
check("Formen abgestreift", ["Zentrum", "Eckig", "Rund", "Sechseck", "C"].every((t) =>
  hwTexts.includes(t)), hwTexts.join(" | "));
check("#quot; zurückübersetzt", hwTexts.some((t) => t === 'Mit "Zitat"'), hwTexts.join(" | "));
check("Hierarchie stimmt", (() => {
  const a1 = hw.doc.nodes.find((n) => n.text === "Rund");
  return a1 && M.depthOf(hw.doc, a1.id) === 2;
})());

section("6 · Gliederungsliste ohne Datenblock");

const outlineOnly = `---
tags: [idee]
---

# Wochenplan

- **Wochenplan**
	- Montag
		- Studio
	- Dienstag
`;
const oo = S.markdownToDoc(outlineOnly, "Wochenplan");
// Seit 1.15: Eine Notiz ohne Datenblock wird aus ihrem TEXT gebaut und bleibt
// mit ihm abgeglichen. Jede Zeile ist dann eine Blase — auch der fette oberste
// Punkt, den der alte Import stillschweigend zur Wurzel gemacht hat.
check("Notiz ohne Datenblock: aus dem Text gebaut", oo.origin === "text", oo.origin);
check("Struktur korrekt",
  shape(oo.doc) === "Wochenplan\n  **Wochenplan**\n    Montag\n      Studio\n    Dienstag",
  JSON.stringify(shape(oo.doc)));
check("Frontmatter gelesen", (oo.frontmatter || "").includes("tags: [idee]"));

const reRendered = render(oo.doc, oo.frontmatter);
check("Bestehendes Frontmatter bleibt erhalten", reRendered.includes("tags: [idee]"));
check("Frontmatter wird nicht doppelt geschrieben",
  (reRendered.match(/^---$/gm) || []).length === 2);

section("7 · Layouts");

const doc7 = M.emptyDoc("Layout-Test");
const r7 = M.rootNode(doc7);
for (let i = 0; i < 6; i++) {
  const branch = M.addChild(doc7, r7.id, `Ast ${i + 1}`, 0, 0);
  for (let j = 0; j < 3; j++) {
    const kid = M.addChild(doc7, branch.id, `Blatt ${i + 1}.${j + 1}`, 0, 0);
    if (j === 0) M.addChild(doc7, kid.id, `Tief ${i + 1}`, 0, 0);
  }
}
const measure = (n) => ({ w: 40 + n.text.length * 8, h: 34 });

function overlaps(doc) {
  const boxes = doc.nodes.map((n) => {
    const s = measure(n);
    return { x: n.x, y: n.y, w: s.w, h: s.h, t: n.text };
  });
  const hits = [];
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const A = boxes[i];
      const B = boxes[j];
      if (
        Math.abs(A.x - B.x) < (A.w + B.w) / 2 - 2 &&
        Math.abs(A.y - B.y) < (A.h + B.h) / 2 - 2
      ) hits.push(`${A.t} ⨯ ${B.t}`);
    }
  }
  return hits;
}

for (const mode of ["map", "right", "down", "radial"]) {
  L.applyLayout(doc7, mode, measure);
  const hits = overlaps(doc7);
  const finite = doc7.nodes.every((n) => isFinite(n.x) && isFinite(n.y));
  check(`Layout „${mode}“ liefert endliche Koordinaten`, finite);
  check(`Layout „${mode}“ ohne Überlappung`, hits.length === 0,
    hits.slice(0, 3).join(" / "));
}

L.applyLayout(doc7, "map", measure);
const rightCount = M.childrenOf(doc7, r7.id).filter((n) => n.x > 0).length;
const leftCount = M.childrenOf(doc7, r7.id).filter((n) => n.x < 0).length;
check("Klassisches Layout verteilt beidseitig", rightCount === 3 && leftCount === 3,
  `rechts=${rightCount} links=${leftCount}`);

section("8 · Mutationen & Selbstheilung");

const doc8 = M.emptyDoc("Mutationen");
const r8 = M.rootNode(doc8);
const p = M.addChild(doc8, r8.id, "Eltern", 100, 0);
const c = M.addChild(doc8, p.id, "Kind", 200, 0);
const g = M.addChild(doc8, c.id, "Enkel", 300, 0);

check("Zyklus wird verhindert", M.reparent(doc8, p.id, g.id) === false);
check("Umhängen funktioniert", M.reparent(doc8, g.id, r8.id) === true);
check("Enkel hängt jetzt an der Wurzel", M.findNode(doc8, g.id).parent === r8.id);

M.moveSubtree(doc8, p.id, 50, 25);
check("Teilbaum bewegt sich mit", M.findNode(doc8, c.id).x === 250 &&
  M.findNode(doc8, c.id).y === 25);

M.removeNode(doc8, p.id);
check("Löschen entfernt den Teilbaum", !M.findNode(doc8, c.id) && !M.findNode(doc8, p.id));
M.removeNode(doc8, r8.id);
check("Wurzel lässt sich nicht löschen", !!M.findNode(doc8, r8.id));

// Kaputtes Dokument reparieren
const broken = {
  version: 1, title: "Kaputt", layout: "map",
  nodes: [
    { id: "x", text: "Wurzel", parent: null, x: 0, y: 0, order: 0 },
    { id: "y", text: "Waise", parent: "gibt-es-nicht", x: 0, y: 0, order: 0 },
    { id: "z", text: "Zyklus A", parent: "w", x: 0, y: 0, order: 0 },
    { id: "w", text: "Zyklus B", parent: "z", x: 0, y: 0, order: 0 },
  ],
  links: [{ from: "x", to: "weg" }],
};
M.sanitize(broken);
check("Waise wird an die Wurzel gehängt", broken.nodes.find((n) => n.id === "y").parent === "x");
check("Zyklus wird aufgebrochen", (() => {
  try { M.walkDepthFirst(broken, () => {}); return true; } catch { return false; }
})());
check("Toter Querlink wird entfernt", broken.links.length === 0);

section("9 · Wikilinks und Knoten-Notizen");

const doc9 = M.emptyDoc("Verknüpft");
const r9 = M.rootNode(doc9);
const n9 = M.addChild(doc9, r9.id, "Teneriffa", 200, 0);
n9.link = "TENERIFFA FILM";
n9.note = "Zwei Drehtage, Kamera von Ana geliehen.";
const md9 = render(doc9);
check("Wikilink landet in der Gliederung", md9.includes("[[TENERIFFA FILM|Teneriffa]]"));
check("Knoten-Notiz bekommt einen Abschnitt", /## 📝 (Knoten-Notizen|Node notes)/.test(md9) &&
  md9.includes("Zwei Drehtage"));
const back9 = S.markdownToDoc(md9, "Verknüpft");
const n9b = back9.doc.nodes.find((n) => n.text === "Teneriffa");
check("Wikilink überlebt den Round-Trip", n9b?.link === "TENERIFFA FILM");
check("Notiz überlebt den Round-Trip", n9b?.note?.startsWith("Zwei Drehtage"));

section("10 · Querverbindungen");

const doc10 = M.emptyDoc("Netz");
const r10 = M.rootNode(doc10);
const x1 = M.addChild(doc10, r10.id, "Angst", 200, -50);
const x2 = M.addChild(doc10, r10.id, "Schlaf", 200, 50);
doc10.links.push({ from: x1.id, to: x2.id, label: "verstärkt" });
const md10 = render(doc10);
check("Querverbindung wird dokumentiert", /## 🔗 (Querverbindungen|Cross-connections)/.test(md10) &&
  md10.includes("Angst ↔ Schlaf"));
const back10 = S.markdownToDoc(md10, "Netz");
check("Querverbindung überlebt", back10.doc.links.length === 1 &&
  back10.doc.links[0].label === "verstärkt");

section("11 · Grosse Map (Leistung)");

const doc11 = M.emptyDoc("Gross");
const r11 = M.rootNode(doc11);
let level = [r11];
for (let d = 0; d < 3; d++) {
  const next = [];
  for (const parent of level) {
    for (let i = 0; i < 7; i++) next.push(M.addChild(doc11, parent.id, `K${d}-${i}`, 0, 0));
  }
  level = next;
}
const t0 = Date.now();
const md11 = render(doc11);
const parsed11 = S.markdownToDoc(md11, "Gross");
const t1 = Date.now();
check(`Round-Trip mit ${doc11.nodes.length} Knoten`, parsed11.doc.nodes.length === doc11.nodes.length,
  `${parsed11.doc.nodes.length}`);
check(`Dauer unter 400 ms (gemessen ${t1 - t0} ms)`, t1 - t0 < 400);

section("12 · Der echte Fehlerfall vom 31.07.2026 (Klammern im Titel)");

// Sein Titel enthält Klammern — der erste Bau schrieb daraus
// `root((Arbeiten im Ausland (nach einem Vortrag über Daten)))`
// und Obsidian meldete „Error parsing Mermaid diagram".
const REAL_TITLE = "Arbeiten im Ausland (nach einem Vortrag über Daten)";
const doc12 = M.emptyDoc(REAL_TITLE);
const r12 = M.rootNode(doc12);
const s12 = M.addChild(doc12, r12.id, "Selbstständigkeit", 0, 0);
const t12 = M.addChild(doc12, s12.id, "Tschechien", 0, 0);
const p12 = M.addChild(doc12, t12.id, "400€ Pauschal Steuer für alles", 0, 0);
M.addChild(doc12, p12.id, "(s. Aufnahme Kurs 30.07.26)", 0, 0);
const h12 = M.addChild(doc12, s12.id, "Hauptberuflich", 0, 0);
M.addChild(doc12, h12.id, "In Deutschland fast 65% Abgaben", 0, 0);
const j12 = M.addChild(doc12, r12.id, "JOB", 0, 0);
M.addChild(doc12, j12.id, "Ai Automation", 0, 0);
const d12 = M.addChild(doc12, j12.id, "Data Analysis", 0, 0);
M.addChild(doc12, d12.id, "informieren (RAG, etc.)", 0, 0);

const md12 = render(doc12);
const body12 = md12.split("```mermaid")[1].split("```")[0];
const probs12 = mermaidProblems(body12);
check("Seine echte Karte erzeugt gültiges Mermaid", probs12.length === 0, probs12.join(" / "));
check("Wurzel mit Klammern wird verpackt",
  body12.includes(`root(("${REAL_TITLE}"))`),
  body12.split("\n").find((l) => l.includes("root")) ?? "");
// Verpackt ja — aber RUND. Bis 1.6.1 stand hier `["…"]`; seit die Form waehlbar
// ist, waere das ein eckiger Kasten, den der Nutzer nie gewaehlt hat.
check("Klammern in Kind-Labels bleiben erhalten",
  body12.includes('("(s. Aufnahme Kurs 30.07.26)")'),
  body12.split("\n").find((l) => l.includes("Aufnahme")) ?? "");
check("… und zwar rund verpackt, nicht eckig",
  !body12.includes('["(s. Aufnahme Kurs 30.07.26)"]'));

const back12 = S.markdownToDoc(md12, "x");
check("Round-Trip mit seinem Titel", back12.doc.title === REAL_TITLE, back12.doc.title);
check("Alle 11 Knoten kommen zurück", back12.doc.nodes.length === 11,
  String(back12.doc.nodes.length));

// Kein Titel-Zeichen darf die Karte sprengen — Breitentest.
const NASTY = [
  'Titel mit "Zitat"', "Klammern (rund) [eckig] {geschweift}", "Pipe | und \\ Backslash",
  "Raute #Tag", "Prozent 100% & Kaufmanns-Und", "Doppelpunkt: Semikolon;", "<html> & Co",
  "'einfache' Anführung", "Backtick `code`", "Titel mit — Gedankenstrich",
];
let nastyBad = [];
for (const t of NASTY) {
  const d = M.emptyDoc(t);
  M.addChild(d, M.rootNode(d).id, t, 0, 0);
  const b = render(d).split("```mermaid")[1].split("```")[0];
  const p = mermaidProblems(b);
  if (p.length) nastyBad.push(`${t} → ${p[0]}`);
  const rt = S.markdownToDoc(render(d), "x");
  if (rt.doc.title !== t) nastyBad.push(`Round-Trip verliert: ${t} → ${rt.doc.title}`);
}
check(`${NASTY.length} fiese Titel: Mermaid gültig + Round-Trip heil`, nastyBad.length === 0,
  nastyBad.slice(0, 3).join(" | "));

section("14 · Nur Hauptzweige zeigen (Einklapp-Knopf)");

{
  const doc = M.emptyDoc("Überblick");
  const r = M.rootNode(doc);
  const haupt = ["A", "B", "C"].map((t) => M.addChild(doc, r.id, t, 0, 0));
  for (const h of haupt) {
    const kind = M.addChild(doc, h.id, h.text + "1", 0, 0);
    M.addChild(doc, kind.id, h.text + "1a", 0, 0);
  }
  const leer = M.addChild(doc, r.id, "D ohne Kinder", 0, 0);

  // 1 Wurzel + 3 Hauptäste + 3 Kinder + 3 Enkel + 1 kinderloser Ast = 11
  check("Vorher sind alle 11 Knoten sichtbar", M.visibleNodes(doc).length === 11,
    String(M.visibleNodes(doc).length));
  check("Vorher gilt „nicht eingeklappt“", M.isCollapsedToMain(doc) === false);

  const geaendert = M.collapseToMainBranches(doc);
  check("Drei Hauptäste wurden eingeklappt", geaendert === 3, String(geaendert));

  const sichtbar = M.visibleNodes(doc);
  check("Sichtbar bleiben Wurzel + 4 Hauptzweige", sichtbar.length === 5,
    sichtbar.map((n) => n.text).join(", "));
  check("Alle Sichtbaren sind höchstens Tiefe 1",
    sichtbar.every((n) => M.depthOf(doc, n.id) <= 1));
  check("Ast ohne Kinder bleibt unangetastet", !M.findNode(doc, leer.id).collapsed);
  check("Der Knopf zeigt jetzt „eingeklappt“", M.isCollapsedToMain(doc) === true);
  check("Kein Knoten wurde gelöscht", doc.nodes.length === 11, String(doc.nodes.length));

  const auf = M.expandAll(doc);
  check("Ausklappen stellt alles wieder her", auf === 3 && M.visibleNodes(doc).length === 11,
    `${auf} aufgeklappt, ${M.visibleNodes(doc).length} sichtbar`);
  check("Danach gilt wieder „nicht eingeklappt“", M.isCollapsedToMain(doc) === false);

  // Round-Trip: der eingeklappte Zustand überlebt das Speichern.
  M.collapseToMainBranches(doc);
  const wieder = S.markdownToDoc(render(doc), "Überblick");
  check("Eingeklappter Zustand überlebt Speichern und Laden",
    M.visibleNodes(wieder.doc).length === 5, String(M.visibleNodes(wieder.doc).length));
  check("Die Gliederung in der Notiz zeigt trotzdem ALLE Zweige",
    render(doc).includes("A1a") && render(doc).includes("C1a"));
}

section("15 · Ast nach links oder rechts ausrichten");

{
  const doc = M.emptyDoc("Seiten");
  const r = M.rootNode(doc);
  const a = M.addChild(doc, r.id, "A", 0, 0);
  const b = M.addChild(doc, r.id, "B", 0, 0);
  const c = M.addChild(doc, r.id, "C", 0, 0);
  const d = M.addChild(doc, r.id, "D", 0, 0);
  const kind = M.addChild(doc, a.id, "A-Kind", 0, 0);
  const enkel = M.addChild(doc, kind.id, "A-Enkel", 0, 0);
  const measure = (n) => ({ w: 40 + n.text.length * 8, h: 34 });

  // Ohne Festlegung: abwechselnd verteilt
  L.applyLayout(doc, "map", measure);
  check("Ohne Festlegung wird abwechselnd verteilt",
    a.x > 0 && b.x < 0 && c.x > 0 && d.x < 0,
    [a.x, b.x, c.x, d.x].join(" | "));

  // Alle vier nach links zwingen
  for (const n of [a, b, c, d]) n.side = "left";
  L.applyLayout(doc, "map", measure);
  check("Alle vier Äste liegen links", [a, b, c, d].every((n) => n.x < 0),
    [a.x, b.x, c.x, d.x].join(" | "));
  check("Kinder folgen ihrem Ast nach links", kind.x < a.x && enkel.x < kind.x,
    `${a.x} > ${kind.x} > ${enkel.x}`);
  check("Sie überlappen sich trotzdem nicht", (() => {
    const boxes = doc.nodes.map((n) => ({ ...measure(n), x: n.x, y: n.y }));
    for (let i = 0; i < boxes.length; i++)
      for (let j = i + 1; j < boxes.length; j++) {
        const A = boxes[i], B = boxes[j];
        if (Math.abs(A.x - B.x) < (A.w + B.w) / 2 - 2 && Math.abs(A.y - B.y) < (A.h + B.h) / 2 - 2)
          return false;
      }
    return true;
  })());

  // Gemischt: zwei fest rechts, der Rest automatisch
  a.side = "right"; b.side = "right"; c.side = undefined; d.side = undefined;
  L.applyLayout(doc, "map", measure);
  check("Festgelegte Äste landen auf ihrer Seite", a.x > 0 && b.x > 0, `${a.x} ${b.x}`);
  check("Die übrigen werden weiterhin abwechselnd verteilt", c.x > 0 && d.x < 0,
    `${c.x} ${d.x}`);

  // Vererbung: ein Kind ohne eigene Festlegung folgt dem Hauptast
  check("Kind erbt die Seite des Astes", M.sideOf(doc, kind) === "right");
  kind.side = "left";
  check("Eigene Festlegung schlägt die Vererbung", M.sideOf(doc, kind) === "left");
  check("Der Enkel erbt vom umgestellten Kind", M.sideOf(doc, enkel) === "left");
  kind.side = undefined;

  // Wurzel hat keine Seite und lässt sich nicht ausrichten
  check("Die Wurzel liegt per Vereinbarung rechts", M.sideOf(doc, r) === "right");
}

{
  // Spiegeln im freien Layout: der Teilbaum wechselt geschlossen die Seite.
  const doc = M.emptyDoc("Spiegel");
  const r = M.rootNode(doc);
  const ast = M.addChild(doc, r.id, "Ast", 200, 0);
  const kind = M.addChild(doc, ast.id, "Kind", 400, 40);
  const enkel = M.addChild(doc, kind.id, "Enkel", 600, 80);

  M.mirrorSubtree(doc, ast.id, r.x);
  check("Der ganze Teilbaum wechselt die Seite",
    ast.x === -200 && kind.x === -400 && enkel.x === -600,
    [ast.x, kind.x, enkel.x].join(" | "));
  check("Die Höhen bleiben unverändert", kind.y === 40 && enkel.y === 80);
  check("Die Wurzel bewegt sich nicht", r.x === 0);

  M.mirrorSubtree(doc, ast.id, r.x);
  check("Zweimal spiegeln stellt das Original her",
    ast.x === 200 && kind.x === 400 && enkel.x === 600);
}

{
  // Die Einstellung muss das Speichern überleben.
  const doc = M.emptyDoc("Seiten-Speicher");
  const r = M.rootNode(doc);
  const links = M.addChild(doc, r.id, "Fest links", -200, 0);
  links.side = "left";
  const rechts = M.addChild(doc, r.id, "Fest rechts", 200, 0);
  rechts.side = "right";
  M.addChild(doc, r.id, "Automatisch", 0, 100);

  const md = render(doc);
  const zurueck = S.markdownToDoc(md, "Seiten-Speicher");
  const l = zurueck.doc.nodes.find((n) => n.text === "Fest links");
  const re = zurueck.doc.nodes.find((n) => n.text === "Fest rechts");
  const au = zurueck.doc.nodes.find((n) => n.text === "Automatisch");
  check("„links“ überlebt den Round-Trip", l?.side === "left", String(l?.side));
  check("„rechts“ überlebt den Round-Trip", re?.side === "right", String(re?.side));
  check("„automatisch“ bleibt ohne Eintrag", au?.side === undefined, String(au?.side));
  check("Der Datenblock bleibt kompakt (kein Feld für „automatisch“)",
    (md.match(/"d":/g) || []).length === 2, String((md.match(/"d":/g) || []).length));
  check("Zweiter Durchlauf ist weiterhin stabil", render(zurueck.doc, zurueck.frontmatter) === md);
}

section("16 · Astansatz an der Blase (keine Lücke)");

{
  // `edgePoint` steckt in render.ts und braucht kein DOM — die Geometrie
  // lässt sich also hier nachrechnen. Nachgebildet wird die exakte Formel;
  // geprüft wird, dass der Ansatzpunkt INNERHALB der abgerundeten Form liegt.
  const punktAufRundrechteck = (w, h, r, dx, dy, inset) => {
    const hw = w / 2, hh = h / 2;
    const rr = Math.max(0, Math.min(r, hw, hh));
    const sx = dx === 0 ? Infinity : hw / Math.abs(dx);
    const sy = dy === 0 ? Infinity : hh / Math.abs(dy);
    let s = Math.min(sx, sy);
    if (rr > 0.5) {
      const px = dx * s, py = dy * s;
      const fx = hw - rr, fy = hh - rr;
      if (Math.abs(px) > fx && Math.abs(py) > fy) {
        const mx = Math.sign(px) * fx, my = Math.sign(py) * fy;
        const a = dx * dx + dy * dy;
        const b = -2 * (dx * mx + dy * my);
        const c = mx * mx + my * my - rr * rr;
        const disk = b * b - 4 * a * c;
        if (disk >= 0) {
          const t = (-b + Math.sqrt(disk)) / (2 * a);
          if (t > 0) s = t;
        }
      }
    }
    const len = Math.hypot(dx * s, dy * s);
    if (inset > 0 && len > inset) s *= (len - inset) / len;
    return { x: dx * s, y: dy * s };
  };

  /** Abstand eines Punktes zum Rand des Rundrechtecks: <0 = innen. */
  const abstandZumRand = (x, y, w, h, r) => {
    const rr = Math.max(0, Math.min(r, w / 2, h / 2));
    const qx = Math.abs(x) - (w / 2 - rr);
    const qy = Math.abs(y) - (h / 2 - rr);
    return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - rr;
  };

  // Wurzelpille wie im Bild: breit, flach, stark gerundet
  const W = 270, H = 56, R = Math.min(H / 2, 26), INSET = 3;
  const richtungen = [];
  for (let grad = 0; grad < 360; grad += 5) {
    const rad = (grad * Math.PI) / 180;
    richtungen.push([Math.cos(rad), Math.sin(rad)]);
  }

  const draussen = [];
  const zuTief = [];
  for (const [dx, dy] of richtungen) {
    const p = punktAufRundrechteck(W, H, R, dx * 500, dy * 500, INSET);
    const d = abstandZumRand(p.x, p.y, W, H, R);
    if (d > 0.01) draussen.push(`${Math.round(Math.atan2(dy, dx) * 57)}° → ${d.toFixed(2)}`);
    if (d < -(INSET + 1.5)) zuTief.push(`${Math.round(Math.atan2(dy, dx) * 57)}° → ${d.toFixed(2)}`);
  }
  check("Kein Ansatzpunkt liegt außerhalb der Blase (72 Richtungen)",
    draussen.length === 0, draussen.slice(0, 4).join(" | "));
  check("Kein Ansatzpunkt sitzt unnötig tief drin",
    zuTief.length === 0, zuTief.slice(0, 4).join(" | "));

  // Genau die Stelle aus dem Screenshot: flach nach rechts oben, also in die
  // abgerundete Ecke (bei h=56, r=26 ist die gerade Flanke nur 2 px hoch —
  // fast jeder schräge Ast trifft dort die Rundung).
  const eckRichtungen = [[300, -60], [300, -40], [300, 60], [-300, -50], [-300, 45]];
  const eckFehler = [];
  const ohneKorrektur = [];
  for (const [dx, dy] of eckRichtungen) {
    const mit = punktAufRundrechteck(W, H, R, dx, dy, INSET);
    if (abstandZumRand(mit.x, mit.y, W, H, R) > 0.01) {
      eckFehler.push(`${dx},${dy} → ${abstandZumRand(mit.x, mit.y, W, H, R).toFixed(2)}`);
    }
    // Zum Vergleich: nur mit dem Rechteck gerechnet (die alte Fassung)
    const alt = punktAufRundrechteck(W, H, 0, dx, dy, 0);
    const luecke = abstandZumRand(alt.x, alt.y, W, H, R);
    if (luecke > 0.5) ohneKorrektur.push(`${dx},${dy} → ${luecke.toFixed(1)} px daneben`);
  }
  check("Ansatz in der Eckzone schließt bündig an", eckFehler.length === 0, eckFehler.join(" | "));
  check("Die alte Rechteck-Rechnung ließ dort Lücken (das war der Fehler)",
    ohneKorrektur.length === eckRichtungen.length, ohneKorrektur.join(" | "));

  // Kleine, runde Blätter (r = h/2, also Kapselform)
  const w2 = 90, h2 = 34, r2 = Math.min(h2 / 2, 15);
  const kapselDraussen = richtungen.filter(([dx, dy]) => {
    const p = punktAufRundrechteck(w2, h2, r2, dx * 500, dy * 500, INSET);
    return abstandZumRand(p.x, p.y, w2, h2, r2) > 0.01;
  });
  check("Auch bei kleinen Kapseln sitzt jeder Ansatz innen",
    kapselDraussen.length === 0, String(kapselDraussen.length));
}

section("17 · Eigener Text des Nutzers bleibt erhalten");

{
  // Genau der gemeldete Fall (10.08.2026): ein Traumprotokoll steht zwischen
  // Überschrift und Mermaid-Block. Vor dem Fix baute das Plugin die Datei neu
  // und der Text war weg.
  const doc = M.emptyDoc("Art-Exam-Job Interview");
  const r = M.rootNode(doc);
  const a = M.addChild(doc, r.id, "Building", 200, -100);
  M.addChild(doc, a.id, "70s", 380, -150);
  M.addChild(doc, r.id, "Mentors", 200, 100);

  const TRAUM = "Traum in der Nacht vom 9./10. August. Die Eignungsprüfung, ähnlich wie für das Art & Science Lab.";
  const NACHWORT = "## 💭 Eigene Gedanken\n\nDas Gefühl von Zeitdruck kenne ich aus der Medien-Prüfung.";

  // Erste Fassung, dann Nutzer-Text an zwei Stellen einfügen
  const ersteFassung = render(doc);
  const mitText = ersteFassung
    .replace(/^(# 🧠 .+)$/m, `$1\n\n${TRAUM}`)
    .replace(/\s*$/, `\n\n${NACHWORT}\n`);
  check("Vorbereitung: Text steht in der Datei", mitText.includes(TRAUM) && mitText.includes(NACHWORT));

  // Jetzt zeichnet der Nutzer weiter → das Plugin speichert erneut
  M.addChild(doc, r.id, "Neue Blase", -200, 60);
  const zweiteFassung = S.applyToMarkdown(mitText, doc, { existingFrontmatter: S.extractFrontmatter(mitText), today: TODAY });

  check("Der Traumtext überlebt das Speichern", zweiteFassung.includes(TRAUM),
    zweiteFassung.slice(0, 200));
  check("Auch Text UNTER der Karte überlebt", zweiteFassung.includes(NACHWORT));
  check("Die neue Blase ist trotzdem drin", zweiteFassung.includes("Neue Blase"));
  check("Nur EIN verwalteter Bereich", (zweiteFassung.match(/mindmap-studio ⬇/g) || []).length === 1,
    String((zweiteFassung.match(/mindmap-studio ⬇/g) || []).length));
  check("Datenblock weiterhin vorhanden", /\n%%\r?\nmindmap-studio:v1/.test(zweiteFassung));
  check("Der Text steht weiterhin VOR der Karte",
    zweiteFassung.indexOf(TRAUM) < zweiteFassung.indexOf("```mermaid"));
  check("Das Nachwort steht weiterhin HINTER der Karte",
    zweiteFassung.indexOf(NACHWORT) > zweiteFassung.lastIndexOf("mindmap-studio:v1"));

  // Round-Trip: Karte muss weiterhin korrekt gelesen werden
  const zurueck = S.markdownToDoc(zweiteFassung, "Art-Exam-Job Interview");
  check("Karte wird aus der ergänzten Datei korrekt gelesen",
    zurueck.origin === "data" && zurueck.doc.nodes.length === 5,
    `${zurueck.origin}, ${zurueck.doc.nodes.length} Knoten`);
  check("Der Traumtext wird NICHT als Mind-Map-Inhalt missverstanden",
    !zurueck.doc.nodes.some((n) => n.text.includes("Eignungsprüfung")));

  // Mehrfaches Speichern darf den Text nicht abnutzen
  let mehrfach = zweiteFassung;
  for (let i = 0; i < 5; i++) {
    mehrfach = S.applyToMarkdown(mehrfach, doc, { existingFrontmatter: S.extractFrontmatter(mehrfach), today: TODAY });
  }
  check("Auch nach 5 weiteren Speichervorgängen ist der Text da",
    mehrfach.includes(TRAUM) && mehrfach.includes(NACHWORT));
  check("Und die Datei wächst nicht an (stabil)",
    mehrfach.length === zweiteFassung.length,
    `${zweiteFassung.length} → ${mehrfach.length}`);
}

{
  // Frontmatter-Felder des Nutzers bleiben erhalten
  const doc = M.emptyDoc("Mit Frontmatter");
  M.addChild(doc, M.rootNode(doc).id, "Ast", 200, 0);
  const datei = `---
typ: mindmap
tags:
  - mindmap
  - traum
stimmung: unruhig
mindmap-studio: true
---

# 🧠 Mit Frontmatter

Mein Text.

${S.REGION_START}
%%
mindmap-studio:v1
{"v":1,"title":"Mit Frontmatter","layout":"free",
"nodes":[
{"id":"a","t":"Mit Frontmatter","p":null,"x":0,"y":0,"o":0}
],
"links":[]}
%%
${S.REGION_END}
`;
  const neu = S.applyToMarkdown(datei, doc, { existingFrontmatter: S.extractFrontmatter(datei), today: TODAY });
  check("Eigenes Frontmatter-Feld bleibt", neu.includes("stimmung: unruhig"));
  check("Eigener Tag bleibt", neu.includes("- traum"));
  check("Text im Körper bleibt", neu.includes("Mein Text."));
  check("Karte wurde ersetzt (neuer Ast drin)", neu.includes("Ast"));
}

{
  // Titeländerung zieht die Überschrift nach, ohne den Rest anzufassen
  const doc = M.emptyDoc("Neuer Titel");
  const datei = `---
typ: mindmap
---

# 🧠 Alter Titel

Behalte mich.

${S.REGION_START}
%%
mindmap-studio:v1
{"v":1,"title":"Alter Titel","layout":"free",
"nodes":[{"id":"a","t":"Alter Titel","p":null,"x":0,"y":0,"o":0}],
"links":[]}
%%
${S.REGION_END}
`;
  const neu = S.applyToMarkdown(datei, doc, { existingFrontmatter: S.extractFrontmatter(datei), today: TODAY });
  check("Überschrift wird nachgezogen", neu.includes("# 🧠 Neuer Titel") && !neu.includes("Alter Titel\n"));
  check("Der übrige Text bleibt", neu.includes("Behalte mich."));
}

section("13 · Alte Notizen bleiben lesbar");

// Bis 31.07. stand die Kennzeile HINTER dem %% — solche Dateien liegen im Vault.
const oldStyle = `# 🧠 Alt

%% mindmap-studio:v1
{"v":1,"title":"Alt","layout":"free",
"nodes":[
{"id":"a","t":"Alt","p":null,"x":0,"y":0,"o":0},
{"id":"b","t":"Zweig","p":"a","x":200,"y":0,"o":0}
],
"links":[]}
%%
`;
const oldParsed = S.markdownToDoc(oldStyle, "Alt");
check("Alte Blockform wird noch gelesen", oldParsed.origin === "data", oldParsed.origin);
check("Alte Positionen bleiben erhalten",
  oldParsed.doc.nodes.find((n) => n.id === "b")?.x === 200);
check("Beim Neuschreiben wird die neue Blockform verwendet",
  /\n%%\r?\nmindmap-studio:v1/.test(render(oldParsed.doc, oldParsed.frontmatter)));

/* ================================================================= */
section("Farbe vererbt sich nach UNTEN, nie nach oben");
/*
 * Wunsch vom 29.08.2026: Färbt man einen Ast, sollen seine Unteräste folgen.
 * Färbt man einen Unterast, darf sich am Hauptast nichts ändern. Vorher sprang
 * `colorOf` immer zum HAUPTAST — eine Farbe mitten im Baum wirkte deshalb nur
 * auf diese eine Blase.
 */
{
  const doc = M.emptyDoc("Farben");
  const wurzel = M.rootNode(doc);
  const ast = M.addChild(doc, wurzel.id, "Hauptast", 200, 0);
  const kind = M.addChild(doc, ast.id, "Kind", 400, 0);
  const enkel = M.addChild(doc, kind.id, "Enkel", 600, 0);
  const zweiterAst = M.addChild(doc, wurzel.id, "Anderer Hauptast", -200, 0);

  const grundfarbe = M.colorOf(doc, enkel);
  check("Ohne eigene Farbe zählt die Farbe des Hauptastes",
    grundfarbe === M.colorOf(doc, ast), `${grundfarbe} / ${M.colorOf(doc, ast)}`);

  // Mitten im Baum färben -> nach unten vererben
  kind.color = "#ff0000";
  check("Ein gefärbter Ast färbt seine Unteräste mit",
    M.colorOf(doc, enkel) === "#ff0000", M.colorOf(doc, enkel));
  check("... aber NICHT den Hauptast darüber",
    M.colorOf(doc, ast) === grundfarbe, M.colorOf(doc, ast));
  check("... und auch nicht den Nachbar-Hauptast",
    M.colorOf(doc, zweiterAst) !== "#ff0000");

  // Eigene Farbe schlägt die geerbte
  enkel.color = "#00ff00";
  check("Eine eigene Farbe schlägt die geerbte", M.colorOf(doc, enkel) === "#00ff00");
  delete enkel.color;

  // Die Wurzel färbt NICHT den ganzen Baum ein — sonst wäre der Regenbogen hin
  wurzel.color = "#0000ff";
  check("Die Wurzelfarbe färbt nicht den ganzen Baum",
    M.colorOf(doc, zweiterAst) !== "#0000ff", M.colorOf(doc, zweiterAst));
}

/* ================================================================= */
section("Blasengröße — vier feste Stufen");
/*
 * `normal` und `gross` sind absichtlich exakt die Werte, die bisher für
 * Tiefe 2+ und Tiefe 1 galten ("die beiden aktuellen inklusive").
 */
check("Ohne Angabe entscheidet weiterhin die Tiefe",
  R.styleForDepth(0).fontSize > R.styleForDepth(1).fontSize &&
    R.styleForDepth(1).fontSize > R.styleForDepth(2).fontSize);
check("„normal“ ist genau die bisherige Größe für Tiefe 2+",
  R.styleForDepth(2, "normal").fontSize === R.styleForDepth(2).fontSize);
check("„gross“ ist genau die bisherige Größe für Tiefe 1",
  R.styleForDepth(2, "gross").fontSize === R.styleForDepth(1).fontSize);
check("Es sind vier verschiedene Stufen",
  new Set(M.NODE_SIZES.map((z) => R.styleForDepth(2, z).fontSize)).size === 4);
check("Die Stufe schlägt die Tiefe",
  R.styleForDepth(3, "sehr-gross").fontSize === R.styleForDepth(0).fontSize);
check("Größer heisst auch mehr Platz drumherum",
  R.styleForDepth(2, "sehr-gross").padY > R.styleForDepth(2, "klein").padY);

{
  const doc = M.emptyDoc("Größen");
  const wurzel = M.rootNode(doc);
  const a = M.addChild(doc, wurzel.id, "Klein", 200, 0);
  a.size = "klein";
  const b = M.addChild(doc, wurzel.id, "Sehr groß", 200, 90);
  b.size = "sehr-gross";
  const md = render(doc);
  check("Die Größe steht im Datenblock", /"z":"klein"/.test(md) && /"z":"sehr-gross"/.test(md));
  const zurueck = S.markdownToDoc(md, "Größen");
  check("Die Größe kommt zurück",
    zurueck.doc.nodes.find((n) => n.text === "Klein")?.size === "klein" &&
      zurueck.doc.nodes.find((n) => n.text === "Sehr groß")?.size === "sehr-gross");
  const ohne = M.addChild(doc, wurzel.id, "Ohne Stufe", 200, 180);
  check("Eine Blase ohne Stufe schreibt kein Feld mit",
    !/"t":"Ohne Stufe"[^}]*"z":/.test(render(doc)));
  check("Größe wird NICHT an neue Kinder vererbt",
    M.addChild(doc, b.id, "Kind von Sehr groß", 0, 0).size === undefined);
  void ohne;
}

/* ================================================================= */
section("⇢-Griff für Querverbindungen — Abstände");
/*
 * Der neue Griff sitzt auf derselben Achse wie ＋ und der Einklapp-Knopf.
 * Ueberlappen sich die Trefferflaechen, verschluckt einer den anderen — genau
 * der Fehler aus 1.9.1 (Marker 🔗/📝). Deshalb hier nachgerechnet.
 */
{
  const quelle = fs.readFileSync(path.join(root, "src/render.ts"), "utf8");
  check("⇢-Griff wird gezeichnet", /data-linkhandle|dataset\.linkhandle/.test(quelle));
  // Der 😊-Griff ist seit 1.22.0 weg (Ansage 13.10.2026) — das Zeichen setzt man im Menü.
  check("😊-Griff ist entfernt", !/iconhandle/.test(quelle));
  check("＋-Griff ist anderthalbmal so gross wie ⇢", quelle.includes("scale(1.5)"));
  check("Der Ast hat eine eigene Fanglinie", /dataset\.branch/.test(quelle));
  {
    const css = fs.readFileSync(path.join(root, "styles.css"), "utf8");
    const m = css.match(/\.mms-branch-hit\s*\{[^}]*stroke-width:\s*(\d+)/);
    // Ein Ast verjuengt sich bis auf 4 px — die Fanglinie muss deutlich breiter
    // sein, sonst trifft man ihn weder mit der Maus noch mit dem Finger.
    check("Die Fanglinie am Ast ist breit genug", !!m && Number(m[1]) >= 20,
      m ? m[1] + " px" : "keine Regel");
  }
  const w = 220, h = 40;
  for (const beruehrung of [false, true]) {
    const radius = beruehrung ? 18 : 12;
    const noetig = radius * 2;
    const kinder = true;
    const mehr = (beruehrung ? 21 : 13) / 2; // hitRadius / 2, wie in render.ts
    const handleGap = (beruehrung ? (kinder ? 48 : 19) : kinder ? 32 : 11) + mehr;
    const linkGap = handleGap + (beruehrung ? 40 : 26) + mehr;
    const art = beruehrung ? "Finger" : "Maus";
    check(`⇢ kollidiert nicht mit ＋ (${art})`,
      Math.abs(linkGap - handleGap) >= radius * 2.5, `${Math.abs(linkGap - handleGap)} < ${radius * 2.5}`);
    const einklappGap = beruehrung ? 17 : 11;
    check(`⇢ kollidiert nicht mit dem Einklapp-Knopf (${art})`,
      Math.abs(linkGap - einklappGap) >= noetig);
    // und nicht mit den Markern unten an der Pille
    const marker = [w / 2 - 2, h / 2 - 2];
    const griff = [w / 2 + linkGap, -Math.max(h / 2, 18)];
    check(`⇢ kollidiert nicht mit 🔗 (${art})`,
      Math.hypot(griff[0] - marker[0], griff[1] - marker[1]) >= noetig);
  }
}

/* ================================================================= */
section("Zeichen, Ast-Text und Zettel");

{
  const doc = M.emptyDoc("Beiwerk");
  const wurzel = M.rootNode(doc);
  const ast = M.addChild(doc, wurzel.id, "Mit Zeichen", 200, 0);
  ast.icon = "🎯";
  const kind = M.addChild(doc, ast.id, "Mit Ast-Text", 400, 0);
  kind.edgeText = "führt zu";
  const zettel = M.addChild(doc, wurzel.id, "Ein Zettel", 200, 200);
  zettel.parent = null;
  zettel.loose = true;
  zettel.shape = "sticky";

  const md = render(doc);
  check("Zeichen steht im Datenblock", /"i":"🎯"/.test(md));
  check("Ast-Text steht im Datenblock", /"e":"führt zu"/.test(md));
  check("Zettel-Form steht im Datenblock", /"s":"sticky"/.test(md));

  const zurueck = S.markdownToDoc(md, "Beiwerk");
  const a2 = zurueck.doc.nodes.find((n) => n.text === "Mit Zeichen");
  const k2 = zurueck.doc.nodes.find((n) => n.text === "Mit Ast-Text");
  const z2 = zurueck.doc.nodes.find((n) => n.text === "Ein Zettel");
  check("Zeichen kommt zurück", a2?.icon === "🎯");
  check("Ast-Text kommt zurück", k2?.edgeText === "führt zu");
  check("Zettel bleibt Zettel und bleibt lose", z2?.shape === "sticky" && z2?.loose === true);

  // Das Zeichen darf NICHT in den Text wandern — sonst steht es in Mermaid,
  // Gliederung und Suche und liesse sich nicht mehr einzeln entfernen.
  check("Zeichen bleibt aus dem Knotentext heraus", a2?.text === "Mit Zeichen");

  // ⚠️ Blase NUR mit Zeichen, ohne Text — sie muss bestehen bleiben und das
  // Zeichen IM Text zeigen, sonst stünde dort nur „…" (Ansage 29.08.2026).
  const nurZeichen = M.addChild(doc, wurzel.id, "", 200, 400);
  nurZeichen.icon = "🦉";
  check("Ohne Text tritt das Zeichen an dessen Stelle",
    R.displayText(nurZeichen) === "🦉", R.displayText(nurZeichen));
  check("Mit Text bleibt der Text stehen",
    R.displayText(ast) === "Mit Zeichen", R.displayText(ast));
  check("Ohne Text und ohne Zeichen bleibt der Platzhalter",
    R.displayText({ text: "", id: "x", parent: null, x: 0, y: 0, order: 0 }) === "…");
  const mdZ = render(doc);
  const zurueckZ = S.markdownToDoc(mdZ, "Beiwerk");
  check("Die Blase mit nur einem Zeichen überlebt Speichern und Laden",
    zurueckZ.doc.nodes.some((n) => n.icon === "🦉"));
  check("Ast-Text bleibt aus dem Knotentext heraus", k2?.text === "Mit Ast-Text");

  check("Der Zettel hat eckigere Ecken als eine Blase",
    R.cornerRadius(40, false, "sticky") < R.cornerRadius(40, false),
    `${R.cornerRadius(40, false, "sticky")} / ${R.cornerRadius(40, false)}`);
  check("Ein Zettel ist nicht dasselbe wie „eckig“",
    R.cornerRadius(40, false, "sticky") !== R.cornerRadius(40, false, "box"));

  // Mittellinie fuer die Ast-Beschriftung
  const rechts = R.branchCenterPath(0, 0, 200, 50);
  const links = R.branchCenterPath(200, 50, 0, 0);
  check("Mittellinie ist eine einzelne Kurve", /^M [^C]+C /.test(rechts));
  check("Nach links wird die Kurve umgedreht (Schrift bleibt lesbar)",
    links.startsWith("M 0.0 0.0"), links.slice(0, 20));
}

/* ================================================================= */
section("Notiz aus der Karte erzeugen (ohne KI)");

{
  const doc = M.emptyDoc("Projektplan");
  const wurzel = M.rootNode(doc);
  const a = M.addChild(doc, wurzel.id, "Vorbereitung", 200, 0);
  a.icon = "📌";
  const a1 = M.addChild(doc, a.id, "Material besorgen", 400, -40);
  a1.note = "Zwei Kisten, beim Baumarkt an der Ecke.";
  const a2 = M.addChild(doc, a1.id, "Liste schreiben", 600, -40);
  a2.edgeText = "zuerst";
  const b = M.addChild(doc, wurzel.id, "Umsetzung", 200, 120);
  const los = M.addChild(doc, wurzel.id, "Noch unsortiert", 200, 300);
  los.parent = null;
  los.loose = true;
  doc.links.push({ from: a.id, to: b.id, label: "geht über in" });

  const notiz = S.docToNote(doc, { source: "Projektplan", today: "2026-08-29" });

  check("Die Notiz hat den Kartentitel als Überschrift",
    notiz.includes("# Projektplan"));
  check("Hauptäste werden Überschriften", notiz.includes("## 📌 Vorbereitung"));
  check("Die zweite Ebene wird Unterüberschrift", notiz.includes("### Material besorgen"));
  check("Knoten-Notizen kommen wörtlich mit",
    notiz.includes("Zwei Kisten, beim Baumarkt an der Ecke."));
  check("Ast-Texte stehen kursiv dabei", notiz.includes("*(zuerst)*"));
  check("Lose Zweige bekommen einen eigenen Abschnitt", notiz.includes("Noch unsortiert"));
  check("Querverbindungen stehen am Ende",
    notiz.includes("Vorbereitung → Umsetzung") && notiz.includes("*geht über in*"));
  check("Es gibt einen Rückverweis auf die Karte", notiz.includes("[[Projektplan]]"));

  // ⚠️ Das Wichtigste: Es darf KEINE verwaltete Mind-Map-Notiz sein.
  check("Die Notiz hat KEINEN Datenblock", !notiz.includes("mindmap-studio:v1"));
  check("Die Notiz hat KEINE Marken", !notiz.includes("mindmap-studio ⬇"));
  check("Die Notiz hat KEINEN Mermaid-Block", !notiz.includes("```mermaid"));
  check("Und wird deshalb nicht als Karte erkannt",
    S.markdownToDoc(notiz, "Projektplan").origin !== "data");
  check("Keine drei Leerzeilen hintereinander", !/\n{3}/.test(notiz));
}

/* ================================================================= */
section("Sicherungsort — im Vault oder daneben");
/*
 * Der Sicherungsordner darf frei gewählt werden, auch ausserhalb des Vaults.
 * Ob ein Pfad "drinnen" oder "draussen" ist, entscheidet `istAusserhalb` — und
 * daran hängt, ob Obsidians Vault-Schnittstelle oder Node schreibt. Ein
 * Fehlurteil hier heisst: Die Sicherung landet stillschweigend woanders.
 */

for (const drin of ["MindMaps/Backups", "Backups", "a/b/c", "MindMaps/Backups/"]) {
  check(`"${drin}" gilt als IM Vault`, A.istAusserhalb(drin) === false);
}
// Backslashes werden hier bewusst aus Zeichen 92 gebaut. In einer
// JS-Zeichenkette frisst jedes fehlende Escape sie stillschweigend auf, und
// dann prueft der Test einen Pfad, den es gar nicht gibt.
const BS = String.fromCharCode(92);
for (const raus of [
  "C:" + BS + "Sicherungen",
  "C:/Sicherungen",
  "D:" + BS + "a" + BS + "b",
  "/home/x/backups",
  BS + BS + "Server" + BS + "Freigabe",
]) {
  check(`"${raus}" gilt als AUSSERHALB`, A.istAusserhalb(raus) === true);
}
check("Leerer Pfad gilt als IM Vault (Vorgabe greift)", A.istAusserhalb("") === false);
check("Nur Leerzeichen gilt als IM Vault", A.istAusserhalb("   ") === false);

check("verbinde() setzt Schrägstriche",
  A.verbinde("MindMaps/Backups", "2026-08-27", "Karte.json") === "MindMaps/Backups/2026-08-27/Karte.json",
  A.verbinde("MindMaps/Backups", "2026-08-27", "Karte.json"));
check("verbinde() räumt doppelte Trenner weg",
  A.verbinde("D:/Sicherungen/", "/2026-08-27/") === "D:/Sicherungen/2026-08-27",
  A.verbinde("D:/Sicherungen/", "/2026-08-27/"));
check("verbinde() lässt einen Windows-Pfad heil",
  A.verbinde("D:" + BS + "Sicherungen", "2026-08-27") === "D:" + BS + "Sicherungen/2026-08-27",
  A.verbinde("D:" + BS + "Sicherungen", "2026-08-27"));

/* ================================================================= */
section("Zeilenumbrüche in Titel und Knotentext (Falle 17)");
/*
 * Am 27.08.2026 standen in einer Notiz 255-mal hintereinander die Zeile
 * "CHAT Konversation". Ursache: Ein LOSER Zweig wurde umbenannt, dabei den
 * Kartentitel überschrieben (lose Zweige sind auch elternlos), und der Titel
 * enthielt einen Zeilenumbruch. Die Markdown-Überschrift wurde dadurch
 * zweizeilig, der Abgleich schlug bei jedem Speichern fehl und hängte eine
 * weitere Zeile an. Diese Prüfungen halten beide Hälften fest.
 */

check("einzeilig() macht aus einem Umbruch ein Leerzeichen",
  M.einzeilig("PROBLEMLÖSUNGEN\nCHAT Konversation") === "PROBLEMLÖSUNGEN CHAT Konversation",
  JSON.stringify(M.einzeilig("PROBLEMLÖSUNGEN\nCHAT Konversation")));
check("einzeilig() verträgt auch \\r\\n und mehrere Umbrüche",
  M.einzeilig("a\r\n\n  b") === "a b", JSON.stringify(M.einzeilig("a\r\n\n  b")));
check("einzeilig() lässt einzeiligen Text unberührt",
  M.einzeilig("Ganz normal") === "Ganz normal");
// ⚠️ Doppelte Leerzeichen sind Nutzertext und bleiben stehen — ein frueher
// Entwurf hat sie zusammengezogen und damit ungefragt Text geaendert.
check("einzeilig() lässt doppelte Leerzeichen in Ruhe",
  M.einzeilig("Abschnitte in  der PDF") === "Abschnitte in  der PDF",
  JSON.stringify(M.einzeilig("Abschnitte in  der PDF")));

{
  const doc = M.emptyDoc("Titel\nmit Umbruch");
  const wurzel = M.rootNode(doc);
  const ast = M.addChild(doc, wurzel.id, "Kind\nmit Umbruch", 200, 0);
  M.sanitize(doc);
  check("sanitize macht den Titel einzeilig", !doc.title.includes("\n"), JSON.stringify(doc.title));
  check("sanitize macht Knotentext einzeilig", !ast.text.includes("\n"), JSON.stringify(ast.text));
  check("sanitize wirft dabei nichts weg",
    doc.title === "Titel mit Umbruch" && ast.text === "Kind mit Umbruch");
}

{
  // Der echte Fall: eine Karte MIT losem Zweig, dessen Text zweizeilig ist,
  // und ein Titel mit Umbruch.
  const doc = M.emptyDoc("Workflow 1");
  const wurzel = M.rootNode(doc);
  M.addChild(doc, wurzel.id, "Ein Ast", 200, 0);
  const los = M.addChild(doc, wurzel.id, "PROBLEMLÖSUNGEN\nCHAT Konversation", 600, 300);
  los.parent = null;
  los.loose = true;
  doc.title = "PROBLEMLÖSUNGEN\nCHAT Konversation";

  const md1 = render(doc);
  const ueberschriften = md1.split("\n").filter((z) => /^#[ \t]/.test(z));
  check("Ein Titel mit Umbruch erzeugt GENAU EINE Überschriftszeile",
    ueberschriften.length === 1, JSON.stringify(ueberschriften));
  check("Und die Überschrift enthält keinen Rest der zweiten Zeile",
    !md1.split("\n").some((z, i) => i > 0 && z === "CHAT Konversation"));

  // Der eigentliche Wachstums-Test: mehrfach speichern darf die Datei nicht
  // laenger machen. Genau das ist in der echten Notiz 255-mal passiert.
  let mehrfach = md1;
  const laengen = [];
  for (let i = 0; i < 6; i++) {
    mehrfach = S.applyToMarkdown(mehrfach, doc, {
      existingFrontmatter: S.extractFrontmatter(mehrfach),
      today: TODAY,
    });
    laengen.push(mehrfach.length);
  }
  check("Sechsmal speichern lässt die Datei NICHT wachsen",
    laengen.every((l) => l === laengen[0]), laengen.join(" → "));
  check("Auch keine wiederholte Zeile in der Datei",
    (mehrfach.match(/^CHAT Konversation$/gm) || []).length === 0);

  const zurueck = S.markdownToDoc(mehrfach, "Workflow 1");
  check("Die Karte kommt vollständig zurück", zurueck.doc.nodes.length === doc.nodes.length,
    `${zurueck.doc.nodes.length} von ${doc.nodes.length}`);
  check("Der lose Zweig bleibt lose",
    zurueck.doc.nodes.filter((n) => n.loose).length === 1);
  check("Der Mermaid-Block hat weiterhin genau EINE Wurzel",
    (mehrfach.match(/root\(\(/g) || []).length === 1);
}

/* ================================================================= */
section("Marker 🔗 und 📝 — Trefferflaechen duerfen sich nicht ueberdecken");
/*
 * Der Einklapp-Knopf und der +-Griff sitzen auf `knopfY` (halbe Hoehe UEBER
 * der Mitte), und zwar auf der Seite, zu der der Ast waechst. Die Marker
 * 🔗 und 📝 sitzen in den Ecken der Pille. Lagen beide oben, ueberdeckten
 * sich ihre Trefferflaechen: ein Tipp auf 🔗 klappte den Ast ein, statt die
 * Notiz zu oeffnen (gemessen 25.08.2026). Deshalb gehoeren die Marker nach
 * UNTEN — und diese Pruefung haelt das fest.
 */
{
  const quelle = fs.readFileSync(path.join(root, "src/render.ts"), "utf8");

  const zeile = (klasse) => {
    const i = quelle.indexOf('class: "' + klasse + '"');
    return i < 0 ? "" : quelle.slice(i, i + 1400);
  };
  const linkT = zeile("mms-pin-link");
  const noteT = zeile("mms-pin-note");
  check("🔗 sitzt UNTEN an der Pille", /translate\(\$\{box\.w \/ 2 - 2\}, \$\{box\.h \/ 2 - 2\}\)/.test(linkT), "oben waere kollisionsgefaehrdet");
  check("📝 sitzt UNTEN an der Pille", /translate\(\$\{-box\.w \/ 2 \+ 2\}, \$\{box\.h \/ 2 - 2\}\)/.test(noteT), "oben waere kollisionsgefaehrdet");

  // Und die Geometrie nachrechnen — mit den Werten aus render.ts.
  const w = 220, h = 40;
  const knopfY = -Math.max(h / 2, 18);
  const abstandZu = (px, py, kx) => Math.hypot(px - kx, py - knopfY);
  const einklappX = (dir, beruehrung) => dir * (w / 2 + (beruehrung ? 17 : 11));
  const griffX = (dir) => dir * (w / 2 + 26);

  for (const beruehrung of [false, true]) {
    const radius = beruehrung ? 18 : 12;   // Trefferkreis von Marker UND Knopf
    const noetig = radius * 2;
    const linkP = [w / 2 - 2, h / 2 - 2];
    const noteP = [-w / 2 + 2, h / 2 - 2];
    const art = beruehrung ? "Finger" : "Maus";
    check("🔗 kollidiert nicht mit dem Einklapp-Knopf (" + art + ")",
      abstandZu(linkP[0], linkP[1], einklappX(1, beruehrung)) >= noetig,
      String(Math.round(abstandZu(linkP[0], linkP[1], einklappX(1, beruehrung)))) + " < " + noetig);
    check("📝 kollidiert nicht mit dem Einklapp-Knopf (" + art + ")",
      abstandZu(noteP[0], noteP[1], einklappX(-1, beruehrung)) >= noetig,
      String(Math.round(abstandZu(noteP[0], noteP[1], einklappX(-1, beruehrung)))) + " < " + noetig);
    check("🔗 kollidiert nicht mit dem +-Griff (" + art + ")",
      abstandZu(linkP[0], linkP[1], griffX(1)) >= noetig);
    check("📝 kollidiert nicht mit dem +-Griff (" + art + ")",
      abstandZu(noteP[0], noteP[1], griffX(-1)) >= noetig);
  }
}

/* ================================================================= */
section("Formen — rund (Standard) und eckig");

check("Standardform hat runde Ecken", R.cornerRadius(40, false) > 0, String(R.cornerRadius(40, false)));
check("Wurzel ist runder als ein Zweig", R.cornerRadius(200, true) > R.cornerRadius(200, false));
check("Eckig hat Radius 0", R.cornerRadius(40, false, "box") === 0);
check("Eckig gilt auch fuer die Wurzel", R.cornerRadius(200, true, "box") === 0);
check("Andere Formen bleiben rund",
  R.cornerRadius(40, false, "ellipse") === R.cornerRadius(40, false) &&
    R.cornerRadius(40, false, undefined) === R.cornerRadius(40, false));

const formDoc = M.emptyDoc("Formen");
const formRoot = M.rootNode(formDoc);
const eckig = M.addChild(formDoc, formRoot.id, "Kasten", 200, 0);
eckig.shape = "box";
const rund = M.addChild(formDoc, formRoot.id, "Blase (mit Klammer)", 200, 90);
const formMd = render(formDoc);

check("Eckig landet als \"s\":\"box\" im Datenblock", /"s":"box"/.test(formMd));
// Die Wurzel traegt seit jeher `"s":"ellipse"` — hier zaehlt nur, dass der
// runde ZWEIG gar kein Formfeld bekommt (alte Karten aendern sich also nicht).
check("Runder Zweig schreibt kein Formfeld",
  !/"t":"Blase[^}]*"s":/.test(formMd),
  formMd.split("\n").find((l) => l.includes('"t":"Blase')));
check("Mermaid schreibt eckig als [Text]", /\n\s*\[Kasten\]/.test(formMd));
check("Runder Knoten mit Klammern bleibt rund — nicht [\"…\"]",
  /\("Blase #40;/.test(formMd) === false && /\("Blase \(mit Klammer\)"\)/.test(formMd),
  formMd.split("\n").find((l) => l.includes("Blase")));
check("Wurzel bleibt root((…)) trotz Form", /root\(\(Formen\)\)/.test(formMd));

const formBack = S.markdownToDoc(formMd, "Formen");
check("Form ueberlebt den Round-Trip",
  formBack.doc.nodes.find((n) => n.text === "Kasten")?.shape === "box");
check("Runder Knoten kommt ohne Form zurueck",
  !formBack.doc.nodes.find((n) => n.text.startsWith("Blase"))?.shape);

// Wurzel eckig: im Editor erlaubt, im Mermaid-Block trotzdem root((…)).
const boxRootDoc = M.emptyDoc("Eckige Wurzel");
M.rootNode(boxRootDoc).shape = "box";
M.addChild(boxRootDoc, M.rootNode(boxRootDoc).id, "Zweig", 200, 0);
const boxRootMd = render(boxRootDoc);
check("Eckige Wurzel bricht Mermaid nicht", /root\(\(Eckige Wurzel\)\)/.test(boxRootMd));
check("Eckige Wurzel bleibt im Datenblock erhalten",
  S.markdownToDoc(boxRootMd, "X").doc.nodes.find((n) => n.parent === null)?.shape === "box");

// Die Form wird GAR NICHT vererbt (Ansage 13.08.2026): jede Blase einzeln.
const erbDoc = M.emptyDoc("Erbe");
const erbRoot = M.rootNode(erbDoc);
check("Neue Karte: Wurzel eckig (seit 1.24.0)", erbRoot.shape === "box");
check("Kind der Wurzel erbt ellipse NICHT",
  !M.addChild(erbDoc, erbRoot.id, "Normal", 0, 0).shape);
const erbBox = M.addChild(erbDoc, erbRoot.id, "Kasten", 0, 0);
erbBox.shape = "box";
check("Kind eines eckigen Knotens bleibt rund",
  !M.addChild(erbDoc, erbBox.id, "Unterkasten", 0, 0).shape);
erbRoot.shape = "box";
check("Kind einer eckigen Wurzel bleibt rund",
  !M.addChild(erbDoc, erbRoot.id, "Nochmal", 0, 0).shape);

// Mermaid-Import einer FREMDEN Karte: eckig bleibt eckig, rund bleibt rund.
const fremd = `# Fremde Karte

\`\`\`mermaid
mindmap
  root((Zentrum))
    [Eckiger Ast]
      Normaler Unterzweig
    (Runder Ast)
    ((Kreis-Ast))
\`\`\`
`;
const fremdDoc = S.markdownToDoc(fremd, "Fremde Karte");
const formVon = (t) => fremdDoc.doc.nodes.find((n) => n.text === t)?.shape;
check("Import: Mermaid-Quelle wird erkannt", fremdDoc.origin === "mermaid", fremdDoc.origin);
check("Import: [X] kommt als eckig herein", formVon("Eckiger Ast") === "box");
check("Import: (X) bleibt rund", !formVon("Runder Ast"));
check("Import: ((X)) bleibt rund", !formVon("Kreis-Ast"));
check("Import: Unterzweig erbt die Form nicht ungefragt", !formVon("Normaler Unterzweig"));

/* ================================================================= */
section("Zwischenablage — Knoten kopieren und einfuegen");

const clipDoc = M.emptyDoc("Quellkarte");
const clipRoot = M.rootNode(clipDoc);
const clipAst = M.addChild(clipDoc, clipRoot.id, "Ast mit Kindern", 200, 0);
const clipKind1 = M.addChild(clipDoc, clipAst.id, "Kind eins", 400, -40);
M.addChild(clipDoc, clipAst.id, "Kind zwei", 400, 40);
M.addChild(clipDoc, clipKind1.id, "Enkel", 600, -40);
clipAst.color = "#e8543f";
clipAst.shape = "box";
M.addChild(clipDoc, clipRoot.id, "Anderer Ast", 200, 120);

const clipText = S.copyNodes(clipDoc, [clipAst.id]);
check("Kopieren erzeugt Text mit Kennung", clipText.includes("mindmap-studio-clip:v1"));
const clip = S.parseClip(clipText);
check("parseClip liest ihn wieder", !!clip);
check("Der ganze Teilbaum ist dabei (4 Knoten)", clip.nodes.length === 4,
  String(clip.nodes.length));
check("Der andere Ast ist NICHT dabei", !clip.nodes.some((n) => n.text === "Anderer Ast"));
check("Farbe und Form kommen mit",
  clip.nodes[0].color === "#e8543f" && clip.nodes[0].shape === "box");
check("Fremder Text ist kein Ausschnitt", S.parseClip("nur irgendein Text") === null);
check("Kaputtes JSON stuerzt nicht ab",
  S.parseClip("mindmap-studio-clip:v1 {kaputt") === null);

// Doppelte Auswahl: Vorfahre + Nachfahre -> Nachfahre kommt nur einmal
const doppelt = S.parseClip(S.copyNodes(clipDoc, [clipAst.id, clipKind1.id]));
check("Auswahl von Ast UND Kind kopiert jeden Knoten nur einmal",
  doppelt.nodes.length === 4 &&
    new Set(doppelt.nodes.map((n) => n.id)).size === 4,
  String(doppelt.nodes.length));

// --- Einfuegen in eine ANDERE Karte ---
let zaehler = 0;
const neueId = () => "eingefuegt-" + ++zaehler;
const zielDoc = M.emptyDoc("Zielkarte");
const zielRoot = M.rootNode(zielDoc);
const clipVorher = zielDoc.nodes.length;
const clipErg = S.pasteNodes(zielDoc, clip, zielRoot.id, { x: 300, y: 100 }, neueId);
check("Einfuegen meldet 4 Knoten", clipErg.count === 4, String(clipErg.count));
check("Die Zielkarte hat 4 Knoten mehr", zielDoc.nodes.length === clipVorher + 4);
const eingefuegt = zielDoc.nodes.find((n) => n.text === "Ast mit Kindern");
check("Der Ausschnitt haengt am gewaehlten Knoten", eingefuegt.parent === zielRoot.id);
check("Er liegt an der gewuenschten Stelle", eingefuegt.x === 300 && eingefuegt.y === 100);
check("Die innere Form bleibt erhalten (Abstaende stimmen)", (() => {
  const k = zielDoc.nodes.find((n) => n.text === "Kind eins");
  return k.x - eingefuegt.x === 200 && k.y - eingefuegt.y === -40;
})());
check("IDs sind neu vergeben", zielDoc.nodes.every((n) => n.id !== clipAst.id));
check("Eltern-Verweise zeigen INNERHALB des Ausschnitts", (() => {
  const k = zielDoc.nodes.find((n) => n.text === "Kind eins");
  const e = zielDoc.nodes.find((n) => n.text === "Enkel");
  return k.parent === eingefuegt.id && e.parent === k.id;
})());
check("Farbe und Form ueberleben das Einfuegen",
  eingefuegt.color === "#e8543f" && eingefuegt.shape === "box");

// Zweimal einfuegen darf nicht mit sich selbst kollidieren
S.pasteNodes(zielDoc, clip, zielRoot.id, { x: 300, y: 400 }, neueId);
M.sanitize(zielDoc);
check("Zweimal einfuegen ergibt 8 zusaetzliche Knoten",
  zielDoc.nodes.length === clipVorher + 8, String(zielDoc.nodes.length - clipVorher));
check("Keine doppelten IDs", new Set(zielDoc.nodes.map((n) => n.id)).size === zielDoc.nodes.length);

// --- Einfuegen auf freie Flaeche -> loser Zweig ---
const losDoc = M.emptyDoc("Frei");
const losErg = S.pasteNodes(losDoc, clip, null, { x: -400, y: 300 }, () => "los-" + ++zaehler);
const losWurzel = losDoc.nodes.find((n) => n.id === losErg.ids[0]);
check("Einfuegen ohne Ziel erzeugt einen LOSEN Zweig",
  losWurzel.parent === null && losWurzel.loose === true);
M.sanitize(losDoc);
check("… und sanitize haengt ihn nicht an die Wurzel",
  M.findNode(losDoc, losErg.ids[0]).parent === null);
check("… seine Kinder haengen weiterhin an ihm",
  losDoc.nodes.filter((n) => n.parent === losErg.ids[0]).length === 2);
check("Die Wurzel der Zielkarte bleibt die Wurzel",
  M.rootNode(losDoc).text === "Frei", M.rootNode(losDoc).text);

/* ================================================================= */
section("Lose Zweige — nicht verbunden, spaeter anhaengbar");

const loseDoc = M.emptyDoc("Karte mit losen Zweigen");
const loseWurzel = M.rootNode(loseDoc);
const echterAst = M.addChild(loseDoc, loseWurzel.id, "Angehaengter Ast", 200, 0);

// So legt die View einen losen Zweig an
const los1 = { id: "los1", text: "Einfall ohne Platz", parent: null, loose: true, x: -300, y: 200, order: 0 };
const los2 = { id: "los2", text: "Zweiter Einfall", parent: null, loose: true, x: -300, y: 320, order: 1 };
loseDoc.nodes.push(los1, los2);
const losKind = M.addChild(loseDoc, "los1", "Unter dem losen Zweig", -100, 200);

check("isLoose erkennt den losen Zweig", M.isLoose(los1) === true);
check("isLoose erkennt die Wurzel NICHT als lose", M.isLoose(loseWurzel) === false);
check("looseNodes findet beide", M.looseNodes(loseDoc).length === 2);
check("Die Wurzel bleibt die Wurzel", M.rootNode(loseDoc).id === loseWurzel.id,
  M.rootNode(loseDoc).text);

// ⚠️ Der eigentliche Kern: sanitize darf lose Zweige NICHT einsammeln.
M.sanitize(loseDoc);
check("sanitize haengt lose Zweige NICHT an die Wurzel",
  M.findNode(loseDoc, "los1").parent === null && M.findNode(loseDoc, "los1").loose === true);
check("… und die Wurzel bleibt unveraendert", M.rootNode(loseDoc).id === loseWurzel.id);
check("Ein wirklich verwaister Knoten wird dagegen angehaengt", (() => {
  const d = M.emptyDoc("X");
  d.nodes.push({ id: "waise", text: "Waise", parent: "gibtsnicht", x: 0, y: 0, order: 0 });
  M.sanitize(d);
  return M.findNode(d, "waise").parent === M.rootNode(d).id;
})());

check("Lose Zweige sind sichtbar", M.visibleNodes(loseDoc).some((n) => n.id === "los1"));
check("… und ihre Kinder auch", M.visibleNodes(loseDoc).some((n) => n.id === losKind.id));
check("Eingeklappt versteckt auch beim losen Zweig", (() => {
  M.findNode(loseDoc, "los1").collapsed = true;
  const sichtbar = M.visibleNodes(loseDoc).map((n) => n.id);
  M.findNode(loseDoc, "los1").collapsed = false;
  return sichtbar.includes("los1") && !sichtbar.includes(losKind.id);
})());

check("Loser Zweig zaehlt als Tiefe 1 (sieht aus wie ein Hauptast)",
  M.depthOf(loseDoc, "los1") === 1, String(M.depthOf(loseDoc, "los1")));
check("Sein Kind liegt auf Tiefe 2", M.depthOf(loseDoc, losKind.id) === 2,
  String(M.depthOf(loseDoc, losKind.id)));
check("Loser Zweig bekommt eine eigene Farbe, nicht die der Wurzel",
  M.colorOf(loseDoc, los1) !== M.ROOT_COLOR, M.colorOf(loseDoc, los1));

// --- Nachtraeglich verbinden ---
check("Loser Zweig laesst sich anhaengen", M.reparent(loseDoc, "los1", echterAst.id) === true);
check("… danach ist er nicht mehr lose",
  !M.findNode(loseDoc, "los1").loose && M.findNode(loseDoc, "los1").parent === echterAst.id);
check("… und sein Kind kam mit", M.findNode(loseDoc, losKind.id).parent === "los1");
check("Die Wurzel laesst sich NICHT anhaengen",
  M.reparent(loseDoc, loseWurzel.id, echterAst.id) === false);

// --- Wieder loesen ---
check("Ein Ast laesst sich vom Baum loesen", M.detachNode(loseDoc, echterAst.id) === true);
check("… er ist danach lose", M.isLoose(M.findNode(loseDoc, echterAst.id)));
check("… und nimmt seinen Teilbaum mit", M.findNode(loseDoc, "los1").parent === echterAst.id);
check("Die Wurzel laesst sich NICHT loesen", M.detachNode(loseDoc, loseWurzel.id) === false);
check("Ein loser Zweig laesst sich loeschen", (() => {
  const vorher = loseDoc.nodes.length;
  M.removeNode(loseDoc, "los2");
  return loseDoc.nodes.length === vorher - 1;
})());

// --- Der Weg durch die Datei ---
const loseMd = render(loseDoc);
check("Loser Zweig steht als \"lo\":true im Datenblock", /"lo":true/.test(loseMd),
  loseMd.split("\n").find((l) => l.includes('"t":"Angehaengter Ast"')));
check("Mermaid bekommt den Sammelast (neue Karte, Sprache EN: „🌱 Loose branches“)", loseMd.includes("🌱 Loose branches"));
// ⚠️ Der Fehler vom 25.08.2026: Ein loser Zweig hat `parent === null` und bekam
// dadurch eine ZWEITE `root((…))`-Zeile. Zwei Wurzeln = Mermaid-Parse-Fehler.
const loseMermaid = loseMd.split("```mermaid")[1].split("```")[0];
check("Genau EINE root((…))-Zeile im Mermaid-Block",
  (loseMermaid.match(/root\(\(/g) || []).length === 1,
  String((loseMermaid.match(/root\(\(/g) || []).length));
check("Der lose Zweig steht als gewoehnliches Label da",
  /\n\s+Angehaengter Ast/.test(loseMermaid) || loseMermaid.includes("Loser"),
  loseMermaid.trim().split("\n").join(" | "));
check("Mermaid-Block bleibt syntaktisch heil", mermaidProblems(loseMermaid).length === 0,
  mermaidProblems(loseMermaid).join(" / "));
check("Gliederung bekommt ihn auch", /- \*🌱 Loose branches\*/.test(loseMd));

const loseZurueck = S.markdownToDoc(loseMd, "Karte mit losen Zweigen");
check("Round-Trip: exakt ueber den Datenblock", loseZurueck.origin === "data", loseZurueck.origin);
const zurueckLos = loseZurueck.doc.nodes.find((n) => n.text === "Angehaengter Ast");
check("Round-Trip: der lose Zweig bleibt lose",
  zurueckLos && zurueckLos.parent === null && zurueckLos.loose === true);
check("Round-Trip: die Wurzel bleibt die Wurzel",
  M.rootNode(loseZurueck.doc).text === "Karte mit losen Zweigen",
  M.rootNode(loseZurueck.doc).text);
check("Round-Trip: alle Knoten kommen zurueck",
  loseZurueck.doc.nodes.length === loseDoc.nodes.length,
  loseZurueck.doc.nodes.length + " statt " + loseDoc.nodes.length);

// Karte ganz ohne lose Zweige darf sich NICHT veraendern
const ohneLose = M.emptyDoc("Ohne");
M.addChild(ohneLose, M.rootNode(ohneLose).id, "Ast", 200, 0);
const ohneMd = render(ohneLose);
check("Ohne lose Zweige kein Sammelast im Mermaid", !/Lose Zweige|Loose branches/.test(ohneMd));
check("Ohne lose Zweige kein \"lo\" im Datenblock", !/"lo":/.test(ohneMd));

/* ================================================================= */
section("Seite ausrichten — der Teilbaum folgt");

const seitDoc = M.emptyDoc("Seiten");
const seitRoot = M.rootNode(seitDoc);
const seitAst = M.addChild(seitDoc, seitRoot.id, "Hauptast", 300, 0);
const seitKind = M.addChild(seitDoc, seitAst.id, "Kind", 600, 0);
const seitEnkel = M.addChild(seitDoc, seitKind.id, "Enkel", 900, 0);

// Genau die Lage, die den Nutzer geaergert hat: die Unterzweige tragen eine
// EIGENE Seite (vom Ziehen oder aus einer frueheren Ausrichtung).
seitKind.side = "right";
seitEnkel.side = "right";

check("Vorher: Kind traegt eine eigene Seite", seitKind.side === "right");
const ok = M.setSideCascade(seitDoc, seitAst.id, "left");
check("setSideCascade meldet Erfolg", ok === true);
check("Der Ast selbst steht links", seitAst.side === "left");
check("Das Kind hat KEINE eigene Seite mehr", seitKind.side === undefined);
check("Der Enkel auch nicht", seitEnkel.side === undefined);
check("… und beide erben jetzt links",
  M.sideOf(seitDoc, seitKind) === "left" && M.sideOf(seitDoc, seitEnkel) === "left",
  `${M.sideOf(seitDoc, seitKind)}/${M.sideOf(seitDoc, seitEnkel)}`);

// „Seite automatisch" raeumt ebenfalls den ganzen Teilbaum auf.
seitKind.side = "right";
M.setSideCascade(seitDoc, seitAst.id, undefined);
check("Automatisch loescht auch die Festlegung des Astes", seitAst.side === undefined);
check("… und die des Kindes", seitKind.side === undefined);

// Geschwister und deren Teilbaeume bleiben unberuehrt.
const nachbar = M.addChild(seitDoc, seitRoot.id, "Nachbar", -300, 0);
nachbar.side = "right";
M.setSideCascade(seitDoc, seitAst.id, "left");
check("Ein Nachbarast bleibt, wie er war", nachbar.side === "right");

check("Die Wurzel hat keine Seite und wird abgewiesen",
  M.setSideCascade(seitDoc, seitRoot.id, "left") === false && seitRoot.side === undefined);
check("Ein unbekannter Knoten wird abgewiesen",
  M.setSideCascade(seitDoc, "gibtsnicht", "left") === false);

/* ================================================================= */
section("Überlappungen auflösen");

/** Grobe Textmessung wie im Editor — ohne Canvas, aber in derselben Größenordnung. */
const messe = (n) => {
  const t = String(n.text || "…");
  const zeilen = Math.min(3, Math.ceil(t.length / 22)) || 1;
  return { w: Math.min(220, Math.max(70, t.length * 8)) + 30, h: zeilen * 20 + 20 };
};

// Seine echte Karte: 15 Hauptzweige rund um die Wurzel — genau der Fall aus
// dem Bildschirmfoto vom 15.08.2026, wo sich NEW LIFE / HOUSEHOLD überdeckten.
const sternDoc = M.emptyDoc("Mein Leben & mein Second Brain");
for (const t of [
  "🌍 WEB (useful from Internet)", "🤖 Agents", "🗺️ MindMaps", "👤 MYSELF", "🎵 MUSIC",
  "🎬 FILM", "📷 PHOTOGRAPHY", "💼 WORK", "💻 IT", "👥 PEOPLE",
  "🏠 HOUSEHOLD", "🏕️ NEW LIFE", "🌱 PERMACULTURE", "🎯 ROUTINES", "📔 DIARY",
]) M.addChild(sternDoc, M.rootNode(sternDoc).id, t, 0, 0);

L.applyLayout(sternDoc, "radial", messe);
const vorher = L.countOverlaps(sternDoc, messe);
check("Der Stern erzeugt tatsächlich Überlappungen", vorher > 0, `${vorher} Paare`);

const wurzelVorher = { x: M.rootNode(sternDoc).x, y: M.rootNode(sternDoc).y };
const r1 = L.resolveOverlaps(sternDoc, messe);
const nachher = L.countOverlaps(sternDoc, messe);
check("Danach überdeckt sich nichts mehr", nachher === 0, `${nachher} Paare übrig`);
check("Es wurde auch wirklich etwas bewegt", r1.moved > 0, `${r1.moved} Knoten`);
check("Der Bericht stimmt mit der Messung überein", r1.remaining === 0);
check("Die Wurzel bleibt, wo sie war",
  M.rootNode(sternDoc).x === wurzelVorher.x && M.rootNode(sternDoc).y === wurzelVorher.y);
check("Positionen bleiben ganze Zahlen",
  sternDoc.nodes.every((n) => Number.isInteger(n.x) && Number.isInteger(n.y)));

// Zweiter Aufruf darf nichts mehr tun — sonst wandert die Karte bei jedem Klick.
const r2 = L.resolveOverlaps(sternDoc, messe);
check("Ein zweiter Aufruf lässt alles stehen", r2.moved === 0 && r2.passes <= 1,
  `moved=${r2.moved} passes=${r2.passes}`);

// Ohne Zufall: gleiche Ausgangslage -> gleiches Ergebnis.
const wieA = M.emptyDoc("Gleich");
const wieB = M.emptyDoc("Gleich");
for (const d of [wieA, wieB]) {
  for (const t of ["Eins", "Zwei", "Drei", "Vier"]) {
    const n = M.addChild(d, M.rootNode(d).id, t, 0, 0);
    n.x = 0;
    n.y = 0; // alle exakt aufeinander
  }
}
L.resolveOverlaps(wieA, messe);
L.resolveOverlaps(wieB, messe);
check("Zweimal dasselbe Ergebnis (kein Zufall)",
  JSON.stringify(wieA.nodes.map((n) => [n.x, n.y])) ===
    JSON.stringify(wieB.nodes.map((n) => [n.x, n.y])));
check("Auch exakt gestapelte Knoten werden getrennt",
  L.countOverlaps(wieA, messe) === 0, String(L.countOverlaps(wieA, messe)));

// Eingeklappte Zweige zählen nicht mit — man sieht sie ja nicht.
const klappDoc = M.emptyDoc("Eingeklappt");
const ast = M.addChild(klappDoc, M.rootNode(klappDoc).id, "Ast", 300, 0);
const versteckt = M.addChild(klappDoc, ast.id, "Versteckt", 300, 0);
ast.collapsed = true;
check("Versteckte Knoten stören nicht", L.countOverlaps(klappDoc, messe) === 0);
const vorPos = { x: versteckt.x, y: versteckt.y };
L.resolveOverlaps(klappDoc, messe);
check("… und werden auch nicht verschoben",
  versteckt.x === vorPos.x && versteckt.y === vorPos.y);

// Ein einzelner Knoten darf nicht in eine Endlosschleife laufen.
const einzeln = M.emptyDoc("Allein");
check("Eine Karte mit nur der Wurzel bleibt unberührt",
  L.resolveOverlaps(einzeln, messe).moved === 0);

/* ================================================================= */
section("Knoten-Notiz in eine fremde Notiz eintragen");

const EINTRAG = {
  nodeText: "**Steuer** in Tschechien",
  note: "400 € Pauschale.\n\nZweiter Absatz mit *Auszeichnung*.",
  source: "Arbeiten im Ausland",
  today: "2026-08-15",
};

const block = S.noteEntryBlock(EINTRAG);
check("Überschrift trägt Knotentext und Datum",
  block.startsWith("## 📥 Steuer in Tschechien · 2026-08-15"), block.split("\n")[0]);
check("Notiztext bleibt WÖRTLICH stehen",
  block.includes("400 € Pauschale.\n\nZweiter Absatz mit *Auszeichnung*."));
check("Herkunft wird vermerkt", block.includes("*Aus Mind Map [[Arbeiten im Ausland]]*"));
check("Kein Blockzitat, keine Einrückung", !/^[>\t]/m.test(block.split("\n").slice(1).join("\n")));

// --- Der Merker „wohin eingetragen" überlebt das Speichern ---
const merkDoc = M.emptyDoc("Merker");
const merkKind = M.addChild(merkDoc, M.rootNode(merkDoc).id, "Drehorte", 200, 0);
merkKind.note = "Barranco im Norden.";
merkKind.noteRef = "Projects/Film/Locations.md";
const merkMd = render(merkDoc);
check("Ziel-Pfad landet als \"r\" im Datenblock",
  /"r":"Projects\/Film\/Locations\.md"/.test(merkMd),
  merkMd.split("\n").find((l) => l.includes('"t":"Drehorte"')));
const merkZurueck = S.markdownToDoc(merkMd, "Merker").doc.nodes.find((n) => n.text === "Drehorte");
check("… und kommt beim Einlesen zurück",
  merkZurueck?.noteRef === "Projects/Film/Locations.md");
check("Knoten ohne Eintragung schreiben kein \"r\"",
  !/"t":"Merker"[^}]*"r":/.test(merkMd));

// --- Frontmatter darf NIE zerrissen werden ---
const mitFm = `---
typ: projekt
tags:
  - film
---

# 🎬 Teneriffa Film

Bestehender Text des Nutzers.

## Alter Abschnitt
Bleibt stehen.
`;
const nachFm = S.insertNoteEntry(mitFm, EINTRAG);
check("Frontmatter bleibt am Dateianfang", nachFm.startsWith("---\ntyp: projekt"));
check("Frontmatter bleibt unversehrt",
  /^---\ntyp: projekt\ntags:\n {2}- film\n---/.test(nachFm));
check("Eintrag steht UNTER der H1-Überschrift",
  nachFm.indexOf("# 🎬 Teneriffa Film") < nachFm.indexOf("## 📥"),
  nachFm.split("\n").slice(0, 12).join(" | "));
check("Eintrag steht ÜBER dem bestehenden Text",
  nachFm.indexOf("## 📥") < nachFm.indexOf("Bestehender Text des Nutzers."));
check("Bestehender Text bleibt vollständig",
  nachFm.includes("Bestehender Text des Nutzers.") &&
    nachFm.includes("## Alter Abschnitt") && nachFm.includes("Bleibt stehen."));
check("Leerzeile zwischen H1 und Eintrag",
  /# 🎬 Teneriffa Film\n\n## 📥/.test(nachFm));

// --- Datei ohne Frontmatter und ohne Überschrift ---
const nackt = "Nur Fließtext, sonst nichts.\n";
const nachNackt = S.insertNoteEntry(nackt, EINTRAG);
check("Ohne Frontmatter steht der Eintrag ganz oben", nachNackt.startsWith("## 📥"));
check("… und der alte Text darunter", nachNackt.includes("Nur Fließtext, sonst nichts."));

// --- Leere Datei ---
const nachLeer = S.insertNoteEntry("", EINTRAG);
check("Leere Datei bekommt nur den Eintrag", nachLeer.startsWith("## 📥") &&
  nachLeer.endsWith("\n"));

// --- Zweimal eintragen: der ältere Eintrag rutscht nach unten ---
const zweimal = S.insertNoteEntry(nachFm, { ...EINTRAG, nodeText: "Zweiter Punkt" });
check("Neuester Eintrag steht oben",
  zweimal.indexOf("## 📥 Zweiter Punkt") < zweimal.indexOf("## 📥 Steuer in Tschechien"));
check("Der ältere Eintrag bleibt erhalten", zweimal.includes("## 📥 Steuer in Tschechien"));
check("Auch danach ist das Frontmatter heil", zweimal.startsWith("---\ntyp: projekt"));

// --- In eine bestehende Mind-Map-Notiz eintragen: der verwaltete Bereich darf
//     nicht angetastet werden (der Eintrag landet über dem Banner). ---
const karteDoc = M.emptyDoc("Zielkarte");
M.addChild(karteDoc, M.rootNode(karteDoc).id, "Ast", 200, 0);
const karteMd = render(karteDoc);
const karteNach = S.insertNoteEntry(karteMd, EINTRAG);
const wieder = S.markdownToDoc(karteNach, "Zielkarte");
check("Eintrag über dem verwalteten Bereich",
  karteNach.indexOf("## 📥") < karteNach.indexOf("%% mindmap-studio ⬇"));
check("Die Karte bleibt danach lesbar", wieder.origin === "data" &&
  wieder.doc.nodes.length === 2, `${wieder.origin}/${wieder.doc.nodes.length}`);
const karteGespeichert = S.applyToMarkdown(karteNach, wieder.doc, {
  existingFrontmatter: wieder.frontmatter,
  today: TODAY,
});
check("Und der Eintrag überlebt das nächste Speichern der Karte",
  karteGespeichert.includes("## 📥 Steuer in Tschechien") &&
    karteGespeichert.includes("*Aus Mind Map [[Arbeiten im Ausland]]*"));

/* ================================================================= */
section("30 · Zwei-Wege-Abgleich Notiz <-> Karte (notesync)");

{
  const OPT = { existingFrontmatter: null, today: TODAY };
  const ZAUN = "`".repeat(3);
  /** Eigener Text einer Datei: zwischen Frontmatter und verwaltetem Bereich. */
  const eigen = (md) => md.slice(md.indexOf("\n---\n") + 5, md.indexOf("%% mindmap-studio ⬇"));
  const knoten = (doc, text) => doc.nodes.find((n) => n.text === text);
  const vater = (doc, text) => doc.nodes.find((n) => n.id === knoten(doc, text)?.parent)?.text;
  const lesen = (md, name = "Meine Notiz") => S.markdownToDoc(md, name);
  const schreiben = (md, p) => S.applyToMarkdown(md, p.doc, { ...OPT, mirror: p.mirror });

  // --- Eine gewoehnliche Notiz wird zur Karte ---
  const FREMD = "| a | b |\n|---|---|\n\n> Zitat\n\n@ki mach was\n\n" + ZAUN + "js\n# kein Ast\n- kein Punkt\n" + ZAUN + "\n";
  const notiz =
    "# Projekte\n\nEin Absatz unter Projekte.\n\n## Website\n- Punkt eins\n\t- Unterpunkt\n" +
    "- [[Andere Notiz|Mit Link]]\n\n### Tief\n\n# Zweiter Ast\n\n" + FREMD;
  const p1 = lesen(notiz);
  check("Notiz ohne Datenblock wird aus dem Text gebaut", p1.origin === "text" && p1.doc.sync === true, p1.origin);
  check("Dateiname ist die Wurzel, jede # ein Hauptast",
    shape(p1.doc) ===
      "Meine Notiz\n  Projekte\n    Ein Absatz unter Projekte.\n    Website\n      Punkt eins\n" +
      "        Unterpunkt\n      Mit Link\n      Tief\n  Zweiter Ast",
    JSON.stringify(shape(p1.doc)));
  check("Absatz und Punkt merken sich ihre Form",
    knoten(p1.doc, "Ein Absatz unter Projekte.").kind === "text" && knoten(p1.doc, "Punkt eins").kind === "bullet" &&
      !knoten(p1.doc, "Website").kind);
  check("[[Ziel|Name]] wird Verknuepfung + Text", knoten(p1.doc, "Mit Link").link === "Andere Notiz");
  check("Tabelle, Zitat, @ki und Code werden KEINE Blasen",
    !p1.doc.nodes.some((n) => /kein Ast|kein Punkt|Zitat|mach was|\|/.test(n.text)));

  const md1 = schreiben(notiz, p1);
  check("Erstes Schreiben: der Text der Notiz steht buchstabengleich da", md1.includes(notiz));
  check("Titelzeile kommt nach oben", eigen(md1).startsWith("\n# 🧠 Meine Notiz\n\n# Projekte"));
  check("Der verwaltete Bereich steht UNTER dem Text",
    md1.indexOf("%% mindmap-studio ⬇") > md1.indexOf(ZAUN + "js"));
  check("Der Mermaid-Block ist sofort da", /```mermaid\nmindmap\n  root\(\(Meine Notiz\)\)\n    Projekte/.test(md1));
  check("Der Datenblock merkt sich den Abgleich", md1.includes('"sync":true'));

  const p2 = lesen(md1);
  check("Wieder gelesen: nichts hat sich geaendert", p2.origin === "data" && p2.changed === false &&
    p2.doc.nodes.length === p1.doc.nodes.length);
  check("Zweites Schreiben aendert kein Zeichen", S.applyToMarkdown(md1, p2.doc, OPT) === md1);
  check("Lesen + Schreiben ohne Abbild legt nichts doppelt an",
    S.markdownToDoc(S.applyToMarkdown(notiz, lesen(notiz).doc, OPT), "Meine Notiz").doc.nodes.length === 9);

  // --- Notiz -> Karte ---
  knoten(p2.doc, "Website").color = "#123456";
  knoten(p2.doc, "Website").x = 777;
  const websiteId = knoten(p2.doc, "Website").id;
  const md2 = S.applyToMarkdown(md1, p2.doc, OPT);
  const getippt = md2
    .replace("# Zweiter Ast\n\n", "# Zweiter Ast\n\nNeuer Gedanke im Text.\n\n")
    .replace("## Website\n", "## Webseite neu\n")
    .replace("### Tief\n\n", "");
  const p3 = lesen(getippt);
  check("Neuer Absatz in der Notiz wird eine Blase am richtigen Ast",
    p3.changed === true && p3.added.length === 1 && vater(p3.doc, "Neuer Gedanke im Text.") === "Zweiter Ast");
  check("Umbenannte Ueberschrift bleibt DIESELBE Blase (Farbe, Platz, Kinder)", (() => {
    const w = knoten(p3.doc, "Webseite neu");
    return w && w.id === websiteId && w.color === "#123456" && w.x === 777 && vater(p3.doc, "Punkt eins") === "Webseite neu";
  })());
  check("Geloeschte Zeile loescht die Blase", !knoten(p3.doc, "Tief"));

  // --- Karte -> Notiz ---
  const LANG = "Dieser Satz ist deutlich laenger als sechzig Zeichen und gehoert deshalb als Absatz in die Notiz.";
  knoten(p3.doc, "Zweiter Ast").text = "Zweiter Ast (Karte)";
  M.addChild(p3.doc, knoten(p3.doc, "Projekte").id, "Aus der Karte", 0, 0);
  M.addChild(p3.doc, knoten(p3.doc, "Projekte").id, LANG, 0, 0);
  M.removeNode(p3.doc, knoten(p3.doc, "Unterpunkt").id);
  knoten(p3.doc, "Punkt eins").link = "Zielnotiz";
  const md4 = schreiben(getippt, p3);
  const t4 = eigen(md4);
  check("Umbenennen in der Karte schreibt genau diese Zeile neu", t4.includes("\n# Zweiter Ast (Karte)\n"));
  check("Neuer Ast aus der Karte wird Ueberschrift der passenden Stufe", t4.includes("\n## Aus der Karte\n"));
  check("Langes Blatt wird ein Absatz — und steht vor den Unterueberschriften",
    t4.includes("\n" + LANG + "\n") && t4.indexOf(LANG) < t4.indexOf("## Webseite neu"));
  check("Loeschen in der Karte nimmt die Zeile heraus", !t4.includes("Unterpunkt"));
  check("Verknuepfung aus der Karte steht als [[Ziel|Text]] da", t4.includes("- [[Zielnotiz|Punkt eins]]\n"));
  check("Fremde Bloecke bleiben buchstabengleich", t4.includes(FREMD));
  check("Der im Text getippte Absatz bleibt stehen", t4.includes("Neuer Gedanke im Text.\n\n"));
  const p4 = lesen(md4);
  check("Hin und zurueck: die Notiz ergibt wieder genau diese Karte",
    p4.changed === false && shape(p4.doc) === shape(p3.doc), JSON.stringify(shape(p4.doc)));
  check("Und Schreiben ist danach ein Fixpunkt", S.applyToMarkdown(md4, p4.doc, OPT) === md4);

  // --- Nie gesehenen Text nicht verlieren ---
  const alt = lesen(md1);
  const mitNeuem = md1.replace("# Zweiter Ast\n\n", "# Zweiter Ast\n\nDas kennt die Karte noch nicht.\n\n");
  const ueberschrieben = S.applyToMarkdown(mitNeuem, alt.doc, OPT);
  check("Schreiben mit altem Kartenstand laesst neuen Text stehen",
    ueberschrieben.includes("Das kennt die Karte noch nicht.") && !!knoten(alt.doc, "Das kennt die Karte noch nicht."));

  // --- Beide Seiten aendern gleichzeitig ---
  const beide = lesen(md1);
  knoten(beide.doc, "Tief").text = "Tiefer (Karte)";
  knoten(beide.doc, "Projekte").text = "Projekte (Karte)";
  const gleichzeitig = md1.replace("# Projekte\n", "# Projekte (Notiz)\n").replace("- Punkt eins\n", "- Punkt eins\n- Punkt zwei\n");
  S.pullMarkdown(gleichzeitig, beide.doc);
  check("Aendern beide dieselbe Zeile, gewinnt die Notiz", !!knoten(beide.doc, "Projekte (Notiz)"));
  check("Was nur die Karte geaendert hat, bleibt", !!knoten(beide.doc, "Tiefer (Karte)"));
  check("Was nur die Notiz geaendert hat, kommt dazu", vater(beide.doc, "Punkt zwei") === "Website");

  // --- Gelesen, aber noch nicht geschrieben: das Abbild haelt den Stand ---
  const spaet = lesen(md1);
  const umbenannt = md1.replace("### Tief\n", "### Tief A\n");
  const gezogen = S.pullMarkdown(umbenannt, spaet.doc);
  knoten(spaet.doc, "Tief A").text = "Tief B"; // danach in der Karte weiter umbenannt
  const nachher = S.applyToMarkdown(umbenannt, spaet.doc, { ...OPT, mirror: gezogen.mirror });
  check("Spaetere Aenderung in der Karte schlaegt den schon gelesenen Text", eigen(nachher).includes("### Tief B\n"));

  // --- Tippen: die Blase bleibt dieselbe, waehrend der Satz waechst ---
  let tipp = lesen(md1);
  let tippMd = md1;
  let tippId = null;
  let stabil = true;
  for (const stand of ["Ich", "Ich schreibe", "Ich schreibe gerade weiter"]) {
    const vor = tippId ? tipp.doc.nodes.find((n) => n.id === tippId).text : null;
    tippMd = vor
      ? tippMd.replace("\n" + vor + "\n", "\n" + stand + "\n")
      : tippMd.replace("# Zweiter Ast\n\n", "# Zweiter Ast\n\n" + stand + "\n\n");
    const r = S.pullMarkdown(tippMd, tipp.doc, tipp.mirror);
    tipp.mirror = r.mirror;
    const k = knoten(tipp.doc, stand);
    if (!k || (tippId && k.id !== tippId)) stabil = false;
    tippId = k?.id;
  }
  check("Beim Tippen entsteht EINE Blase, nicht drei", stabil && tipp.doc.nodes.length === 10, String(tipp.doc.nodes.length));

  // --- Verschieben in der Notiz ---
  const verschoben = md1
    .replace("## Website\n- Punkt eins\n\t- Unterpunkt\n- [[Andere Notiz|Mit Link]]\n\n### Tief\n\n", "")
    .replace("# Zweiter Ast\n\n", "# Zweiter Ast\n\n## Website\n- Punkt eins\n\t- Unterpunkt\n- [[Andere Notiz|Mit Link]]\n\n### Tief\n\n");
  const pv = lesen(verschoben);
  check("Abschnitt in der Notiz verschoben: dieselben Blasen, neuer Elternast",
    vater(pv.doc, "Website") === "Zweiter Ast" && pv.added.length === 0 &&
      knoten(pv.doc, "Website").id === knoten(lesen(md1).doc, "Website").id && vater(pv.doc, "Tief") === "Website");

  // --- Stufen des Nutzers bleiben, wo sie dasselbe bedeuten ---
  const sprung = "# A\n### Direkt tief\n# B\n";
  const ps = lesen(sprung);
  check("### direkt unter # ist ein Kind von #", vater(ps.doc, "Direkt tief") === "A");
  check("…und wird nicht zu ## umgeschrieben", schreiben(sprung, ps).includes("# A\n### Direkt tief\n# B\n"));

  // --- Verknuepfung und Einbettung ---
  const pl = lesen("# [[Ziel]]\n## ![[Website]]\n## Siehe [[Mitten|drin]] hier\n");
  check("[[Ziel]] allein: Text und Ziel", knoten(pl.doc, "Ziel")?.link === "Ziel");
  check("![[…]] markiert die Einbettung", knoten(pl.doc, "Website")?.embed === true && knoten(pl.doc, "Website").link === "Website");
  check("Link mitten im Satz: Text bleibt, Ziel wird erkannt",
    knoten(pl.doc, "Siehe [[Mitten|drin]] hier")?.link === "Mitten");
  const mdl = schreiben("# [[Ziel]]\n## ![[Website]]\n## Siehe [[Mitten|drin]] hier\n", pl);
  check("Die drei Zeilen kommen unveraendert zurueck",
    mdl.includes("# [[Ziel]]\n## ![[Website]]\n## Siehe [[Mitten|drin]] hier\n"));
  const pl2 = lesen(mdl.replace("# [[Ziel]]\n", "# Ziel\n"));
  check("Klammern in der Notiz entfernt -> Verknuepfung weg", knoten(pl2.doc, "Ziel") && !knoten(pl2.doc, "Ziel").link);

  // --- ![[Notiz]] allein in einer Zeile ist eine Blase (Bedienprobe 12.10.2026) ---
  const ALLEIN = "# Projekte\n\n[[Erste Notiz]]\n\n![[Eigene Website]]\n\n![[foto.png]]\n\n![Bild](x.jpg)\n\n- ![[Dritte|Name]]\n";
  const pe1 = lesen(ALLEIN);
  check("[[Notiz]] als eigene Zeile: Blase mit Verknuepfung",
    knoten(pe1.doc, "Erste Notiz")?.link === "Erste Notiz" && !knoten(pe1.doc, "Erste Notiz").embed);
  check("![[Notiz]] als eigene Zeile: Blase BLEIBT und ist eingebettet",
    knoten(pe1.doc, "Eigene Website")?.embed === true && knoten(pe1.doc, "Eigene Website").link === "Eigene Website" &&
      vater(pe1.doc, "Eigene Website") === "Projekte");
  check("![[…]] im Aufzaehlungspunkt ebenso", knoten(pe1.doc, "Name")?.embed === true && knoten(pe1.doc, "Name").link === "Dritte");
  check("Eingebettete Bilder werden weiterhin KEINE Blasen",
    !pe1.doc.nodes.some((n) => /foto|Bild|x\.jpg/.test(n.text + (n.link ?? ""))));
  check("Alle fuenf Zeilen kommen unveraendert zurueck", schreiben(ALLEIN, pe1).includes(ALLEIN));
  const pe2 = lesen(schreiben(ALLEIN, pe1).replace("\n[[Erste Notiz]]\n", "\n![[Erste Notiz]]\n"));
  check("Ein ! vor den Link gesetzt: dieselbe Blase, jetzt eingebettet — sie verschwindet nicht",
    knoten(pe2.doc, "Erste Notiz")?.embed === true && knoten(pe2.doc, "Erste Notiz").id === knoten(pe1.doc, "Erste Notiz").id &&
      pe2.added.length === 0);

  // --- Mermaid: ein Ast namens „MindMap Studio" darf den Block nicht sprengen ---
  const mm = M.emptyDoc("Projekte");
  for (const t of ["MindMap Studio", "mindmap", "Mindmaps sammeln", "%% Notiz", "Über MindMap Studio"])
    M.addChild(mm, M.rootNode(mm).id, t, 0, 0);
  const mmMd = render(mm);
  const mmAb = mmMd.indexOf(ZAUN + "mermaid\n") + ZAUN.length + 8;
  const mmBlock = mmMd.slice(mmAb, mmMd.indexOf("\n" + ZAUN, mmAb));
  check("Label, das mit dem Wort mindmap beginnt, wird verpackt",
    mmBlock.includes('    ("MindMap Studio")') && mmBlock.includes('    ("mindmap")') && mmBlock.includes('    ("%% Notiz")'),
    mmBlock);
  check("…aber nur dann (Mindmaps…, …MindMap… bleiben nackt)",
    mmBlock.includes("\n    Mindmaps sammeln") && mmBlock.includes("\n    Über MindMap Studio"));
  check("Der Block ist nach den Regeln des Lexers gueltig", mermaidProblems(mmBlock).length === 0,
    mermaidProblems(mmBlock).join(" / "));
  check("Und wird wieder richtig eingelesen",
    S.markdownToDoc(mmMd, "Projekte").doc.nodes.some((n) => n.text === "MindMap Studio"));

  // --- Notiz ganz ohne Rauten: ein Absatz ist, was bis zur naechsten Leerzeile reicht ---
  const OHNE = "Erste Zeile\nzweite Zeile desselben Absatzes\n\nNeuer Absatz\n\n\n\nNach mehreren Leerzeilen\n\n- Strich\n* Stern\n\n1. eins\n2. zwei\n";
  const po1 = lesen(OHNE, "Ohne Rauten");
  check("Zeilen ohne Leerzeile dazwischen sind EINE Blase",
    !!knoten(po1.doc, "Erste Zeile zweite Zeile desselben Absatzes"));
  check("Eine Leerzeile — oder mehrere — beginnt eine neue Blase",
    vater(po1.doc, "Neuer Absatz") === "Ohne Rauten" && vater(po1.doc, "Nach mehreren Leerzeilen") === "Ohne Rauten");
  check("Jeder Listenpunkt ist eine Blase: -, * und nummeriert",
    ["Strich", "Stern", "eins", "zwei"].every((t) => vater(po1.doc, t) === "Ohne Rauten"), shape(po1.doc));
  check("Die Notiz kommt buchstabengleich zurueck (auch die Nummern)", schreiben(OHNE, po1).includes(OHNE));

  // --- A: eine Liste DIREKT unter einer Textzeile haengt an dieser Zeile ---
  const LISTE = "# Haushalt\n\nEinkaufen\n- Milch\n- Eier\n\t- Bio\n\n- Müll rausbringen\n\nZweiter Absatz\n\n1. eins\n2. zwei\n";
  const pa1 = lesen(LISTE);
  check("Liste direkt unter der Zeile: Unterzweige dieser Zeile",
    vater(pa1.doc, "Milch") === "Einkaufen" && vater(pa1.doc, "Eier") === "Einkaufen" && vater(pa1.doc, "Bio") === "Eier");
  check("Eine Leerzeile beendet das: der naechste Punkt haengt wieder am Abschnitt",
    vater(pa1.doc, "Müll rausbringen") === "Haushalt" && vater(pa1.doc, "eins") === "Haushalt");
  check("Unveraendert geschrieben", schreiben(LISTE, pa1).includes(LISTE));
  M.addChild(pa1.doc, knoten(pa1.doc, "Zweiter Absatz").id, "Kind aus der Karte", 0, 0);
  const lose1 = M.addChild(pa1.doc, knoten(pa1.doc, "Haushalt").id, "Neuer Punkt daneben", 0, 0);
  lose1.kind = "bullet";
  const mdA = schreiben(LISTE, pa1);
  check("Kind eines Absatzes aus der Karte: steht als Punkt dicht darunter, der Absatz bleibt Absatz",
    eigen(mdA).includes("\nZweiter Absatz\n- Kind aus der Karte\n\n"), JSON.stringify(eigen(mdA)));
  const pa2 = lesen(mdA);
  check("…und wird genauso wieder gelesen",
    pa2.changed === false && vater(pa2.doc, "Kind aus der Karte") === "Zweiter Absatz" &&
      vater(pa2.doc, "Neuer Punkt daneben") === "Haushalt" && shape(pa2.doc) === shape(pa1.doc), shape(pa2.doc));
  M.removeNode(pa2.doc, knoten(pa2.doc, "Milch").id);
  M.removeNode(pa2.doc, knoten(pa2.doc, "Eier").id);
  const mdA2 = S.applyToMarkdown(mdA, pa2.doc, OPT);
  check("Liste eines Absatzes in der Karte geloescht: der Punkt dahinter rutscht nicht darunter",
    vater(lesen(mdA2).doc, "Müll rausbringen") === "Haushalt" && lesen(mdA2).changed === false);

  // --- B: Kaestchen ---
  const AUFG = "# Liste\n\n- [ ] offen\n- [x] erledigt\n- normal\n";
  const pb1 = lesen(AUFG);
  check("- [ ] und - [x] werden Blasen mit Kaestchen, ohne die Klammern im Text",
    knoten(pb1.doc, "offen")?.check === false && knoten(pb1.doc, "erledigt")?.check === true &&
      knoten(pb1.doc, "normal").check === undefined);
  check("Die Blase zeigt das Kaestchen",
    R.displayText(knoten(pb1.doc, "offen")) === "☐ offen" && R.displayText(knoten(pb1.doc, "erledigt")) === "☑ erledigt");
  knoten(pb1.doc, "offen").check = true; // in der Karte abgehakt
  const mdB = schreiben(AUFG, pb1);
  check("In der Karte abgehakt -> [x] in der Notiz, die anderen Zeilen unberuehrt",
    eigen(mdB).includes("- [x] offen\n- [x] erledigt\n- normal\n"));
  check("Mermaid-Block und Daten kennen den Stand",
    mdB.includes("☑ offen") && mdB.includes('"ck":1'));
  const pb2 = lesen(mdB.replace("- [x] erledigt\n", "- [ ] erledigt\n"));
  check("In der Notiz wieder geoeffnet -> dieselbe Blase, Kaestchen offen",
    pb2.changed === true && knoten(pb2.doc, "erledigt").check === false &&
      knoten(pb2.doc, "erledigt").id === knoten(pb1.doc, "erledigt").id);
  knoten(pb2.doc, "Liste").check = false; // eine Ueberschrift bekommt in der Karte ein Kaestchen
  const mdB2 = S.applyToMarkdown(mdB.replace("- [x] erledigt\n", "- [ ] erledigt\n"), pb2.doc, OPT);
  check("Kaestchen an einer Ueberschrift: sie wird ein Punkt (nur dort zeichnet Obsidian es)",
    eigen(mdB2).includes("- [ ] Liste\n\t- [x] offen\n") && lesen(mdB2).changed === false, JSON.stringify(eigen(mdB2)));

  // --- Lose Zweige ---
  const loseDoc2 = M.emptyDoc("Mit Losem");
  loseDoc2.sync = true;
  M.addChild(loseDoc2, M.rootNode(loseDoc2).id, "Fester Ast", 100, 0);
  loseDoc2.nodes.push({ id: "los1", text: "Einfall", parent: null, loose: true, x: 0, y: 300, order: 0 });
  const loseMd2 = render(loseDoc2);
  check("Lose Zweige stehen unter ihrer eigenen Ueberschrift",
    eigen(loseMd2).includes("# Fester Ast\n\n# 🌱 Loose branches\n\n## Einfall\n"));
  const pLose = lesen(loseMd2.replace("## Einfall\n", "## Einfall\n\n## Zweiter Einfall\n"), "Mit Losem");
  check("Die Sammel-Ueberschrift wird keine Blase", !knoten(pLose.doc, "🌱 Loose branches"));
  check("Neue Zeile darunter wird ein LOSER Zweig",
    knoten(pLose.doc, "Zweiter Einfall")?.loose === true && knoten(pLose.doc, "Zweiter Einfall").parent === null &&
      knoten(pLose.doc, "Einfall").id === "los1");
  // 1.32.4: an existing note keeps its German heading — read as loose, file unchanged on save.
  const deMd = loseMd2.split("🌱 Loose branches").join("🌱 Lose Zweige");
  const pDe = lesen(deMd, "Mit Losem");
  check("Alte Notiz mit „🌱 Lose Zweige“: keine Blase daraus, der Zweig bleibt lose",
    !knoten(pDe.doc, "🌱 Lose Zweige") && knoten(pDe.doc, "Einfall")?.loose === true && pDe.doc.nodes.length === loseDoc2.nodes.length);
  check("… Speichern behält das deutsche Wort, Datei byte-gleich", S.applyToMarkdown(deMd, pDe.doc, OPT) === deMd);
  // 1.32.4: numbered list items show their number (grey) — display only, the file does not change.
  const numMd = loseMd2.replace("## Einfall\n", "## Einfall\n\n1. CD\n2. Water\n");
  const pNum = lesen(numMd, "Mit Losem");
  check("Nummerierte Liste: die Blase kennt ihre Nummer (1., 2.)",
    knoten(pNum.doc, "CD")?.num === "1." && knoten(pNum.doc, "Water")?.num === "2." && knoten(pNum.doc, "Einfall")?.num === undefined);
  const numSaved = S.applyToMarkdown(numMd, pNum.doc, OPT);
  check("… die Nummer kommt nicht in den Datenblock, Notiz bleibt „1. CD“",
    !numSaved.includes('"num"') && numSaved.includes("\n1. CD\n2. Water\n"));
  // 1.33.0: main branches as ## (title the only #), flag "hs":2 — reading and writing keep the form.
  const h2Doc = M.emptyDoc("Zwei");
  h2Doc.sync = true;
  h2Doc.headStart = 2;
  const h2a = M.addChild(h2Doc, M.rootNode(h2Doc).id, "Ast A", 100, 0);
  M.addChild(h2Doc, h2a.id, "Unter A", 200, 0);
  const h2Md = render(h2Doc);
  const h2Back = lesen(h2Md, "Zwei");
  check("##-Form: Hauptast ##, Unterast ###, Datenblock merkt \"hs\":2",
    eigen(h2Md).includes("\n## Ast A\n") && eigen(h2Md).includes("\n### Unter A\n") && h2Md.includes('"hs":2') && h2Back.doc.headStart === 2);
  check("… zweimal speichern ändert nichts", S.applyToMarkdown(h2Md, h2Back.doc, OPT) === h2Md);

  // --- Abgleich an einer bestehenden Karte einschalten ---
  const altDoc = M.emptyDoc("Alte Karte");
  const astA = M.addChild(altDoc, M.rootNode(altDoc).id, "Ast A", 200, -50);
  astA.color = "#e8543f";
  const astB = M.addChild(altDoc, M.rootNode(altDoc).id, "Ast B", 200, 50);
  M.addChild(altDoc, astB.id, "Kind", 400, 50);
  const EIGEN = "Mein eigener Absatz.\n\n## Eigene Überschrift\n\n> 🤖 Antwort bleibt Zitat\n\n";
  const altMd = render(altDoc).replace("# 🧠 Alte Karte\n\n", "# 🧠 Alte Karte\n\n" + EIGEN);
  const pa = lesen(altMd, "Alte Karte");
  check("Bestehende Karte: ohne Schalter bleibt alles beim Alten",
    pa.origin === "data" && !pa.doc.sync && pa.doc.nodes.length === 4 &&
      S.applyToMarkdown(altMd, pa.doc, OPT) === altMd);
  pa.doc.sync = true;
  const ein = S.pullMarkdown(altMd, pa.doc);
  check("Einschalten: der eigene Text kommt als Blasen dazu", ein.added.length === 2 &&
    vater(pa.doc, "Eigene Überschrift") === "Alte Karte" && pa.doc.nodes.length === 6);
  check("Einschalten loescht nichts und verschiebt nichts",
    knoten(pa.doc, "Ast A").id === astA.id && knoten(pa.doc, "Ast A").color === "#e8543f" &&
      knoten(pa.doc, "Kind").x === 400 && vater(pa.doc, "Kind") === "Ast B");
  const einMd = S.applyToMarkdown(altMd, pa.doc, { ...OPT, mirror: ein.mirror });
  check("Der eigene Text bleibt buchstabengleich, die Aeste kommen dahinter",
    eigen(einMd).includes(EIGEN + "# Ast A\n\n# Ast B\n\n## Kind\n"), JSON.stringify(eigen(einMd)));
  check("Bereich steht danach am Ende", einMd.trimEnd().endsWith("%% mindmap-studio ⬆ %%"));
  const pe = lesen(einMd, "Alte Karte");
  check("Danach ist die Notiz im Gleichgewicht", pe.changed === false && pe.doc.nodes.length === 6 &&
    S.applyToMarkdown(einMd, pe.doc, OPT) === einMd);
  pe.doc.sync = undefined;
  const ausMd = S.applyToMarkdown(einMd, pe.doc, OPT);
  check("Ausschalten laesst den Text stehen", eigen(ausMd).includes("# Ast A\n\n# Ast B\n\n## Kind\n"));
  const wiederEin = lesen(ausMd, "Alte Karte");
  wiederEin.doc.sync = true;
  check("Wieder einschalten legt nichts doppelt an",
    S.pullMarkdown(ausMd, wiederEin.doc).added.length === 0 && wiederEin.doc.nodes.length === 6);

  // --- Text hinter dem Bereich rueckt nach vorn ---
  const dahinter = einMd.trimEnd() + "\n\nNachtrag unter der Karte.\n";
  const pd = lesen(dahinter, "Alte Karte");
  const dahinterMd = S.applyToMarkdown(dahinter, pd.doc, OPT);
  check("Text unter dem Bereich wird Blase und steht danach darueber",
    !!knoten(pd.doc, "Nachtrag unter der Karte.") &&
      dahinterMd.indexOf("Nachtrag unter der Karte.") < dahinterMd.indexOf("%% mindmap-studio ⬇") &&
      dahinterMd.trimEnd().endsWith("%% mindmap-studio ⬆ %%"));

  // --- Leerzeilen am Textende bleiben (dort wird gerade getippt) ---
  const offen = md1.replace("\n%% mindmap-studio ⬇", "\n\n\n%% mindmap-studio ⬇");
  const po = lesen(offen);
  knoten(po.doc, "Tief").color = "#000000";
  check("Leerzeilen vor dem Bereich werden nicht gekuerzt",
    S.applyToMarkdown(offen, po.doc, OPT).includes(ZAUN + "\n\n\n\n%% mindmap-studio ⬇"));

  // --- Neue Karte ---
  const neu = M.emptyDoc("Frisch");
  neu.sync = true;
  const neuMd = render(neu);
  check("Neue Karte: Titelzeile, Bereich, Abgleich an",
    neuMd.includes("\n# 🧠 Frisch\n\n%% mindmap-studio ⬇") && neuMd.includes('"sync":true'));
  const pn = lesen(neuMd.replace("# 🧠 Frisch\n\n", "# 🧠 Frisch\n\n# Erster Ast\n- Punkt\n\n"), "Frisch");
  check("In die neue Notiz getippt -> Aeste", vater(pn.doc, "Punkt") === "Erster Ast" && pn.added.length === 2);
  const pt = lesen(neuMd.replace("# 🧠 Frisch\n", "# 🧠 Umbenannt\n"), "Frisch");
  check("Titelzeile in der Notiz geaendert -> Kartentitel und Wurzel",
    pt.doc.title === "Umbenannt" && M.rootNode(pt.doc).text === "Umbenannt");

  // --- P1: Aufraeumen — Aeste ruecken, bis sich nichts mehr ueberdeckt ---
  const mass = (n) => ({ w: 40 + n.text.length * 7, h: 30 });
  const wirr = M.emptyDoc("Wirr");
  wirr.layout = "free";
  const wr = M.rootNode(wirr);
  const fern = M.addChild(wirr, wr.id, "Bleibt wo er ist", -400, -200);
  const leute = M.addChild(wirr, wr.id, "Leute", 150, 300);
  const pres = M.addChild(wirr, wr.id, "Presentation", 170, 320); // liegt fast auf dem anderen
  const namen = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => M.addChild(wirr, leute.id, "Name " + i, 300, 300 + (i % 2) * 5));
  const punkte = [0, 1, 2, 3, 4, 5].map((i) => M.addChild(wirr, pres.id, "Punkt " + i, 310, 320));
  const enkel = M.addChild(wirr, punkte[0].id, "Enkel", 315, 322);
  const vorherWirr = L.countOverlaps(wirr, mass);
  const auswahl = [leute, pres, ...namen, ...punkte, enkel].map((n) => n.id);
  const bewegt = L.tidyBranches(wirr, auswahl, mass);
  check("Aufraeumen: vorher lag vieles aufeinander, danach nichts mehr",
    vorherWirr > 10 && L.countOverlaps(wirr, mass) === 0 && bewegt > 10, vorherWirr + " -> " + L.countOverlaps(wirr, mass));
  check("Der Rest der Karte bleibt, wo er war", fern.x === -400 && fern.y === -200 && wr.x === 0 && wr.y === 0);
  check("Der erste Ast bleibt an seiner Stelle, der zweite rueckt weg",
    leute.x === 150 && leute.y === 300 && pres.x === 170 && pres.y !== 320, pres.x + "/" + pres.y);
  check("Unterzweige liegen zur Seite — in ihrer Reihenfolge untereinander",
    namen.every((n, i) => n.x > leute.x && (i === 0 || n.y > namen[i - 1].y)) && enkel.x > punkte[0].x);
  check("Ein zweites Aufraeumen bewegt nichts mehr", L.tidyBranches(wirr, auswahl, mass) === 0);
  // nur die Kinder gewaehlt (ihr Elternast nicht): sie werden einzeln geordnet
  namen.forEach((n) => { n.x = 300; n.y = 300; });
  L.tidyBranches(wirr, namen.map((n) => n.id), mass);
  check("Nur Unterzweige gewaehlt: auch sie liegen danach frei", L.countOverlaps(wirr, mass) === 0);

  // --- Auswahl anordnen: rechts, links, unten, Stern — nur dieser Ast, der Rest bleibt ---
  for (const [form, passt] of [
    ["right", (top, kids) => kids.every((k) => k.x > top.x)],
    ["left", (top, kids) => kids.every((k) => k.x < top.x)],
    ["down", (top, kids) => kids.every((k) => k.y > top.y)],
    ["radial", (top, kids) => {
      const r = kids.map((k) => Math.hypot(k.x - top.x, k.y - top.y));
      return Math.max(...r) - Math.min(...r) < 1;
    }],
  ]) {
    namen.forEach((n) => { n.x = 300; n.y = 300; });
    L.tidyBranches(wirr, [leute.id], mass, form);
    check("Auswahl als " + form + ": richtig gelegt, nichts ueberdeckt sich, der Rest bleibt",
      passt(leute, namen) && L.countOverlaps(wirr, mass) === 0 && fern.x === -400 && fern.y === -200,
      L.countOverlaps(wirr, mass) + " Ueberdeckungen");
  }

  // --- Kommt ein ganzer Ast auf einmal, liegt er gleich ordentlich ---
  const ganz = M.emptyDoc("Mit Neuem");
  ganz.layout = "free";
  M.addChild(ganz, M.rootNode(ganz).id, "Schon da", 250, 0);
  M.addChild(ganz, ganz.nodes[1].id, "Kind von schon da", 450, 0);
  const neuAst = M.addChild(ganz, M.rootNode(ganz).id, "Eingebettet", 0, 0);
  const neuKids = [0, 1, 2, 3, 4].map((i) => M.addChild(ganz, neuAst.id, "Zweig " + i, 0, 0));
  const neuEnkel = M.addChild(ganz, neuKids[2].id, "Unterzweig", 0, 0);
  L.placeNew(ganz, [neuAst, ...neuKids, neuEnkel].map((n) => n.id), mass);
  check("Neuer Ast samt Unterzweigen: nichts liegt aufeinander", L.countOverlaps(ganz, mass) === 0,
    String(L.countOverlaps(ganz, mass)));
  check("Der neue Hauptast bekommt seine Farbe", !!neuAst.color);

  // --- Zufall: beide Seiten aendern, nichts geht verloren, alles kommt zur Ruhe ---
  let saat = 20261011;
  const zufall = (n) => {
    saat = (saat * 1103515245 + 12345) & 0x7fffffff;
    return saat % n;
  };
  const WORTE = ["Idee", "Plan", "Musik", "Film", "Website", "Schlaf", "Notiz", "Karte", "Ast", "Text"];
  let nr = 0;
  const wort = () => WORTE[zufall(WORTE.length)] + " " + ++nr;
  const FREMDES = ["> Zitat " , "| t | " , "@ki frage ", "![[Bild.png]] ", "---"];
  let fehler = "";
  for (let lauf = 0; lauf < 300 && !fehler; lauf++) {
    let p = { doc: M.emptyDoc("Zufall"), mirror: undefined };
    p.doc.sync = true;
    let md = render(p.doc);
    const fremdeZeilen = [];
    for (let schritt = 0; schritt < 6 && !fehler; schritt++) {
      // 1. In der Notiz schreiben
      const zeilen = eigen(md).split("\n");
      for (let k = 0; k < 1 + zufall(3); k++) {
        const wo = 2 + zufall(Math.max(1, zeilen.length - 2));
        const art = zufall(10);
        if (art < 3) zeilen.splice(wo, 0, "#".repeat(1 + zufall(4)) + " " + wort());
        else if (art < 5) zeilen.splice(wo, 0, "", wort() + " als Absatz", "");
        else if (art < 7) zeilen.splice(wo, 0, "\t".repeat(zufall(3)) + "- " + wort());
        else if (art < 8) {
          const f = FREMDES[zufall(FREMDES.length)] + (FREMDES.indexOf("---") === -1 ? "" : "") + ++nr;
          const zeile = f.startsWith("---") ? "---" : f;
          if (zeile !== "---") fremdeZeilen.push(zeile);
          zeilen.splice(wo, 0, "", zeile, "");
        } else if (art < 9 && /^(#+ |\t*- )?[A-Z]/.test(zeilen[wo] ?? "") && !zeilen[wo].includes("🧠"))
          zeilen[wo] = zeilen[wo].replace(/\d+/, (z) => z + "x");
        else if (/^(#+ |\t*- )[A-Z]/.test(zeilen[wo] ?? "") && !zeilen[wo].includes("🧠")) zeilen.splice(wo, 1);
      }
      const kopf = md.slice(0, md.indexOf("\n---\n") + 5);
      const fuss = md.slice(md.indexOf("%% mindmap-studio ⬇"));
      const getippt2 = kopf + zeilen.join("\n") + fuss;
      const r = S.pullMarkdown(getippt2, p.doc, undefined);
      // 2. In der Karte zeichnen
      const andere = p.doc.nodes.filter((n) => n.parent !== null);
      const ziel = p.doc.nodes[zufall(p.doc.nodes.length)];
      const zug = zufall(4);
      if (zug === 0) M.addChild(p.doc, ziel.id, wort(), 0, 0);
      else if (zug === 1 && andere.length) andere[zufall(andere.length)].text = wort();
      else if (zug === 2 && andere.length) M.removeNode(p.doc, andere[zufall(andere.length)].id);
      else if (andere.length) M.reparent(p.doc, andere[zufall(andere.length)].id, ziel.id);
      M.sanitize(p.doc);
      // 3. Schreiben
      md = S.applyToMarkdown(getippt2, p.doc, { ...OPT, mirror: r.mirror });
      const wieder = S.markdownToDoc(md, "Zufall");
      const text = eigen(md);
      if (wieder.changed) fehler = "Lauf " + lauf + "/" + schritt + ": Notiz und Karte passen nach dem Schreiben nicht zusammen";
      else if (shape(wieder.doc) !== shape(p.doc)) fehler = "Lauf " + lauf + "/" + schritt + ": Karte aus der Datei weicht ab";
      else if (S.applyToMarkdown(md, wieder.doc, OPT) !== md) fehler = "Lauf " + lauf + "/" + schritt + ": Schreiben ist kein Fixpunkt";
      else if (fremdeZeilen.some((z) => !text.includes(z + "\n"))) fehler = "Lauf " + lauf + "/" + schritt + ": fremde Zeile verloren";
      // (Leerraum angleichen: ein Punkt mit Folgezeile ist EINE Blase ueber zwei Zeilen.)
      else if (p.doc.nodes.some((n) => n.parent !== null && n.text && !text.replace(/\s+/g, " ").includes(n.text)))
        fehler = "Lauf " + lauf + "/" + schritt + ": Blase steht nicht in der Notiz";
      p = { doc: wieder.doc, mirror: undefined };
    }
  }
  check("300 Zufallslaeufe: beide Seiten aendern, nichts geht verloren", !fehler, fehler);

  // --- Probelauf auf Kopien der echten Karten im Vault (nur lesen) ---
  const vault = path.resolve(root, "..", "..", "..");
  const echte = [];
  const sammle = (dir, tiefe) => {
    if (tiefe > 6) return;
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      // Sicherungen sind keine Karten: dort liegen auch kaputte Zwischenstaende (20.10.2026).
      if (e.name.startsWith(".") || e.name === "node_modules" || e.name === "Backups") continue;
      const voll = path.join(dir, e.name);
      if (e.isDirectory()) sammle(voll, tiefe + 1);
      else if (e.name.endsWith(".md")) {
        const md = fs.readFileSync(voll, "utf8");
        if (/\n%%\r?\nmindmap-studio:v1\r?\n\{"v":1/.test(md)) echte.push([path.relative(vault, voll), md]);
      }
    }
  };
  if (fs.existsSync(path.join(vault, "MindMaps"))) sammle(vault, 0);
  if (echte.length) {
    const probleme = [];
    let knotenGesamt = 0;
    for (const [name, md] of echte) {
      const p = S.markdownToDoc(md, path.basename(name, ".md"));
      if (p.origin !== "data" || p.doc.sync) continue;
      knotenGesamt += p.doc.nodes.length;
      const vorher = new Map(p.doc.nodes.map((n) => [n.id, JSON.stringify([n.text, n.x, n.y, n.color, n.shape, n.icon, n.note, n.link])]));
      const textVorher = S.applyToMarkdown(md, p.doc, OPT);
      const eigeneZeilen = (textVorher.slice(0, textVorher.indexOf("%% mindmap-studio ⬇")) +
        textVorher.slice(textVorher.indexOf("%% mindmap-studio ⬆ %%") + 22))
        .split("\n").map((z) => z.trim()).filter((z) => z && !/^(---|typ:|tags:|- mindmap|erstellt:|aktualisiert:|mindmap-studio:)/.test(z));
      p.doc.sync = true;
      const r = S.pullMarkdown(textVorher, p.doc);
      const nach = S.applyToMarkdown(textVorher, p.doc, { ...OPT, mirror: r.mirror });
      const p2b = S.markdownToDoc(nach, path.basename(name, ".md"));
      const bad =
        [...vorher].some(([id, v]) => {
          const n = p.doc.nodes.find((x) => x.id === id);
          return !n || JSON.stringify([n.text, n.x, n.y, n.color, n.shape, n.icon, n.note, n.link]) !== v;
        }) ? "Blase veraendert oder weg"
        : eigeneZeilen.some((z) => !z.startsWith("# 🧠") && !nach.includes(z)) ? "eigene Zeile fehlt"
        : p2b.changed ? "nicht im Gleichgewicht"
        : p2b.doc.nodes.length !== p.doc.nodes.length ? "Knotenzahl weicht ab"
        : S.applyToMarkdown(nach, p2b.doc, OPT) !== nach ? "kein Fixpunkt"
        : "";
      if (bad) probleme.push(name + ": " + bad);
    }
    check("Probelauf: Abgleich an allen " + echte.length + " echten Karten einschalten (" + knotenGesamt + " Blasen) — nichts geht verloren",
      probleme.length === 0, probleme.slice(0, 4).join(" | "));
  } else {
    console.log("  (übersprungen — keine echten Karten gefunden)");
  }
}

/* ================================================================= */
section("31 · Eingebettete Notizen: ![[…]] fuehrt die Aeste der anderen Karte mit (embed)");

{
  const embedFile = path.join(os.tmpdir(), "mms-selftest-embed-" + process.pid + ".mjs");
  await esbuild.build({
    entryPoints: [path.join(root, "src", "embed.ts")],
    bundle: true,
    format: "esm",
    platform: "node",
    target: "es2020",
    outfile: embedFile,
    logLevel: "warning",
  });
  const E = await import("file://" + embedFile);
  fs.rmSync(embedFile, { force: true });

  const kn = (doc, text) => doc.nodes.find((n) => n.text === text);
  const kinder = (doc, text) => M.childrenOf(doc, kn(doc, text).id).map((n) => n.text).join(", ");
  const ast = (doc, eltern, text) => M.addChild(doc, kn(doc, eltern).id, text, 0, 0);

  // Wie im Auftrag: „Alle App Projekte" bettet „Website" ein.
  const dort = M.emptyDoc("Eigene Website");
  for (const t of ["Musik", "Film", "IT"]) ast(dort, "Eigene Website", t);
  ast(dort, "IT", "MindMap Studio");
  kn(dort, "Musik").x = 555;
  const hier = M.emptyDoc("Alle App Projekte");
  const w = ast(hier, "Alle App Projekte", "WEBSITE");
  w.link = "Website";
  w.embed = true;
  ast(hier, "WEBSITE", "Presentation");
  ast(hier, "WEBSITE", "Meinen Bekannten LEUTEN teilen");
  ast(hier, "Meinen Bekannten LEUTEN teilen", "Christoph");
  ast(hier, "Meinen Bekannten LEUTEN teilen", "Eva");
  ast(hier, "WEBSITE", "IT"); // gibt es auf beiden Seiten
  kn(hier, "Presentation").color = "#d63bad";

  // --- Erstes Mal: zusammenlegen ---
  const geholt = E.pullEmbed(hier, w, dort);
  check("Einbetten holt die Aeste von dort unter die Blase",
    kinder(hier, "WEBSITE") === "Musik, Film, IT, Presentation, Meinen Bekannten LEUTEN teilen" &&
      kinder(hier, "IT") === "MindMap Studio", kinder(hier, "WEBSITE"));
  check("Gleichnamiger Ast wird EINER, nicht zwei",
    hier.nodes.filter((n) => n.text === "IT").length === 1 && geholt.added.length === 3, String(geholt.added.length));
  const gebracht = E.pushEmbed(hier, w, dort);
  check("…und bringt die eigenen Aeste nach dort (samt Unteraesten)",
    kinder(dort, "Eigene Website") === "Musik, Film, IT, Presentation, Meinen Bekannten LEUTEN teilen" &&
      kinder(dort, "Meinen Bekannten LEUTEN teilen") === "Christoph, Eva" && gebracht.added.length === 4,
    kinder(dort, "Eigene Website"));
  check("Nichts ging verloren, jede Kopie kennt ihr Gegenstueck",
    M.descendantsOf(hier, w.id).every((n) => n.src && dort.nodes.some((t) => t.id === n.src)) &&
      hier.nodes.length === 10 && dort.nodes.length === 9, hier.nodes.length + "/" + dort.nodes.length);
  check("Platz bleibt Sache jeder Karte; eigene Farben bleiben, ein Gast traegt die Farbe seiner Herkunft",
    kn(dort, "Musik").x === 555 && kn(hier, "Presentation").color === "#d63bad" &&
      kn(dort, "Presentation").color === M.colorOf(hier, kn(hier, "Meinen Bekannten LEUTEN teilen")));
  let stand = E.embedSnap(dort);
  check("Zweiter Abgleich aendert nichts",
    !E.pullEmbed(hier, w, dort, stand).changed && !E.pushEmbed(hier, w, dort).changed);

  // --- Dort geaendert -> kommt her ---
  const musikId = kn(hier, "Musik").id;
  kn(dort, "Musik").text = "Musik & Ton";
  ast(dort, "Eigene Website", "Foto");
  M.removeNode(dort, kn(dort, "Film").id);
  const r3 = E.pullEmbed(hier, w, dort, stand);
  check("Dort umbenannt, neu, geloescht -> hier ebenso (dieselbe Blase bleibt)",
    r3.changed && kn(hier, "Musik & Ton")?.id === musikId && !!kn(hier, "Foto") && !kn(hier, "Film") &&
      kn(hier, "Foto").parent === w.id);
  E.pushEmbed(hier, w, dort);
  stand = E.embedSnap(dort);

  // --- Hier geaendert -> geht hin ---
  kn(hier, "IT").text = "IT & KI";
  ast(hier, "Meinen Bekannten LEUTEN teilen", "Robert");
  M.removeNode(hier, kn(hier, "Presentation").id);
  const itDort = kn(dort, "IT").id;
  const r4 = E.pushEmbed(hier, w, dort);
  check("Hier umbenannt, neu, geloescht -> dort ebenso",
    r4.changed && kn(dort, "IT & KI")?.id === itDort && !kn(dort, "Presentation") &&
      kinder(dort, "Meinen Bekannten LEUTEN teilen") === "Christoph, Eva, Robert");
  stand = E.embedSnap(dort);

  // --- Beide Seiten zugleich ---
  kn(hier, "Eva").text = "Eva M."; // hier, noch nicht geschrieben
  M.removeNode(hier, kn(hier, "Christoph").id); // hier geloescht
  ast(dort, "Eigene Website", "Philosophie"); // dort neu
  E.pullEmbed(hier, w, dort, stand);
  check("Was dort neu ist, kommt — was hier gerade geaendert wurde, bleibt",
    !!kn(hier, "Philosophie") && !!kn(hier, "Eva M.") && !kn(hier, "Eva") && !kn(hier, "Christoph"));
  E.pushEmbed(hier, w, dort);
  check("…und geht danach nach dort", !!kn(dort, "Eva M.") && !kn(dort, "Christoph") && !!kn(dort, "Philosophie"));

  // --- Nur EINE Ebene: was dort eingebettet ist, ist hier eine Verknuepfung ---
  const v = ast(dort, "Eigene Website", "Dritte Karte");
  v.link = "Dritte";
  v.embed = true;
  const kopie = ast(dort, "Dritte Karte", "Kommt aus der dritten");
  kopie.src = "fremd-1";
  E.pullEmbed(hier, w, dort, E.embedSnap(M.emptyDoc("leer")));
  check("Eingebettetes von dort erscheint als Verknuepfung, ohne dessen Kopien",
    kn(hier, "Dritte Karte")?.link === "Dritte" && !kn(hier, "Dritte Karte").embed && !kn(hier, "Kommt aus der dritten"));
  E.pushEmbed(hier, w, dort);
  check("Schreiben nach dort laesst dessen eigene Einbettung in Ruhe",
    kn(dort, "Dritte Karte").embed === true && !!kn(dort, "Kommt aus der dritten"));

  // --- Im Text der Notiz steht nur die Einbettung selbst ---
  hier.sync = true;
  const hierMd = render(hier);
  const hierText = hierMd.slice(0, hierMd.indexOf("%% mindmap-studio ⬇"));
  check("Die Blase steht als ![[Ziel|Text]] im Text", hierText.includes("\n# ![[Website|WEBSITE]]\n"));
  check("Die mitgefuehrten Aeste stehen als Text darunter — beide Notizen zeigen dieselben Aeste",
    hierText.includes("# ![[Website|WEBSITE]]\n\n## Musik & Ton\n") && hierText.includes("\n### Eva M.\n"),
    JSON.stringify(hierText.slice(hierText.indexOf("# ![["), hierText.indexOf("# ![[") + 200)));
  check("…und in Mermaid-Block und Daten", hierMd.includes("Musik & Ton") && hierMd.includes('"sr":"'));
  const geloescht = S.markdownToDoc(hierMd.replace("## Foto\n\n", ""), "Alle App Projekte");
  check("Zeile einer Kopie in DIESER Notiz geloescht -> Blase weg (geht beim Abgleich auch dort weg)",
    geloescht.changed === true && !geloescht.doc.nodes.some((n) => n.text === "Foto"));
  const hierWieder = S.markdownToDoc(hierMd, "Alle App Projekte");
  check("Wieder gelesen: Einbettung und Kopien sind noch da",
    hierWieder.changed === false && hierWieder.doc.nodes.length === hier.nodes.length &&
      hierWieder.doc.nodes.find((n) => n.text === "WEBSITE").embed === true &&
      hierWieder.doc.nodes.find((n) => n.text === "Eva M.").src === kn(hier, "Eva M.").src);
  const getippt = S.markdownToDoc(hierMd.replace("# ![[Website|WEBSITE]]\n", "# ![[Website|WEBSITE]]\n## Unter der Einbettung getippt\n"), "Alle App Projekte");
  const neuer = getippt.doc.nodes.find((n) => n.text === "Unter der Einbettung getippt");
  check("Im Text unter die Einbettung getippt -> Ast dieser Blase, geht beim naechsten Abgleich nach dort",
    neuer && neuer.parent === getippt.doc.nodes.find((n) => n.text === "WEBSITE").id && !neuer.src);

  // --- P2: ein Absatz bleibt ueber die Einbettung hinweg ein Absatz ---
  const klein = ast(dort, "Musik & Ton", "kleiner Text unter der Ueberschrift");
  klein.kind = "text";
  E.pullEmbed(hier, w, dort, E.embedSnap(M.emptyDoc("leer")));
  check("Absatz von dort kommt hier als Absatz an, nicht als Ueberschrift",
    kn(hier, "kleiner Text unter der Ueberschrift")?.kind === "text");
  const hin = ast(hier, "IT & KI", "Notiz von hier");
  hin.kind = "text";
  E.pushEmbed(hier, w, dort);
  check("…und ein Absatz von hier geht als Absatz nach dort", kn(dort, "Notiz von hier")?.kind === "text");
  const beideTexte = render(hier);
  check("Im Text steht er ohne Raute unter seiner Ueberschrift",
    /\n#+ Musik & Ton\n\nkleiner Text unter der Ueberschrift\n/.test(beideTexte), "");

  // --- Einbettung loesen = rueckgaengig: jede Karte behaelt, was aus ihr stammt (13.10.2026) ---
  const sortiert = (doc, text) => kinder(doc, text).split(", ").sort().join(", ");
  const zh = M.emptyDoc("Wirt");
  const zw = ast(zh, "Wirt", "Blase");
  zw.link = "Ziel"; zw.embed = true;
  ast(zh, "Blase", "Eigen A"); ast(zh, "Eigen A", "eigen a1"); ast(zh, "Blase", "Beides");
  const zt = M.emptyDoc("Ziel");
  ast(zt, "Ziel", "Dort B"); ast(zt, "Dort B", "dort b1"); ast(zt, "Ziel", "Dort C"); ast(zt, "Ziel", "Beides");
  E.pullEmbed(zh, zw, zt); E.pushEmbed(zh, zw, zt);
  check("Herkunft wird gemerkt: was von dort kam, ist hier Gast — und umgekehrt",
    kn(zh, "Dort B").guest === true && kn(zh, "dort b1").guest === true && !kn(zh, "Eigen A").guest &&
      kn(zt, "Eigen A").guest === true && !kn(zt, "Dort B").guest && !kn(zh, "Beides").guest && !kn(zt, "Beides").guest);
  // waehrend der Einbettung: hier etwas unter einen Gast-Ast, dort etwas unter einen Ast von hier
  ast(zh, "Dort B", "Hier unter Gast"); E.pushEmbed(zh, zw, zt);
  ast(zt, "Eigen A", "Dort unter Gast"); E.pullEmbed(zh, zw, zt, E.embedSnap(M.emptyDoc("leer")));
  const alleTexte = new Set([...zh.nodes, ...zt.nodes].map((n) => n.text));
  const dortGeaendert = E.releaseEmbed(zh, zw, zt);
  check("Loesen: hier sind die Aeste von dort wieder weg, die eigenen bleiben",
    sortiert(zh, "Blase") === "Beides, Eigen A, Hier unter Gast" && kinder(zh, "Eigen A") === "eigen a1" &&
      !kn(zh, "Dort B") && !kn(zh, "Dort C") && !kn(zh, "Dort unter Gast") && !zw.embed, kinder(zh, "Blase"));
  check("…und dort sind die Aeste von hier wieder weg, die eigenen bleiben",
    dortGeaendert && sortiert(zt, "Ziel") === "Beides, Dort B, Dort C, Dort unter Gast" && kinder(zt, "Dort B") === "dort b1" &&
      !kn(zt, "Eigen A") && !kn(zt, "Hier unter Gast"), kinder(zt, "Ziel"));
  check("Nichts ging verloren: jeder Ast steht noch in seiner eigenen Karte",
    [...alleTexte].every((t) => zh.nodes.some((n) => n.text === t) || zt.nodes.some((n) => n.text === t)));
  check("Danach traegt hier nichts mehr einen Verweis nach dort",
    zh.nodes.every((n) => !n.src && !n.guest));
  // Rueckgaengig nach dem Loesen: Eigenes mit altem Verweis darf beim Holen NICHT geloescht werden
  const zr = M.emptyDoc("Wirt2"); const zrw = ast(zr, "Wirt2", "Blase"); zrw.embed = true;
  const eig = ast(zr, "Blase", "Eigen mit altem Verweis"); eig.src = "gibt-es-dort-nicht";
  const gast = ast(zr, "Blase", "Gast ohne Gegenstueck"); gast.src = "auch-weg"; gast.guest = true;
  E.pullEmbed(zr, zrw, M.emptyDoc("Ziel2"));
  check("Ohne Stand: Eigenes bleibt (und geht wieder hinueber), ein Gast ohne Gegenstueck faellt weg",
    !!kn(zr, "Eigen mit altem Verweis") && !kn(zr, "Eigen mit altem Verweis").src && !kn(zr, "Gast ohne Gegenstueck"));
  const rund = S.markdownToDoc(render(zh.nodes.length ? Object.assign(M.emptyDoc("g"), { nodes: [M.rootNode(M.emptyDoc("g"))] }) : zh), "g");
  const mitGast = M.emptyDoc("Gast im Datenblock"); const mg = ast(mitGast, "Gast im Datenblock", "von dort"); mg.guest = true; mg.src = "x1";
  check("Die Herkunft uebersteht Speichern und Laden",
    S.markdownToDoc(render(mitGast), "x").doc.nodes.find((n) => n.text === "von dort").guest === true && !!rund);

  // --- Die eingebettete Karte entscheidet selbst, ob sie die Aeste von dort zeigt (13.10.2026) ---
  const nh = M.emptyDoc("Wirt3"); const nw = ast(nh, "Wirt3", "Blase"); nw.link = "Ziel3"; nw.embed = true;
  ast(nh, "Blase", "Von hier"); ast(nh, "Von hier", "von hier 1");
  const nt = M.emptyDoc("Ziel3"); ast(nt, "Ziel3", "Von dort"); ast(nt, "Von dort", "von dort 1");
  E.pullEmbed(nh, nw, nt); E.pushEmbed(nh, nw, nt);
  ast(nt, "Von hier", "Dort unter Gast angelegt");
  let nstand = E.embedSnap(nt);
  // dort: Haken weg
  nt.noGuests = true;
  const raus = E.dropGuests(nt);
  check("Haken dort weg: die Aeste von hier verschwinden DORT, Eigenes rueckt hinauf",
    raus === 2 && !kn(nt, "Von hier") && !kn(nt, "von hier 1") && sortiert(nt, "Ziel3") === "Dort unter Gast angelegt, Von dort",
    raus + " | " + sortiert(nt, "Ziel3"));
  E.pullEmbed(nh, nw, nt, nstand);
  check("…HIER bleibt alles: die eigenen Aeste und die von dort",
    !!kn(nh, "Von hier") && !!kn(nh, "von hier 1") && !!kn(nh, "Von dort") && !!kn(nh, "von dort 1") && !kn(nh, "Von hier").src,
    sortiert(nh, "Blase"));
  const nr = E.pushEmbed(nh, nw, nt);
  check("…und es geht nichts Neues mehr nach dort", nr.added.length === 0 && !kn(nt, "Von hier") && E.hasUnpushed(nh, nw));
  kn(nt, "Von dort").text = "Von dort (neu)"; E.pullEmbed(nh, nw, nt, nstand);
  check("Was dort geaendert wird, kommt hier weiter an", !!kn(nh, "Von dort (neu)"));
  // dort: Haken wieder an
  nt.noGuests = undefined; E.pushEmbed(nh, nw, nt);
  check("Haken dort wieder an: die Aeste von hier sind zurueck — als Gaeste",
    kn(nt, "Von hier")?.guest === true && !!kn(nt, "von hier 1") && !E.hasUnpushed(nh, nw));
  nt.hosts = ["Wirt3"]; nt.noGuests = true;
  const nzurueck = S.markdownToDoc(render(nt), "Ziel3").doc;
  check("Wer einbettet und das Haekchen ueberstehen Speichern und Laden",
    nzurueck.hosts?.join() === "Wirt3" && nzurueck.noGuests === true);

  // --- Jede Seite schaltet nur, was SIE zeigt (13.10.2026) ---
  const jh = M.emptyDoc("Wirt4"); const jw = ast(jh, "Wirt4", "Blase"); jw.link = "Ziel4"; jw.embed = jw.share = true;
  ast(jh, "Blase", "Von hier"); ast(jh, "Von hier", "von hier 1");
  const jt = M.emptyDoc("Ziel4"); ast(jt, "Ziel4", "Dort eins"); ast(jt, "Ziel4", "Dort zwei"); ast(jt, "Dort eins", "dort 1a");
  E.pullEmbed(jh, jw, jt); E.pushEmbed(jh, jw, jt);
  E.hideEmbed(jh, jw); // Haken an der Blase weg
  check("Haken hier weg: die Aeste von dort verschwinden HIER, die eigenen bleiben verbunden",
    kinder(jh, "Blase") === "Von hier" && !!kn(jh, "Von hier").src && !jw.embed && jw.share === true, kinder(jh, "Blase"));
  check("…DORT bleibt alles, auch die Aeste von hier",
    sortiert(jt, "Ziel4") === "Dort eins, Dort zwei, Von hier" && kn(jt, "Von hier").guest === true);
  kn(jh, "Von hier").text = "Von hier (geaendert)"; ast(jh, "Blase", "Neu von hier");
  const reihenfolge = kinder(jt, "Ziel4").split(", ").filter((x) => x.startsWith("Dort")).join();
  E.pushEmbed(jh, jw, jt);
  check("Was hier geaendert wird, kommt dort weiter an — und die Aeste von dort werden NICHT geloescht",
    !!kn(jt, "Von hier (geaendert)") && kn(jt, "Neu von hier")?.guest === true && !!kn(jt, "Dort eins") && !!kn(jt, "dort 1a") && !!kn(jt, "Dort zwei") &&
      kinder(jt, "Ziel4").split(", ").filter((x) => x.startsWith("Dort")).join() === reihenfolge, kinder(jt, "Ziel4"));
  M.removeNode(jh, kn(jh, "Neu von hier").id); E.pushEmbed(jh, jw, jt);
  check("Hier geloescht: der Gast dort faellt weg, sonst nichts", !kn(jt, "Neu von hier") && jt.nodes.length === 6, String(jt.nodes.length));
  jw.embed = true; E.pullEmbed(jh, jw, jt); // Haken wieder an: frisch holen
  check("Haken hier wieder an: die Aeste von dort sind zurueck",
    sortiert(jh, "Blase") === "Dort eins, Dort zwei, Von hier (geaendert)" && kn(jh, "Dort eins").guest === true);
  const mitRing = M.emptyDoc("Ring"); const rg = ast(mitRing, "Ring", "zu Gast"); rg.guest = true; rg.src = "q"; const bl = ast(mitRing, "Ring", "Blase"); bl.share = true; bl.link = "Z";
  const ringZurueck = S.markdownToDoc(render(mitRing), "Ring").doc;
  check("Angeboten (share) uebersteht Speichern und Laden", ringZurueck.nodes.find((n) => n.text === "Blase").share === true);

  // --- EINE Farbe je Einbettung: die meistbenutzte der Herkunftskarte (13.10.2026) ---
  const fh = M.emptyDoc("Wirt5"); const fw = ast(fh, "Wirt5", "Blase"); fw.link = "Ziel5"; fw.embed = fw.share = true; fw.color = "#d63bad";
  ast(fh, "Blase", "Hier 1"); ast(fh, "Blase", "Hier 2"); ast(fh, "Hier 1", "hier 1a");
  const ft = M.emptyDoc("Ziel5");
  const rot = ast(ft, "Ziel5", "Rot"); rot.color = "#e8543f";
  const gruen = ast(ft, "Ziel5", "Gruen"); gruen.color = "#7bc043";
  ast(ft, "Gruen", "gruen a"); ast(ft, "Gruen", "gruen b"); ast(ft, "Rot", "rot a");
  E.pullEmbed(fh, fw, ft); E.pushEmbed(fh, fw, ft);
  const farbenHier = new Set(["Rot", "rot a", "Gruen", "gruen a", "gruen b"].map((t) => M.colorOf(fh, kn(fh, t))));
  check("Aeste von dort haben HIER eine einzige Farbe: die dort meistbenutzte (gruen, 3 von 5)",
    farbenHier.size === 1 && farbenHier.has("#7bc043"), [...farbenHier].join());
  const farbenDort = new Set(["Hier 1", "Hier 2", "hier 1a"].map((t) => M.colorOf(ft, kn(ft, t))));
  check("Aeste von hier haben DORT eine einzige Farbe: die der einbettenden Blase",
    farbenDort.size === 1 && farbenDort.has("#d63bad"), [...farbenDort].join());
  check("Die eigenen Aeste behalten ihre Farben",
    M.colorOf(ft, kn(ft, "Rot")) === "#e8543f" && M.colorOf(fh, kn(fh, "Hier 1")) === "#d63bad");
  kn(ft, "Gruen").color = "#3aa0e6"; // dort umgefaerbt: jetzt ist blau die meistbenutzte
  const umgefaerbt = E.pullEmbed(fh, fw, ft, E.embedSnap(ft));
  check("Wird dort umgefaerbt, folgt die Farbe hier",
    umgefaerbt.changed && M.colorOf(fh, kn(fh, "Rot")) === "#3aa0e6" && M.colorOf(fh, kn(fh, "gruen b")) === "#3aa0e6");
  check("Zweiter Abgleich aendert an den Farben nichts mehr",
    !E.pullEmbed(fh, fw, ft, E.embedSnap(ft)).changed && !E.pushEmbed(fh, fw, ft).changed);

  // --- Kopieren: eine Kopie ist ein eigener Ast ---
  const clipE = S.parseClip(S.copyNodes(hier, [kn(hier, "Eva M.").id]));
  const zielE = M.emptyDoc("Woanders");
  S.pasteNodes(zielE, clipE, M.rootNode(zielE).id, { x: 0, y: 0 }, () => "kopie-" + Math.random());
  check("Eingefuegte Kopie traegt keinen Verweis nach dort", !zielE.nodes.find((n) => n.text === "Eva M.").src);
}

/* ================================================================= */
/* Git-Konflikte (1.23): nie still aus der Gliederung neu aufbauen     */
/* ================================================================= */
{
  console.log("\n— Git-Konflikte —");
  // Mit Datumszeile — neue Karten bekommen sie seit 1.24.0 nicht mehr von selbst.
  const roh = "---\ntyp: mindmap\naktualisiert: 2026-10-20\n---\n\n# 🧠 Konflikt\n\n## Ast\n- [ ] Punkt\n";
  const neu = S.markdownToDoc(roh, "Konflikt");
  const notiz = S.applyToMarkdown(roh, neu.doc, { existingFrontmatter: neu.frontmatter, today: "2026-10-21", mirror: neu.mirror });
  const wirft = (f) => { try { f(); return false; } catch (e) { return e instanceof S.ConflictError; } };
  const hunk = (a, b) => `<<<<<<< Updated upstream\n${a}=======\n${b}>>>>>>> Stashed changes\n`;
  check("Testnotiz: abgeglichen, mit Datumszeile und Datenblock",
    neu.doc.sync === true && /^aktualisiert: 2026-10-21$/m.test(notiz) && notiz.includes("mindmap-studio:v1"));

  // Harmlos: nur die Datumszeile (jedes Geraet schreibt sie neu) → spaeteres Datum, keine Marken mehr
  const datum = notiz.replace("aktualisiert: 2026-10-21\n", hunk("aktualisiert: 2026-10-20\n", "aktualisiert: 2026-10-21\n"));
  check("Datums-Konflikt wird geloest (spaeteres Datum, keine Marken)",
    S.readable(datum) === notiz);
  const p = S.markdownToDoc(datum, "Konflikt");
  check("Datums-Konflikt: Karte liest sich wie vorher (abgeglichen, gleiche Knoten)",
    p.doc.sync === true && p.doc.nodes.length === neu.doc.nodes.length);
  const weg = S.applyToMarkdown(datum, p.doc, { existingFrontmatter: p.frontmatter, today: "2026-10-21", mirror: p.mirror });
  check("Datums-Konflikt: Schreiben entfernt die Marken", !/^(<{7}|={7}|>{7})/m.test(weg) && weg.includes("- [ ] Punkt"));
  check("Gleiche Seiten gelten als harmlos", S.readable("a\n" + hunk("b\n", "b\n") + "c\n") === "a\nb\nc\n");

  // Echter Konflikt im Datenblock → weder lesen noch schreiben
  const zeile = notiz.split("\n").find((l) => l.startsWith('{"id"') && l.includes('"Ast"'));
  const imDaten = notiz.replace(zeile + "\n", hunk(zeile + "\n", zeile.replace('"Ast"', '"Ast 2"') + "\n"));
  check("Konflikt im Datenblock: markdownToDoc wirft ConflictError", wirft(() => S.markdownToDoc(imDaten, "Konflikt")));
  check("Konflikt im Datenblock: applyToMarkdown schreibt nicht", wirft(() => S.applyToMarkdown(imDaten, neu.doc, { today: "2026-10-21" })));
  check("Konflikt im Datenblock: pullMarkdown liest nicht", wirft(() => S.pullMarkdown(imDaten, neu.doc)));

  // Konflikt im Text (ohne Datenblock-Schaden) → ebenfalls Halt: sonst kaemen beide Seiten als Blasen herein
  const imText = notiz.replace("- [ ] Punkt\n", hunk("- [ ] Punkt\n", "- [x] Punkt\n"));
  check("Konflikt im Text: markdownToDoc wirft ConflictError", wirft(() => S.markdownToDoc(imText, "Konflikt")));

  // Kaputtes JSON ohne Marken (z. B. halb geschrieben) → kein stiller Neuaufbau aus der Gliederung
  const kaputt = notiz.replace(zeile, zeile.slice(0, -3));
  check("Unlesbare Kartendaten: markdownToDoc wirft statt neu aufzubauen", wirft(() => S.markdownToDoc(kaputt, "Konflikt")));

  // Kein Fehlalarm: Setext-Ueberschrift (=======) und Trennlinien sind kein Konflikt
  const setext = "Titel\n=======\n\nText\n";
  check("Setext-Ueberschrift ist kein Konflikt", S.readable(setext) === setext);
  check("Normale Karte ohne Konflikt bleibt Byte fuer Byte gleich", S.readable(notiz) === notiz);
}

/* ================================================================= */
section("32 · 1.24 — Hervorheben, Varianten, Notiz-Blasen, Größen");
{
  const OPTS = { today: "2026-10-22" };
  const karte = (md, name) => S.markdownToDoc(md, name);
  const speichern = (md, p) =>
    S.applyToMarkdown(md, p.doc, { ...OPTS, existingFrontmatter: p.frontmatter, mirror: p.mirror });

  // --- Hervorheben: Karte -> Notiz -> Karte
  const roh = "# 🧠 Hell\n\n# Ast\n\nSatz darunter\n";
  const p = karte(roh, "Hell");
  p.doc.nodes.find((n) => n.text === "Ast").hl = "ring";
  const md = speichern(roh, p);
  check("Hervorgehoben steht als ==Text== in der Notiz", /^# ==Ast==$/m.test(md));
  const mer = (md.match(/```mermaid\n([\s\S]*?)```/) || [])[1] || "";
  check("… der Mermaid-Block zeigt kein ==", mer.includes("Ast") && !mer.includes("=="));
  const p2 = karte(md, "Hell");
  check("… und kommt mit seiner Art zurück (roter Rand)", p2.doc.nodes.find((n) => n.text === "Ast")?.hl === "ring");
  const md3 = md.replace("Satz darunter", "==Satz darunter==");
  const p3 = karte(md3, "Hell");
  check("==Text== in der Notiz getippt → hervorgehoben (gefüllt)",
    p3.doc.nodes.find((n) => n.text === "Satz darunter")?.hl === "fill");
  const md4 = speichern(md3, p3).replace("==Satz darunter==", "Satz darunter");
  check("== in der Notiz entfernt → wieder normal",
    !karte(md4, "Hell").doc.nodes.find((n) => n.text === "Satz darunter")?.hl);
  check("„=======“ ist keine Hervorhebung",
    !karte("# 🧠 Gleich\n\n# A\n\n=======\n", "Gleich").doc.nodes.some((n) => n.hl));

  // --- Variante 2: jeder lose Zweig eine eigene #
  const lroh = "# 🧠 Lose\n\n# Haupt\n";
  const lp = karte(lroh, "Lose");
  lp.doc.nodes.push(
    { id: "los1", text: "Freier Gedanke", parent: null, loose: true, x: 500, y: 0, order: 0 },
    { id: "los2", text: "Unterpunkt", parent: "los1", x: 700, y: 0, order: 0 }
  );
  S.configureNoteSync({ looseForm: 2 });
  const v2 = speichern(lroh, lp);
  check("Variante 2: loser Zweig ist eine eigene #, sein Kind ##",
    /^# Freier Gedanke$/m.test(v2) && /^## Unterpunkt$/m.test(v2) && !/# 🌱 (Lose Zweige|Loose branches)/.test(v2) && v2.includes('"lf":2'));
  const lp2 = karte(v2, "Lose");
  const frei2 = lp2.doc.nodes.find((n) => n.text === "Freier Gedanke");
  check("… bleibt beim Wiederlesen lose — ohne Scheinänderung",
    frei2?.loose === true && frei2?.parent === null && lp2.changed !== true);
  check("… zweimal speichern ändert nichts", speichern(v2, lp2) === v2);
  const lp3 = karte(v2.replace("# Freier Gedanke", "# Getippt\n\n# Freier Gedanke"), "Lose");
  const getippt = lp3.doc.nodes.find((n) => n.text === "Getippt");
  check("… eine neu getippte # ist ein Hauptast (verbunden)",
    !!getippt && getippt.parent === M.rootNode(lp3.doc).id && lp3.doc.nodes.find((n) => n.text === "Freier Gedanke")?.loose === true);
  S.configureNoteSync({ looseForm: 1 });
  const v1 = speichern(v2, karte(v2, "Lose"));
  const lp4 = karte(v1, "Lose");
  const frei4 = lp4.doc.nodes.find((n) => n.text === "Freier Gedanke");
  check("Zurück auf Variante 1: 🌱-Überschrift wieder da, der Zweig bleibt lose",
    v1.includes("# 🌱 Loose branches") && frei4?.loose === true && frei4?.parent === null && !v1.includes('"lf":2'));
  check("… sein Unterpunkt hängt weiter an ihm", lp4.doc.nodes.find((n) => n.text === "Unterpunkt")?.parent === frei4?.id);

  // --- ✍️ Notiz-Blasen
  const np = karte("# 🧠 Notiz\n\n# Aus der Notiz\n\nAbsatz\n", "Notiz");
  check("Aus dem Notiztext entstandene Blasen tragen nt", np.doc.nodes.filter((n) => n.nt).length === 2);
  const ausNotiz = np.doc.nodes.find((n) => n.text === "Aus der Notiz");
  M.addChild(np.doc, ausNotiz.id, "In der Karte gemacht", 0, 0);
  const weg = R.noteOnly(np.doc);
  check("Ausblenden: Notiz-Blase mit Karten-Kind bleibt sichtbar", !weg.has(ausNotiz.id));
  check("… reine Notiz-Blase wird ausgeblendet, die Wurzel nie",
    weg.has(np.doc.nodes.find((n) => n.text === "Absatz").id) && !weg.has(M.rootNode(np.doc).id));
  const npMd = speichern("# 🧠 Notiz\n\n# Aus der Notiz\n\nAbsatz\n", np);
  check("… die Marke steht im Datenblock und kommt zurück",
    karte(npMd, "Notiz").doc.nodes.find((n) => n.text === "Absatz")?.nt === true);

  // --- Aussehen: ohne Hervorheben gefüllt wie bisher
  const d = M.emptyDoc("A");
  const r = M.rootNode(d);
  const haupt = M.addChild(d, r.id, "H", 0, 0);
  const tief = M.addChild(d, haupt.id, "T", 0, 0);
  const lose = { id: "lz", text: "L", parent: null, loose: true, x: 0, y: 0, order: 0 };
  d.nodes.push(lose);
  const voll = (n) => R.isFilled(n, M.depthOf(d, n.id), n.id === r.id);
  check("Ohne Hervorheben: gefüllt wie bis 1.23", voll(r) && voll(haupt) && !voll(tief) && voll(lose));
  lose.hl = "off";
  tief.hl = "fill";
  check("Loser Zweig abgewählt → normal · tiefer Ast angehakt → gefüllt", !voll(lose) && voll(tief));
  haupt.hl = "off";
  check("Hauptast bleibt gefüllt (Ansage 22.10.2026)", voll(haupt));
  R.configureLook({ highlight: false });
  check("Hervorheben „bisher“: wie vor 1.24", voll(lose) && !voll(tief));
  R.configureLook({ highlight: true });

  // --- Größen
  const gr = (z) => R.styleForDepth(2, z).fontSize;
  check("„Sehr groß“ neu deutlich größer, „Klein“ neu kleiner", gr("xl") > gr("sehr-gross") * 1.3 && gr("xs") < gr("klein"));
  check("Bestehende Stufen und die Wurzel unverändert",
    gr("klein") === 11.5 && gr("sehr-gross") === 19 && R.styleForDepth(0).fontSize === 19);
  R.configureLook({ sizes: "alt" });
  check("Größen „bisher“: die neuen Stufen sehen aus wie die alten", gr("xl") === gr("sehr-gross") && gr("xs") === gr("klein"));
  R.configureLook({ sizes: "neu" });

  // --- Markdown in der Blase (1.25): ohne DOM gemessen (Breite = Zeichen x 0,6)
  const altDoc = globalThis.document;
  globalThis.document = { createElement: () => ({ getContext: () => null }), body: null };
  const mess = new R.TextMeasurer();
  const zeilen = (text, extra = {}) => mess.layout({ id: "x", text, parent: "w", x: 0, y: 0, order: 0, ...extra }, 2);
  const stuecke = (text) => (zeilen(text).rows ?? []).flat().map((p) => [p.t, p.f, p.href ?? ""]);
  const mdS = stuecke("a **fett** ~~weg~~ ==gelb== `x_y` *k* [[Ziel|Name]] [Web](https://a.b) https://c.d");
  check("Markdown: fett, durch, markiert, Code, kursiv als eigene Stücke",
    JSON.stringify(mdS.slice(0, 6).map((p) => p[1])) === JSON.stringify([0, 1, 4, 16, 8, 2]), JSON.stringify(mdS));
  check("Markdown: Wiki-, Markdown- und blanker Link tragen ihr Ziel",
    mdS.some((p) => p[0] === "Name" && p[2] === "Ziel") && mdS.some((p) => p[0] === "Web" && p[2] === "https://a.b") &&
      mdS.some((p) => p[2] === "https://c.d"), JSON.stringify(mdS));
  check("Markdown: Text ohne Auszeichnung nimmt den alten Weg", zeilen("ganz normaler Text").rows === undefined);
  check("Markdown: snake_case wird nicht kursiv", zeilen("datei_name_neu").rows === undefined);
  check("Markdown: Bilder und Formeln sind aus (Vorgabe) und bleiben Text",
    zeilen("![](a.png) $x$").rows === undefined && stuecke("![[b.png]] **f**")[0][0] === "!");
  const lang = zeilen("**" + "w".repeat(80) + "**");
  check("Markdown: zu langes Wort wird umbrochen, die Blase bleibt schmal",
    lang.rows.length > 1 && lang.size.w <= R.styleForDepth(2).maxWidth + 2 * R.styleForDepth(2).padX + 30, String(lang.size.w));
  check("Markdown: Kästchen bleibt vorn", stuecke("**a**").length && zeilen("**a**", { check: true }).rows[0][0].t.startsWith("☑"));
  R.configureLook({ md: false });
  check("Markdown aus: alles wie bisher", zeilen("a **fett**").rows === undefined && zeilen("a **fett**").lines[0] === "a fett");
  R.configureLook({ md: true });
  globalThis.document = altDoc;

  // --- Farbpaletten (1.27.3): nur beim Zeichnen getauscht, Kontrast bleibt
  const leucht = (h) => {
    const l = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    const [r, g, b] = [1, 3, 5].map((i) => l(parseInt(h.slice(i, i + 2), 16) / 255));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const kontrast = (h) => 1.05 / (leucht(h) + 0.05); // gegen Weiß
  check("Palette Standard: Farben unverändert", R.paletteColor("#e8543f") === "#e8543f");
  let kontrastOk = true;
  for (const [id, p] of Object.entries(R.PALETTES)) {
    if (!p.farben) continue;
    R.configureLook({ palette: id });
    M.BRANCH_COLORS.forEach((h, i) => {
      const neu = R.paletteColor(h.toUpperCase());
      if (neu !== p.farben[i] || Math.abs(kontrast(neu) - kontrast(h)) / kontrast(h) > 0.01) kontrastOk = false;
    });
  }
  check("Alle Paletten: jede Farbe getauscht, Kontrast zu Weiß höchstens 1 % anders", kontrastOk);
  check("Eigene Farbe (nicht aus der Palette) bleibt", R.paletteColor("#123456") === "#123456");
  R.configureLook({ palette: "standard" });
  check("Zurück auf Standard: wieder die gespeicherte Farbe", R.paletteColor("#e8543f") === "#e8543f");

  // --- Frontmatter: gelöschte Tags kommen nicht zurück
  const fm = "---\nerstellt: 2026-08-01\naktualisiert: 2026-10-01\nmindmap-studio: true\n---\n\n# 🧠 Ohne Tags\n\n# Ast\n";
  const fmNeu = speichern(fm, karte(fm, "Ohne Tags"));
  check("Gelöschte Tags kommen nicht zurück, das Datum wird nachgeführt",
    !fmNeu.includes("tags:") && !fmNeu.includes("typ:") && fmNeu.includes("aktualisiert: 2026-10-22"));
}

/* ================================================================= */
fs.rmSync(outfile, { force: true });
fs.rmSync(layoutFile, { force: true });
fs.rmSync(modelFile, { force: true });
fs.rmSync(renderFile, { force: true });
fs.rmSync(ablageFile, { force: true });

console.log(`\n${"=".repeat(60)}`);
if (failures.length) {
  console.log(`${pass} bestanden, ${failures.length} FEHLGESCHLAGEN:`);
  for (const f of failures) console.log(`  ✗ ${f}`);
  process.exit(1);
}
console.log(`Alle ${pass} Prüfungen bestanden.`);
