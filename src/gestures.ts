/**
 * Gestenerkennung fuer Maus UND Touch.
 *
 * Warum ein eigenes Modul: Auf Android verschluckt Obsidian die Wischgesten
 * (Seitenleisten, Notizwechsel), bevor sie bei der Zeichenflaeche ankommen.
 * Die Loesung braucht drei Dinge, die im View-Code untergehen wuerden:
 *   1. **Pointer-Capture** — nach dem ersten Kontakt gehen alle Folge-Ereignisse
 *      garantiert an unser Element, nicht an Obsidians Workspace.
 *   2. **Mehrfinger-Verwaltung** — Zwei-Finger-Zoom (Pinch) mit gleichzeitigem
 *      Verschieben.
 *   3. **Touch-Ersatz fuer Maus-Eigenheiten** — langes Druecken statt
 *      Rechtsklick, Doppeltipp statt Doppelklick.
 *
 * Das Modul kennt weder Obsidian noch das DOM-Layout; es bekommt nur
 * Zeigerdaten und meldet fertige Gesten. Dadurch laesst es sich ohne Geraet
 * pruefen (`tools/gesturetest.mjs`).
 */

export interface PointerLike {
  pointerId: number;
  clientX: number;
  clientY: number;
  pointerType?: string;
  button?: number;
  shiftKey?: boolean;
  /** Alt haelt beim Ziehen den Auswahl-Rahmen auf. */
  altKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  /** Das Ereignisziel. Absichtlich `unknown` — dieses Modul kennt kein DOM. */
  target?: unknown;
}

/** Was unter dem Finger/Zeiger liegt — die View beantwortet das. */
export interface HitInfo {
  kind: "node" | "handle" | "linkhandle" | "collapse" | "background" | "link" | "note" | "check" | "crosslink" | "branch";
  id?: string;
  /** Bei `node`: Link im Blasentext unter dem Finger — beim Aufsetzen gemerkt. */
  href?: string;
  /** Bei `crosslink`: die beiden verbundenen Knoten. */
  from?: string;
  to?: string;
}

export interface GestureCallbacks {
  hitTest(ev: PointerLike): HitInfo;
  onTap(hit: HitInfo, ev: PointerLike): void;
  onDoubleTap(hit: HitInfo, ev: PointerLike): void;
  onLongPress(hit: HitInfo, ev: PointerLike): void;
  onDragStart(hit: HitInfo, ev: PointerLike): void;
  /** dx/dy in Bildschirmpixeln seit dem letzten Aufruf. */
  onDragMove(hit: HitInfo, dx: number, dy: number, ev: PointerLike): void;
  onDragEnd(hit: HitInfo, ev: PointerLike): void;
  /**
   * Zwei Finger — **absolut zum Beginn der Geste** gemeldet, nicht schrittweise:
   * `scale` = aktueller Fingerabstand / Abstand beim Aufsetzen,
   * `dx`/`dy` = Verschiebung des Mittelpunkts seit dem Aufsetzen.
   *
   * Warum absolut: Zwei Finger lösen NIE dasselbe Ereignis aus. Bei
   * schrittweiser Rechnung bewegt sich erst der eine, dann der andere Finger —
   * dazwischen ändert sich der Abstand, und ein reines Parallel-Wischen zoomt
   * fälschlich hinein (gemessen: Faktor 1,56 statt 1,0). Absolute Werte können
   * sich nicht aufschaukeln.
   */
  onPinch(scale: number, cx: number, cy: number, dx: number, dy: number): void;
  /** Beginn/Ende einer Zwei-Finger-Geste (Mittelpunkt beim Aufsetzen). */
  onPinchStart?(cx: number, cy: number): void;
  onPinchEnd?(): void;
}

export interface GestureOptions {
  /** Ab wieviel Pixeln gilt eine Bewegung als Ziehen (Touch braucht mehr). */
  dragThresholdMouse?: number;
  dragThresholdTouch?: number;
  longPressMs?: number;
  doubleTapMs?: number;
  doubleTapSlop?: number;
  /** Uhrzeit-Geber (fuer Tests einspeisbar). */
  now?: () => number;
  /** Timer-Geber (fuer Tests einspeisbar). */
  setTimer?: (fn: () => void, ms: number) => number;
  clearTimer?: (handle: number) => void;
}

