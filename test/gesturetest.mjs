/**
 * Prueft die Gestenerkennung ohne Geraet.
 *
 *   node tools/gesturetest.mjs
 *
 * Zeit und Timer werden eingespeist, damit langes Druecken und Doppeltipp
 * deterministisch pruefbar sind — kein Warten, keine Wackelkandidaten.
 */

import esbuild from "esbuild";
import { fileURLToPath } from "url";
import path from "path";
import fs from "fs";
import os from "os";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const outfile = path.join(os.tmpdir(), `mms-gestures-${process.pid}.mjs`);
await esbuild.build({
  entryPoints: [path.join(root, "src", "gestures.ts")],
  bundle: true,
  format: "esm",
  platform: "node",
  target: "es2020",
  outfile,
  logLevel: "warning",
});
const { GestureController } = await import(`file://${outfile}`);

let pass = 0;
const failures = [];
function check(name, cond, detail = "") {
  if (cond) {
    pass++;
    console.log(`  ok   ${name}`);
  } else {
    failures.push(`${name}${detail ? ` — ${detail}` : ""}`);
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ""}`);
  }
}
const section = (t) => console.log(`\n${t}`);

/** Baut einen Controller mit steuerbarer Uhr und Protokoll aller Meldungen. */
function harness(hitMap = {}) {
  const log = [];
  let clock = 1000;
  const timers = new Map();
  let nextTimer = 1;

  const controller = new GestureController(
    {
      hitTest: (ev) => hitMap[ev.pointerId] ?? { kind: "background" },
      onTap: (hit) => log.push(`tap:${hit.kind}${hit.id ? ":" + hit.id : ""}`),
      onDoubleTap: (hit) => log.push(`doubletap:${hit.kind}`),
      onLongPress: (hit) => log.push(`longpress:${hit.kind}`),
      onDragStart: (hit) => log.push(`dragstart:${hit.kind}`),
      onDragMove: (hit, dx, dy) => log.push(`dragmove:${hit.kind}:${dx},${dy}`),
      onDragEnd: (hit) => log.push(`dragend:${hit.kind}`),
      onPinch: (f, cx, cy, dx, dy) =>
        log.push(`pinch:${f.toFixed(3)}@${Math.round(cx)},${Math.round(cy)}+${Math.round(dx)},${Math.round(dy)}`),
      onPinchStart: () => log.push("pinchstart"),
      onPinchEnd: () => log.push("pinchend"),
    },
    {
      now: () => clock,
      setTimer: (fn, ms) => {
        const id = nextTimer++;
        timers.set(id, { fn, at: clock + ms });
        return id;
      },
      clearTimer: (id) => timers.delete(id),
    }
  );

  return {
    log,
    controller,
    /** Uhr vorstellen und faellige Timer ausloesen. */
    tick(ms) {
      clock += ms;
      for (const [id, t] of Array.from(timers)) {
        if (t.at <= clock) {
          timers.delete(id);
          t.fn();
        }
      }
    },
    down: (id, x, y, type = "touch") =>
      controller.down({ pointerId: id, clientX: x, clientY: y, pointerType: type }),
    move: (id, x, y, type = "touch") =>
      controller.move({ pointerId: id, clientX: x, clientY: y, pointerType: type }),
    up: (id, x, y, type = "touch") =>
      controller.up({ pointerId: id, clientX: x, clientY: y, pointerType: type }),
  };
}

/* ================================================================= */
section("1 · Tippen und Ziehen mit einem Finger");

{
  const h = harness();
  h.down(1, 100, 100);
  h.up(1, 100, 100);
  check("Kurzes Tippen meldet einen Tap", h.log.join("|") === "tap:background", h.log.join("|"));
}

{
  const h = harness();
  h.down(1, 100, 100);
  h.move(1, 103, 100); // unter der Touch-Schwelle (8 px)
  h.up(1, 103, 100);
  check("Kleines Wackeln bleibt ein Tap (kein Ziehen)",
    h.log.join("|") === "tap:background", h.log.join("|"));
}

{
  const h = harness();
  h.down(1, 100, 100);
  h.move(1, 140, 130);
  h.move(1, 150, 140);
  h.up(1, 150, 140);
  check("Deutliches Wischen erzeugt Ziehen statt Tap",
    h.log[0] === "dragstart:background" && h.log.includes("dragmove:background:10,10") &&
    h.log[h.log.length - 1] === "dragend:background", h.log.join("|"));
  check("Nach dem Ziehen folgt KEIN Tap", !h.log.some((l) => l.startsWith("tap")));
}

{
  // Maus ist praeziser: schon 4 px gelten als Ziehen.
  const h = harness();
  h.down(1, 100, 100, "mouse");
  h.move(1, 104, 100, "mouse");
  h.up(1, 104, 100, "mouse");
  check("Maus zieht ab 4 px", h.log[0] === "dragstart:background", h.log.join("|"));
}

section("2 · Ziehen auf einem Knoten");

{
  const h = harness({ 1: { kind: "node", id: "n7" } });
  h.down(1, 50, 50);
  h.move(1, 90, 70);
  h.up(1, 90, 70);
  check("Knoten-Ziehen meldet den Knoten-Treffer",
    h.log[0] === "dragstart:node" && h.log[h.log.length - 1] === "dragend:node", h.log.join("|"));
}

{
  const h = harness({ 1: { kind: "node", id: "n7" } });
  h.down(1, 50, 50);
  h.up(1, 50, 50);
  check("Antippen eines Knotens meldet Tap mit Kennung",
    h.log.join("|") === "tap:node:n7", h.log.join("|"));
}

section("3 · Doppeltipp");

{
  const h = harness({ 1: { kind: "node", id: "n1" } });
  h.down(1, 60, 60); h.up(1, 60, 60);
  h.tick(120);
  h.down(1, 62, 61); h.up(1, 62, 61);
  check("Zwei schnelle Tipps = Doppeltipp",
    h.log.join("|") === "tap:node:n1|doubletap:node", h.log.join("|"));
}

{
  const h = harness();
  h.down(1, 60, 60); h.up(1, 60, 60);
  h.tick(900); // zu langsam
  h.down(1, 60, 60); h.up(1, 60, 60);
  check("Zu langsam = zwei einzelne Tipps",
    h.log.join("|") === "tap:background|tap:background", h.log.join("|"));
}

{
  const h = harness();
  h.down(1, 60, 60); h.up(1, 60, 60);
  h.tick(100);
  h.down(1, 200, 60); h.up(1, 200, 60); // zu weit weg
  check("Zu weit auseinander = zwei einzelne Tipps",
    h.log.join("|") === "tap:background|tap:background", h.log.join("|"));
}

section("4 · Langes Drücken (Ersatz für Rechtsklick)");

{
  const h = harness({ 1: { kind: "node", id: "n3" } });
  h.down(1, 80, 80);
  h.tick(500);
  check("Halten löst das Kontextmenü aus", h.log.join("|") === "longpress:node", h.log.join("|"));
  h.up(1, 80, 80);
  check("Nach langem Drücken folgt kein Tap", !h.log.some((l) => l.startsWith("tap")),
    h.log.join("|"));
}

{
  const h = harness();
  h.down(1, 80, 80);
  h.move(1, 130, 80); // Bewegung bricht das Halten ab
  h.tick(600);
  h.up(1, 130, 80);
  check("Bewegung verhindert das lange Drücken",
    !h.log.some((l) => l.startsWith("longpress")), h.log.join("|"));
}

{
  const h = harness();
  h.down(1, 80, 80, "mouse");
  h.tick(900);
  h.up(1, 80, 80, "mouse");
  check("Mit der Maus gibt es kein langes Drücken (dort: Rechtsklick)",
    h.log.join("|") === "tap:background", h.log.join("|"));
}

section("5 · Zwei Finger: Zoomen und Schieben");

{
  const h = harness();
  h.down(1, 100, 200);
  h.down(2, 300, 200);
  check("Zweiter Finger startet die Zoom-Geste", h.log.includes("pinchstart"), h.log.join("|"));
  check("Controller meldet Zoom-Zustand", h.controller.isPinching);

  // Finger auseinander: Abstand 200 -> 400 = Faktor 2 (absolut gemeldet)
  h.move(1, 0, 200);
  h.move(2, 400, 200);
  const last = h.log.filter((l) => l.startsWith("pinch:")).pop();
  check("Auseinanderziehen ergibt Faktor 2",
    Math.abs(parseFloat(last.split(":")[1]) - 2) < 0.001, last);

  h.up(2, 400, 200);
  check("Ende meldet pinchend", h.log.includes("pinchend"));
  check("Zoom-Zustand ist beendet", !h.controller.isPinching);
}

{
  // Reiner Zwei-Finger-Schub ohne Abstandsänderung = Verschieben.
  // Die Finger bewegen sich NACHEINANDER — genau so kommen echte Ereignisse an.
  const h = harness();
  h.down(1, 100, 100);
  h.down(2, 200, 100);
  h.move(1, 150, 140);
  h.move(2, 250, 140);
  const last = h.log.filter((l) => l.startsWith("pinch:")).pop();
  const factor = parseFloat(last.split(":")[1]);
  check("Paralleles Wischen zoomt nicht", Math.abs(factor - 1) < 0.001, last);
  const dx = Number(last.split("+")[1].split(",")[0]);
  const dy = Number(last.split("+")[1].split(",")[1]);
  check("Paralleles Wischen verschiebt um genau die Fingerstrecke",
    dx === 50 && dy === 40, last);
}

{
  // Zappeln darf sich nicht aufschaukeln: viele Bewegungen, Endlage = Startlage.
  const h = harness();
  h.down(1, 100, 100);
  h.down(2, 300, 100);
  for (let i = 0; i < 40; i++) {
    h.move(1, 100 + (i % 2 ? 7 : -7), 100);
    h.move(2, 300 + (i % 2 ? -5 : 5), 100);
  }
  h.move(1, 100, 100);
  h.move(2, 300, 100);
  const last = h.log.filter((l) => l.startsWith("pinch:")).pop();
  check("Nach 80 Zappel-Ereignissen kein aufsummierter Zoom",
    Math.abs(parseFloat(last.split(":")[1]) - 1) < 0.0001, last);
  check("… und keine aufsummierte Verschiebung", last.endsWith("+0,0"), last);
}

{
  // Ein laufendes Knoten-Ziehen darf beim zweiten Finger nicht weiterlaufen.
  const h = harness({ 1: { kind: "node", id: "n1" }, 2: { kind: "background" } });
  h.down(1, 100, 100);
  h.move(1, 140, 100);
  check("Knoten wird gezogen", h.log.includes("dragstart:node"));
  h.down(2, 300, 100);
  check("Zweiter Finger beendet das Knoten-Ziehen sauber",
    h.log.indexOf("dragend:node") > h.log.indexOf("dragstart:node"), h.log.join("|"));
  check("… und startet stattdessen die Zoom-Geste", h.log.includes("pinchstart"));
  h.move(1, 80, 100);
  check("Danach kommen keine Knoten-Bewegungen mehr",
    !h.log.slice(h.log.indexOf("pinchstart")).some((l) => l.startsWith("dragmove")),
    h.log.join("|"));
}

{
  // Nach dem Loslassen eines Fingers darf die Karte nicht springen: Der
  // verbliebene Finger fängt bei seiner AKTUELLEN Position neu an, nicht bei
  // der, an der er vor der Zoom-Geste war.
  const h = harness();
  h.down(1, 100, 100);
  h.down(2, 300, 100);
  h.move(1, 400, 100); // Finger 1 wandert während des Zoomens weit
  h.up(2, 300, 100);
  const before = h.log.length;
  h.move(1, 404, 100); // kleiner Nachlauf, unter der Touch-Schwelle
  check("Nachlauf nach dem Loslassen löst nichts aus",
    h.log.length === before, h.log.slice(before).join("|"));

  h.move(1, 424, 100); // jetzt deutlich -> normales Schieben
  const moves = h.log.filter((l) => l.startsWith("dragmove:"));
  check("Der verbliebene Finger schiebt danach normal weiter",
    h.log.includes("dragstart:background") && moves.length > 0, h.log.join("|"));
  const jump = moves
    .map((l) => l.split(":")[2].split(",").map(Number))
    .some(([dx, dy]) => Math.abs(dx) > 40 || Math.abs(dy) > 40);
  check("Keine Sprung-Bewegung (dx bleibt so klein wie die echte Fingerstrecke)",
    !jump, moves.join("|"));
}

section("6 · Abbrüche und Aufräumen");

{
  const h = harness({ 1: { kind: "node", id: "n1" } });
  h.down(1, 50, 50);
  h.move(1, 120, 50);
  h.controller.cancel({ pointerId: 1, clientX: 120, clientY: 50, pointerType: "touch" });
  check("Abbruch beendet das Ziehen ordentlich",
    h.log[h.log.length - 1] === "dragend:node", h.log.join("|"));
  check("Danach sind keine Zeiger mehr aktiv", h.controller.activePointers === 0);
}

{
  const h = harness();
  h.down(1, 10, 10);
  h.down(2, 20, 20);
  h.down(3, 30, 30); // dritter Finger darf nichts kaputtmachen
  h.move(3, 40, 40);
  h.up(3, 40, 40);
  h.up(2, 20, 20);
  h.up(1, 10, 10);
  check("Drei Finger hinterlassen keinen hängenden Zustand",
    h.controller.activePointers === 0 && !h.controller.isPinching && !h.controller.isDragging);
}

{
  const h = harness();
  h.down(1, 10, 10);
  h.controller.reset();
  check("reset() räumt alles ab",
    h.controller.activePointers === 0 && !h.controller.isDragging);
}

section("7 · Kamera: Zoomen um einen Festpunkt");

const camFile = path.join(os.tmpdir(), `mms-camera-${process.pid}.mjs`);
await esbuild.build({
  entryPoints: [path.join(root, "src", "camera.ts")],
  bundle: true, format: "esm", platform: "node", target: "es2020",
  outfile: camFile, logLevel: "warning",
});
const C = await import(`file://${camFile}`);

const near = (a, b, eps = 1e-9) => Math.abs(a - b) < eps;

{
  const cam = { tx: 120, ty: -40, k: 0.8 };
  const world = C.toWorld(cam, 300, 200);
  const back = C.toScreen(cam, world.x, world.y);
  check("Hin- und Rückrechnung sind deckungsgleich",
    near(back.x, 300) && near(back.y, 200), JSON.stringify(back));
}

{
  // Der Punkt unter dem Zeiger muss beim Zoomen exakt stehen bleiben.
  const cam = { tx: 120, ty: -40, k: 0.8 };
  const before = C.toWorld(cam, 300, 200);
  const next = C.zoomAt(cam, 1.35, 300, 200);
  const after = C.toWorld(next, 300, 200);
  check("Mausrad-Zoom hält den Punkt unter dem Zeiger fest",
    near(before.x, after.x, 1e-9) && near(before.y, after.y, 1e-9),
    `${JSON.stringify(before)} vs ${JSON.stringify(after)}`);
}

{
  // Viele Schritte rein und wieder raus: kein Wegdriften.
  // Schrittweite so gewählt, dass die Zoom-Grenzen NICHT erreicht werden —
  // sonst ist die Rückkehr zum Ausgangsmaßstab rechnerisch unmöglich.
  let cam = { tx: 33, ty: 77, k: 1 };
  const start = C.toWorld(cam, 400, 300);
  for (let i = 0; i < 50; i++) cam = C.zoomAt(cam, 1.02, 400, 300); // bis ~2,7
  check("Zwischendurch bleibt der Maßstab in den Grenzen",
    cam.k < C.MAX_ZOOM, String(cam.k));
  for (let i = 0; i < 50; i++) cam = C.zoomAt(cam, 1 / 1.02, 400, 300);
  const end = C.toWorld(cam, 400, 300);
  check("100 Zoomschritte hin und zurück driften nicht",
    near(cam.k, 1, 1e-9) && near(start.x, end.x, 1e-6) && near(start.y, end.y, 1e-6),
    `k=${cam.k} ${JSON.stringify(start)} vs ${JSON.stringify(end)}`);
}

{
  // An der Grenze angekommen darf der Festpunkt trotzdem nicht wegspringen.
  let cam = { tx: 12, ty: -9, k: 1 };
  const start = C.toWorld(cam, 250, 180);
  for (let i = 0; i < 300; i++) cam = C.zoomAt(cam, 1.05, 250, 180); // rennt in MAX
  const end = C.toWorld(cam, 250, 180);
  check("Auch beim Anschlagen der Zoom-Grenze bleibt der Punkt stehen",
    cam.k === C.MAX_ZOOM && near(start.x, end.x, 1e-6) && near(start.y, end.y, 1e-6),
    `k=${cam.k} ${JSON.stringify(start)} vs ${JSON.stringify(end)}`);
}

{
  const cam = { tx: 0, ty: 0, k: 1 };
  const zoomed = C.zoomAt(cam, 1000, 100, 100);
  check("Zoom wird nach oben begrenzt", zoomed.k === C.MAX_ZOOM, String(zoomed.k));
  const out = C.zoomAt(cam, 0.00001, 100, 100);
  check("Zoom wird nach unten begrenzt", out.k === C.MIN_ZOOM, String(out.k));
  const worldBefore = C.toWorld(cam, 100, 100);
  const worldAfter = C.toWorld(zoomed, 100, 100);
  check("Auch an der Zoom-Grenze bleibt der Festpunkt stehen",
    near(worldBefore.x, worldAfter.x, 1e-9), `${worldBefore.x} vs ${worldAfter.x}`);
}

{
  // Zwei Finger: Der Weltpunkt unter dem Anfangsmittelpunkt wandert mit.
  const base = { tx: 50, ty: 20, k: 1.2 };
  const worldUnderStart = C.toWorld(base, 300, 250);
  const next = C.pinch(base, 1.8, 300, 250, 60, -35);
  const screenNow = C.toScreen(next, worldUnderStart.x, worldUnderStart.y);
  check("Die Karte klebt an den Fingern",
    near(screenNow.x, 360, 1e-9) && near(screenNow.y, 215, 1e-9), JSON.stringify(screenNow));
  check("Der Maßstab folgt der Fingerspreizung", near(next.k, 1.2 * 1.8, 1e-9), String(next.k));
}

{
  // Reines Verschieben mit zwei Fingern darf den Maßstab nicht antasten.
  const base = { tx: 10, ty: 10, k: 0.9 };
  const next = C.pinch(base, 1, 200, 200, 45, 30);
  check("Zwei-Finger-Schub ändert den Maßstab nicht", near(next.k, 0.9));
  check("… und verschiebt um genau die Fingerstrecke",
    near(next.tx, 55) && near(next.ty, 40), JSON.stringify(next));
}

{
  const bounds = { minX: -300, minY: -150, maxX: 300, maxY: 150 };
  const cam = C.fit(bounds, 800, 400);
  const c = C.toScreen(cam, 0, 0);
  check("Einpassen zentriert den Inhalt", near(c.x, 400, 1e-9) && near(c.y, 200, 1e-9),
    JSON.stringify(c));
  const tl = C.toScreen(cam, bounds.minX, bounds.minY);
  const br = C.toScreen(cam, bounds.maxX, bounds.maxY);
  check("Einpassen lässt alles im Bild",
    tl.x >= 0 && tl.y >= 0 && br.x <= 800 && br.y <= 400,
    `${JSON.stringify(tl)} ${JSON.stringify(br)}`);
}

section("8 · Bildschirmtastatur: Knoten im sichtbaren Streifen halten");

{
  // Handy hochkant: Fläche 800 hoch, Tastatur nimmt 380 → 420 bleiben sichtbar,
  // oben sitzen 78 px Eingabezeile.
  const VIS = 420, TOP = 78;

  check("Knoten mittendrin bleibt, wo er ist",
    C.keepInsideStrip(250, VIS, TOP) === 0, String(C.keepInsideStrip(250, VIS, TOP)));

  const hinterTastatur = C.keepInsideStrip(600, VIS, TOP);
  check("Knoten hinter der Tastatur wird hochgeholt", hinterTastatur < 0, String(hinterTastatur));
  check("… und landet danach im sichtbaren Streifen", (() => {
    const neu = 600 + hinterTastatur;
    return neu > TOP && neu < VIS;
  })(), String(600 + hinterTastatur));

  const unterEingabe = C.keepInsideStrip(20, VIS, TOP);
  check("Knoten unter der Eingabezeile wird heruntergeholt", unterEingabe > 0,
    String(unterEingabe));
  check("… und landet danach im sichtbaren Streifen", (() => {
    const neu = 20 + unterEingabe;
    return neu > TOP && neu < VIS;
  })(), String(20 + unterEingabe));

  check("Knoten außerhalb des Bildes (negativ) wird geholt",
    C.keepInsideStrip(-500, VIS, TOP) > 0);

  // Ohne Tastatur (voller Platz) soll fast nie verschoben werden.
  const ohne = [100, 300, 500, 700].map((y) => C.keepInsideStrip(y, 800, 20));
  check("Bei voller Fläche bleibt fast alles unangetastet",
    ohne.filter((d) => d === 0).length >= 3, ohne.join(" | "));

  // Zweimal anwenden darf nicht weiter verschieben (kein Schaukeln).
  const y1 = 600 + C.keepInsideStrip(600, VIS, TOP);
  const zweiteRunde = C.keepInsideStrip(y1, VIS, TOP);
  check("Zweiter Durchlauf verschiebt nicht erneut", zweiteRunde === 0,
    String(zweiteRunde));

  // Sehr flacher Streifen (Tastatur + Querformat) darf nicht entarten.
  const eng = C.keepInsideStrip(300, 120, 78);
  check("Auch bei sehr wenig Platz kommt ein endlicher Wert",
    isFinite(eng) && Math.abs(eng) < 2000, String(eng));
}

section("9 · Eingabefenster oben + Tastatur unten");

{
  // Handy hochkant, Tastatur offen: von 760 px bleiben 430 sichtbar.
  // Oben stehen ~155 px Eingabefenster.
  const VIS = 430, TOP = 155;

  const hinterTastatur = C.keepInsideStrip(600, VIS, TOP);
  check("Knoten unter der Tastatur kommt hoch", hinterTastatur < 0);
  check("… und landet zwischen Fenster und Tastatur", (() => {
    const y = 600 + hinterTastatur;
    return y > TOP && y < VIS;
  })(), String(600 + hinterTastatur));

  const hinterFenster = C.keepInsideStrip(60, VIS, TOP);
  check("Knoten hinter dem Eingabefenster kommt herunter", hinterFenster > 0);
  check("… und landet ebenfalls im Streifen", (() => {
    const y = 60 + hinterFenster;
    return y > TOP && y < VIS;
  })(), String(60 + hinterFenster));

  check("Knoten mitten im Streifen bleibt stehen",
    C.keepInsideStrip(300, VIS, TOP) === 0);

  // Enger Streifen (Querformat + Tastatur): darf nicht entarten.
  const eng = C.keepInsideStrip(400, 220, TOP);
  const y = 400 + eng;
  check("Auch im Querformat bleibt das Ergebnis im Bild",
    isFinite(eng) && y > 0 && y < 260, `dy=${eng} → y=${y}`);
}

fs.rmSync(camFile, { force: true });

/* ================================================================= */
fs.rmSync(outfile, { force: true });
console.log(`\n${"=".repeat(60)}`);
if (failures.length) {
  console.log(`${pass} bestanden, ${failures.length} FEHLGESCHLAGEN:`);
  for (const f of failures) console.log(`  ✗ ${f}`);
  process.exit(1);
}
console.log(`Alle ${pass} Gesten-Prüfungen bestanden.`);
