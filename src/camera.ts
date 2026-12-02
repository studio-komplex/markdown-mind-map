/**
 * Kamera-Mathematik (Verschieben und Zoomen).
 *
 * Bewusst als reine Funktionen ohne DOM: Zoomen um einen Festpunkt ist die
 * Stelle, an der sich Vorzeichenfehler als „springt weg" oder „driftet beim
 * Zoomen" aeussern — und genau das laesst sich hier ohne Geraet nachrechnen.
 *
 * Konvention: Bildschirm = Welt * k + t   (t = Verschiebung, k = Massstab)
 */

export interface Camera {
  tx: number;
  ty: number;
  k: number;
}

export const MIN_ZOOM = 0.06;
export const MAX_ZOOM = 4;

export function clampZoom(k: number, min = MIN_ZOOM, max = MAX_ZOOM): number {
  return Math.max(min, Math.min(max, k));
}

export function toWorld(cam: Camera, screenX: number, screenY: number) {
  return { x: (screenX - cam.tx) / cam.k, y: (screenY - cam.ty) / cam.k };
}

export function toScreen(cam: Camera, worldX: number, worldY: number) {
  return { x: worldX * cam.k + cam.tx, y: worldY * cam.k + cam.ty };
}

/**
 * Zoomen, wobei der Punkt (px, py) auf dem Bildschirm stehen bleibt.
 * Fuer Mausrad und Doppeltipp-Zoom.
 */
export function zoomAt(cam: Camera, factor: number, px: number, py: number): Camera {
  const k = clampZoom(cam.k * factor);
  const applied = k / cam.k;
  return {
    k,
    tx: px - (px - cam.tx) * applied,
    ty: py - (py - cam.ty) * applied,
  };
}

/**
 * Zwei-Finger-Geste, **absolut** gegen den Kamerastand beim Aufsetzen gerechnet.
 *
 * @param base   Kamerastand, als die Finger aufgesetzt wurden
 * @param scale  aktueller Fingerabstand / Abstand beim Aufsetzen
 * @param px,py  Mittelpunkt beim Aufsetzen, relativ zur Zeichenflaeche
 * @param dx,dy  Verschiebung des Mittelpunkts seit dem Aufsetzen
 *
 * Der Weltpunkt unter dem urspruenglichen Mittelpunkt liegt danach unter dem
 * verschobenen Mittelpunkt — dadurch fuehlt sich die Karte an, als klebe sie
 * an den Fingern.
 */
export function pinch(
  base: Camera,
  scale: number,
  px: number,
  py: number,
  dx: number,
  dy: number
): Camera {
  const k = clampZoom(base.k * scale);
  const applied = k / base.k;
  return {
    k,
    tx: px + dx - (px - base.tx) * applied,
    ty: py + dy - (py - base.ty) * applied,
  };
}

/**
 * Wie weit muss die Karte senkrecht verschoben werden, damit ein Punkt im
 * sichtbaren Streifen liegt? Gedacht fuer die Bildschirmtastatur: unterhalb
 * von `visibleHeight` verdeckt sie alles, oberhalb von `topInset` sitzt die
 * angedockte Eingabezeile.
 *
 * Gibt 0 zurueck, wenn der Punkt bereits gut liegt — die Karte soll nicht bei
 * jeder Kleinigkeit springen.
 */
export function keepInsideStrip(
  screenY: number,
  visibleHeight: number,
  topInset: number,
  margin = 10
): number {
  const usable = Math.max(60, visibleHeight - topInset);
  if (screenY > topInset + margin && screenY < visibleHeight - margin * 2) return 0;
  const target = topInset + Math.max(40, usable / 2);
  return target - screenY;
}

/** Kamera so setzen, dass ein Weltbereich vollstaendig sichtbar ist. */
export function fit(
  bounds: { minX: number; minY: number; maxX: number; maxY: number },
  viewWidth: number,
  viewHeight: number,
  padding = 70,
  maxScale = 1.6
): Camera {
  const w = bounds.maxX - bounds.minX + padding * 2;
  const h = bounds.maxY - bounds.minY + padding * 2;
  const k = clampZoom(Math.min(viewWidth / w, viewHeight / h), MIN_ZOOM, maxScale);
  return {
    k,
    tx: viewWidth / 2 - ((bounds.minX + bounds.maxX) / 2) * k,
    ty: viewHeight / 2 - ((bounds.minY + bounds.maxY) / 2) * k,
  };
}