interface TrackedPointer {
  id: number;
  startX: number;
  startY: number;
  lastX: number;
  lastY: number;
  startTime: number;
  type: string;
  hit: HitInfo;
}

const DEFAULTS = {
  dragThresholdMouse: 3,
  dragThresholdTouch: 8,
  longPressMs: 480,
  doubleTapMs: 320,
  doubleTapSlop: 28,
};

export class GestureController {
  private cb: GestureCallbacks;
  private opt: Required<Omit<GestureOptions, "now" | "setTimer" | "clearTimer">>;
  private now: () => number;
  private setTimer: (fn: () => void, ms: number) => number;
  private clearTimer: (handle: number) => void;

  private pointers = new Map<number, TrackedPointer>();
  private primaryId: number | null = null;
  private dragging = false;
  private moved = false;
  private longPressTimer: number | null = null;
  private longPressFired = false;

  private pinching = false;
  /** Bezugswerte beim Aufsetzen des zweiten Fingers — Grundlage der absoluten Meldung. */
  private pinchStartDistance = 0;
  private pinchStartCenterX = 0;
  private pinchStartCenterY = 0;

  private lastTapTime = 0;
  private lastTapX = 0;
  private lastTapY = 0;

  constructor(cb: GestureCallbacks, options: GestureOptions = {}) {
    this.cb = cb;
    this.opt = { ...DEFAULTS, ...options };
    this.now = options.now ?? (() => Date.now());
    this.setTimer =
      options.setTimer ?? ((fn, ms) => window.setTimeout(fn, ms));
    this.clearTimer = options.clearTimer ?? ((h) => window.clearTimeout(h));
  }

  get isPinching(): boolean {
    return this.pinching;
  }

  get isDragging(): boolean {
    return this.dragging;
  }

  get activePointers(): number {
    return this.pointers.size;
  }

  private isTouch(type: string): boolean {
    return type === "touch" || type === "pen";
  }

  private threshold(type: string): number {
    return this.isTouch(type) ? this.opt.dragThresholdTouch : this.opt.dragThresholdMouse;
  }

  private cancelLongPress(): void {
    if (this.longPressTimer !== null) {
      this.clearTimer(this.longPressTimer);
      this.longPressTimer = null;
    }
  }

  /* ---------------------------------------------------------------- */

  down(ev: PointerLike): void {
    const type = ev.pointerType ?? "mouse";
    const hit = this.cb.hitTest(ev);
    const p: TrackedPointer = {
      id: ev.pointerId,
      startX: ev.clientX,
      startY: ev.clientY,
      lastX: ev.clientX,
      lastY: ev.clientY,
      startTime: this.now(),
      type,
      hit,
    };
    this.pointers.set(ev.pointerId, p);

    // Zweiter Finger: laufendes Ziehen beenden, Zoom-Geste beginnen.
    if (this.pointers.size === 2) {
      this.cancelLongPress();
      if (this.dragging && this.primaryId !== null) {
        const prim = this.pointers.get(this.primaryId);
        if (prim) this.cb.onDragEnd(prim.hit, ev);
        this.dragging = false;
      }
      const [a, b] = Array.from(this.pointers.values());
      this.pinching = true;
      this.pinchStartDistance = Math.hypot(a.lastX - b.lastX, a.lastY - b.lastY) || 1;
      this.pinchStartCenterX = (a.lastX + b.lastX) / 2;
      this.pinchStartCenterY = (a.lastY + b.lastY) / 2;
      this.cb.onPinchStart?.(this.pinchStartCenterX, this.pinchStartCenterY);
      return;
    }

    if (this.pointers.size > 2) {
      this.cancelLongPress();
      return;
    }

    this.primaryId = ev.pointerId;
    this.moved = false;
    this.longPressFired = false;

    // Langes Druecken ersetzt auf dem Touchscreen den Rechtsklick.
    if (this.isTouch(type)) {
      this.cancelLongPress();
      this.longPressTimer = this.setTimer(() => {
        this.longPressTimer = null;
        if (this.moved || this.pinching || this.pointers.size !== 1) return;
        this.longPressFired = true;
        const cur = this.pointers.get(ev.pointerId);
        this.cb.onLongPress(hit, {
          ...ev,
          clientX: cur?.lastX ?? ev.clientX,
          clientY: cur?.lastY ?? ev.clientY,
        });
      }, this.opt.longPressMs);
    }
  }

  move(ev: PointerLike): void {
    const p = this.pointers.get(ev.pointerId);
    if (!p) return;
    const dx = ev.clientX - p.lastX;
    const dy = ev.clientY - p.lastY;
    p.lastX = ev.clientX;
    p.lastY = ev.clientY;

    if (this.pinching && this.pointers.size >= 2) {
      const [a, b] = Array.from(this.pointers.values());
      const distance = Math.hypot(a.lastX - b.lastX, a.lastY - b.lastY) || 1;
      const cx = (a.lastX + b.lastX) / 2;
      const cy = (a.lastY + b.lastY) / 2;
      // Absolut zum Gestenbeginn — die Bezugswerte bleiben unangetastet.
      this.cb.onPinch(
        distance / (this.pinchStartDistance || 1),
        cx,
        cy,
        cx - this.pinchStartCenterX,
        cy - this.pinchStartCenterY
      );
      return;
    }

    if (ev.pointerId !== this.primaryId) return;

    const travelled =
      Math.abs(ev.clientX - p.startX) + Math.abs(ev.clientY - p.startY);
    if (!this.moved && travelled > this.threshold(p.type)) {
      this.moved = true;
      this.cancelLongPress();
      if (!this.longPressFired) {
        this.dragging = true;
        this.cb.onDragStart(p.hit, ev);
      }
    }
    if (this.dragging) this.cb.onDragMove(p.hit, dx, dy, ev);
  }

  up(ev: PointerLike): void {
    const p = this.pointers.get(ev.pointerId);
    this.pointers.delete(ev.pointerId);
    this.cancelLongPress();

    if (this.pinching) {
      if (this.pointers.size < 2) {
        this.pinching = false;
        this.cb.onPinchEnd?.();
        // Verbleibender Finger wird zum neuen Primaerzeiger, ohne Nachziehen.
        const rest = Array.from(this.pointers.values())[0];
        if (rest) {
          this.primaryId = rest.id;
          rest.startX = rest.lastX;
          rest.startY = rest.lastY;
          this.moved = false;
        } else {
          this.primaryId = null;
        }
      }
      return;
    }

    if (!p || ev.pointerId !== this.primaryId) {
      if (this.pointers.size === 0) this.primaryId = null;
      return;
    }
    this.primaryId = this.pointers.size ? Array.from(this.pointers.keys())[0] : null;

    if (this.dragging) {
      this.dragging = false;
      this.cb.onDragEnd(p.hit, ev);
      return;
    }
    if (this.longPressFired) {
      this.longPressFired = false;
      return;
    }
    if (this.moved) return;

    // Tippen — ggf. als Doppeltipp
    const t = this.now();
    const isDouble =
      t - this.lastTapTime < this.opt.doubleTapMs &&
      Math.abs(ev.clientX - this.lastTapX) < this.opt.doubleTapSlop &&
      Math.abs(ev.clientY - this.lastTapY) < this.opt.doubleTapSlop;

    if (isDouble) {
      this.lastTapTime = 0;
      this.cb.onDoubleTap(p.hit, ev);
    } else {
      this.lastTapTime = t;
      this.lastTapX = ev.clientX;
      this.lastTapY = ev.clientY;
      this.cb.onTap(p.hit, ev);
    }
  }

  cancel(ev: PointerLike): void {
    const p = this.pointers.get(ev.pointerId);
    this.pointers.delete(ev.pointerId);
    this.cancelLongPress();
    if (this.dragging && p) {
      this.dragging = false;
      this.cb.onDragEnd(p.hit, ev);
    }
    if (this.pinching && this.pointers.size < 2) {
      this.pinching = false;
      this.cb.onPinchEnd?.();
    }
    if (this.pointers.size === 0) {
      this.primaryId = null;
      this.moved = false;
      this.longPressFired = false;
    }
  }

  /** Alles zuruecksetzen (z. B. wenn die View den Fokus verliert). */
  reset(): void {
    this.cancelLongPress();
    this.pointers.clear();
    this.primaryId = null;
    this.dragging = false;
    this.moved = false;
    this.pinching = false;
    this.longPressFired = false;
  }
}
