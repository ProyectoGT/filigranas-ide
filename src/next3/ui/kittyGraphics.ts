// Kitty Graphics Protocol para el terminal de Filigranas (RF-16 · DEC-01 · Refs #172 #175 #170).
//
// xterm.js 6 no expone un handler APC público: sus typings dicen literalmente
// "APC, PM or SOS is currently not supported". Este módulo envuelve el flujo de
// bytes ANTES de `term.write(...)`: extrae las envolventes APC Kitty
// (`ESC _ G <control>[;<payload base64>] ESC \` o BEL), las ejecuta y deja pasar
// intacto cualquier byte ajeno al protocolo (otros APC incluidos, byte a byte).
// Soporta paquetes partidos entre lecturas del PTY reteniendo el tramo
// incompleto hasta el siguiente trozo, con memoria acotada aunque el emisor
// nunca cierre la envolvente.
//
// Acciones: a=q (consulta: valida y responde sin pintar), a=t (transmitir y
// almacenar), a=T (por defecto: transmitir, almacenar y pintar), a=p (pintar
// por i) y a=d (borrar: d=a/A todas, d=i/I por i, d=c/C en la celda del cursor;
// sin respuesta, como en la referencia). Formatos: f=32 RGBA crudo (por
// defecto, 4·s·v bytes), f=24 RGB crudo (3·s·v bytes) y f=100 PNG.
// Transmisión directa t=d (por defecto) y fragmentos m=1…m=0 (una sola
// transmisión en vuelo, como en la referencia). Silencio q=1 (suprime OK) y
// q=2 (suprime OK y errores); q=0 responde OK y EINVAL:<motivo>.
//
// Sólo importa tipos de '@xterm/xterm' (se borran al compilar): no hay
// dependencias en tiempo de ejecución y el arnés puede cargarlo tal cual.

import type { Terminal } from '@xterm/xterm';

export interface KittyLimits {
  /** Máximo de píxeles por lado de una imagen. */
  maxDimension: number;
  /** Máximo de píxeles por imagen (s·v). */
  maxPixelsPerImage: number;
  /** Máximo de imágenes en caché (expulsión FIFO). */
  maxImages: number;
  /** Máximo de píxeles totales almacenados. */
  maxTotalPixels: number;
  /** Máximo de caracteres del bloque de control de un APC. */
  controlLimit: number;
  /** Máximo de caracteres base64 acumulables por transmisión (bloquea OOM/DoS). */
  payloadLimit: number;
}

export const KITTY_LIMITS_POR_DEFECTO: KittyLimits = {
  maxDimension: 4096,
  maxPixelsPerImage: 1_048_576,
  maxImages: 48,
  maxTotalPixels: 4_194_304,
  controlLimit: 4096,
  payloadLimit: 2_097_152,
};

export interface KittyState {
  stored: number;
  painted: number;
  responses: number;
  dropped: number;
  pending: boolean;
}

interface StoredImage {
  id: number;
  width: number;
  height: number;
  /** Lienzo listo para pintar; null sin DOM o mientras decodifica un PNG. */
  source: HTMLCanvasElement | null;
}

interface Placement {
  id: number;
  cx: number;
  cy: number;
  cols: number;
  rows: number;
}

interface PendingTrans {
  keys: Map<string, string>;
  payload: string;
  oversized: boolean;
}

const ESC = '\x1b';
const BEL = '\x07';
const ST = '\x1b\\';

function toInt(raw: string | undefined): number | null {
  if (raw === undefined) return null;
  if (!/^\d+$/.test(raw)) return null;
  const n = Number(raw);
  return Number.isSafeInteger(n) ? n : null;
}

function decodeBase64(b64: string): Uint8Array | null {
  try {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

export class KittyGraphics {
  private readonly term: Terminal;
  private readonly respond: (data: string) => void;
  private readonly limits: KittyLimits;

  private readonly images = new Map<number, StoredImage>();
  private placements: Placement[] = [];
  private readonly pngBytes = new Map<number, Uint8Array>();
  private autoId = 0;
  private pending: PendingTrans | null = null;

  // Estado del envoltorio del flujo (soporta paquetes partidos entre lecturas).
  private mode: 'normal' | 'esc' | 'apc' = 'normal';
  private escHold = '';
  private readonly apc = {
    kitty: false,
    head: false,
    /** ESC visto al final del trozo dentro de un APC abierto: espera al siguiente. */
    pendingEsc: false,
    ctrlDone: false,
    control: '',
    payload: '',
    oversized: false,
    /** APC ajeno: contenido retenido para reexpedirlo byte a byte. */
    raw: '',
    rawEmitted: false,
  };

  private layer: HTMLCanvasElement | null = null;
  private layerCtx: CanvasRenderingContext2D | null = null;
  private ro: ResizeObserver | null = null;
  private disposed = false;
  private readonly counters = { stored: 0, painted: 0, responses: 0, dropped: 0 };

  constructor(term: Terminal, respond: (data: string) => void, limits: Partial<KittyLimits> = {}) {
    this.term = term;
    this.respond = respond;
    this.limits = { ...KITTY_LIMITS_POR_DEFECTO, ...limits };
  }

  get state(): KittyState {
    return {
      stored: this.images.size,
      painted: this.placements.length,
      responses: this.counters.responses,
      dropped: this.counters.dropped,
      pending: this.pending !== null,
    };
  }

  /**
   * Filtra un trozo del flujo del PTY: ejecuta los APC Kitty, deja pasar el
   * resto tal cual y devuelve lo que debe llegar a `term.write`. Un APC sin
   * terminar queda retenido (memoria acotada) hasta que llegue su terminador.
   */
  feed(data: string): string {
    if (this.disposed) return data;
    if (!data) return '';
    let work = data;
    if (this.mode === 'esc') {
      work = this.escHold + work;
      this.escHold = '';
      this.mode = 'normal';
    }
    const out: string[] = [];
    if (this.mode === 'apc') {
      const tail = this.scanApc(work, 0, out);
      if (!tail.closed) return out.join('');
      work = tail.rest;
      this.finishApc(out);
      this.mode = 'normal';
    }
    let i = 0;
    while (i < work.length) {
      const esc = work.indexOf(ESC, i);
      if (esc < 0) {
        out.push(work.slice(i));
        break;
      }
      if (esc > i) out.push(work.slice(i, esc));
      if (esc + 1 >= work.length) {
        // ESC suelto al final del trozo: puede abrir un APC en el siguiente.
        this.mode = 'esc';
        this.escHold = ESC;
        break;
      }
      if (work[esc + 1] === '_') {
        this.openApc();
        const tail = this.scanApc(work, esc + 2, out);
        if (!tail.closed) {
          this.mode = 'apc';
          return out.join('');
        }
        this.finishApc(out);
        work = tail.rest;
        i = 0;
        continue;
      }
      if (work[esc + 1] === 'c') {
        // RIS: el terminal se reinicia; las imágenes kitty también.
        this.resetImages();
        out.push('\x1bc');
        i = esc + 2;
        continue;
      }
      // Cualquier otra secuencia ESC (CSI, OSC, DCS…): la parsea xterm.
      out.push(ESC);
      i = esc + 1;
    }
    return out.join('');
  }

  private openApc() {
    this.apc.kitty = false;
    this.apc.head = false;
    this.apc.pendingEsc = false;
    this.apc.ctrlDone = false;
    this.apc.control = '';
    this.apc.payload = '';
    this.apc.oversized = false;
    this.apc.raw = '';
    this.apc.rawEmitted = false;
  }

  /**
   * Escanea el contenido de un APC desde `start`. Devuelve closed=true con el
   * resto del trozo cuando encontró ST o BEL; si no, el parcial queda en
   * `this.apc` (acotado) para el siguiente trozo. Los bytes de APC ajenos al
   * protocolo Kitty se reexpiden por `out` byte a byte.
   */
  private scanApc(work: string, start: number, out: string[]): { closed: boolean; rest: string } {
    let i = start;
    if (this.apc.pendingEsc) {
      if (i < work.length) {
        if (work[i] === '\\') {
          this.rawApc(ST);
          return { closed: true, rest: work.slice(i + 1) };
        }
        this.pushApc(ESC, out);
        this.pushApc(work[i], out);
        i++;
      } else {
        return { closed: false, rest: '' };
      }
    }
    while (i < work.length) {
      const c = work[i];
      if (c === BEL) {
        this.rawApc(c);
        return { closed: true, rest: work.slice(i + 1) };
      }
      if (c === ESC) {
        if (i + 1 < work.length) {
          if (work[i + 1] === '\\') {
            this.rawApc(ST);
            return { closed: true, rest: work.slice(i + 2) };
          }
          // ESC intermedio dentro del APC: es contenido, no terminador.
          this.pushApc(c, out);
          this.pushApc(work[i + 1], out);
          i += 2;
          continue;
        }
        // ESC al final del trozo: retenemos el byte y esperamos al siguiente.
        this.apc.pendingEsc = true;
        return { closed: false, rest: '' };
      }
      this.pushApc(c, out);
      i++;
    }
    return { closed: false, rest: '' };
  }

  /** Acumula un carácter del APC en curso (kitty o ajeno). */
  private pushApc(c: string, out: string[]) {
    if (!this.apc.head) {
      this.apc.head = true;
      this.apc.kitty = c === 'G';
      if (this.apc.kitty) return;
      this.apc.raw = c;
      return;
    }
    if (this.apc.kitty) {
      if (!this.apc.ctrlDone) {
        if (c === ';') {
          this.apc.ctrlDone = true;
          return;
        }
        if (this.apc.control.length >= this.limits.controlLimit) {
          this.apc.oversized = true;
          return;
        }
        this.apc.control += c;
        return;
      }
      if (!this.apc.oversized && this.apc.payload.length >= this.limits.payloadLimit) {
        this.apc.oversized = true;
      }
      if (!this.apc.oversized) this.apc.payload += c;
      return;
    }
    // APC ajeno: reexpedición byte a byte con tope de memoria; pasado el
    // tope se vuelca lo acumulado (xterm consumirá el resto por su cuenta y
    // la pantalla queda limpia igualmente).
    this.apc.raw += c;
    if (this.apc.raw.length >= this.limits.payloadLimit) {
      out.push(this.apc.rawEmitted ? this.apc.raw : ESC + '_' + this.apc.raw);
      this.apc.raw = '';
      this.apc.rawEmitted = true;
    }
  }

  /** Acumula bytes de terminador para la reexpedición de APC ajenos. */
  private rawApc(c: string) {
    if (!this.apc.kitty) this.apc.raw += c;
  }

  /** Cierra el APC en curso: ejecuta el Kitty o reexpide el ajeno completo. */
  private finishApc(out: string[]) {
    const apc = this.apc;
    try {
      if (apc.kitty) {
        if (apc.oversized) {
          this.counters.dropped++;
          this.handleApc(apc.control, '', true);
        } else {
          this.handleApc(apc.control, apc.payload, false);
        }
      } else if (apc.raw.length > 0) {
        out.push(apc.rawEmitted ? apc.raw : ESC + '_' + apc.raw);
      }
    } catch {
      // Tolerante: un APC malformado no rompe la sesión.
      this.counters.dropped++;
    }
  }

  private respondOk(id: number | null, quiet: number) {
    if (quiet >= 1) return;
    this.emit(id, 'OK');
  }

  private respondErr(id: number | null, quiet: number, reason: string) {
    if (quiet >= 2) return;
    this.emit(id, 'EINVAL:' + reason);
  }

  private emit(id: number | null, msg: string) {
    this.counters.responses++;
    this.respond(`${ESC}_G${id === null ? '' : 'i=' + id};${msg}${ST}`);
  }

  /** Ejecuta un APC Kitty con su bloque de control y su payload base64. */
  private handleApc(control: string, payload: string, oversized: boolean) {
    const keys = new Map<string, string>();
    for (const token of control.split(',')) {
      if (!token) continue;
      const eq = token.indexOf('=');
      if (eq <= 0) continue;
      keys.set(token.slice(0, eq), token.slice(eq + 1));
    }
    const quietRaw = toInt(keys.get('q'));
    const quiet = quietRaw === null ? (keys.has('q') ? 3 : 0) : quietRaw;
    if (quiet > 2) {
      this.emit(null, 'EINVAL:q');
      return;
    }
    const id = toInt(keys.get('i'));
    const action = keys.get('a') ?? 'T';

    // Consulta de capacidad: valida sin mostrar nada.
    if (action === 'q') {
      const t = keys.get('t') ?? 'd';
      const fRaw = keys.get('f');
      const f = fRaw === undefined ? 32 : toInt(fRaw);
      if (f === null) {
        this.respondErr(id, quiet, 'f');
        return;
      }
      if (t !== 'd') {
        this.respondErr(id, quiet, 't');
        return;
      }
      if (f !== 24 && f !== 32 && f !== 100) {
        this.respondErr(id, quiet, 'f');
        return;
      }
      if (oversized) {
        this.respondErr(id, quiet, 'payload');
        return;
      }
      const bytes = decodeBase64(payload);
      if (bytes === null) {
        this.respondErr(id, quiet, 'base64');
        return;
      }
      if (f === 100) {
        if (bytes.length < 24 || bytes[0] !== 0x89 || bytes[1] !== 0x50) {
          this.respondErr(id, quiet, 'png');
          return;
        }
      } else {
        const s = toInt(keys.get('s'));
        const v = toInt(keys.get('v'));
        if (s === null || v === null || s < 1 || v < 1) {
          this.respondErr(id, quiet, 's,v');
          return;
        }
        if (s > this.limits.maxDimension || v > this.limits.maxDimension || s * v > this.limits.maxPixelsPerImage) {
          this.respondErr(id, quiet, 'dimensions');
          return;
        }
        if (bytes.length !== s * v * (f === 24 ? 3 : 4)) {
          this.respondErr(id, quiet, 'payload');
          return;
        }
      }
      this.respondOk(id, quiet);
      return;
    }

    // Borrado: sin respuesta, como en la referencia.
    if (action === 'd') {
      const what = keys.get('d') ?? 'a';
      if (what === 'a' || what === 'A') {
        this.resetImages();
        return;
      }
      if (what === 'i' || what === 'I') {
        if (id === null) {
          this.respondErr(null, quiet, 'i');
          return;
        }
        this.deleteImage(id);
        return;
      }
      if (what === 'c' || what === 'C') {
        this.deleteAtCursor();
        return;
      }
      this.respondErr(id, quiet, 'd');
      return;
    }

    // Pintar una imagen ya almacenada.
    if (action === 'p') {
      if (id === null) {
        this.respondErr(null, quiet, 'i');
        return;
      }
      const img = this.images.get(id);
      if (!img) {
        this.respondErr(id, quiet, 'unknown image');
        return;
      }
      this.paint(img);
      this.respondOk(id, quiet);
      return;
    }

    // Transmisión (a=t / a=T / sin a=): única en vuelo, acumulable por m=1.
    if (action !== 't' && action !== 'T') {
      this.respondErr(id, quiet, 'a');
      return;
    }
    if (!this.pending) this.pending = { keys: new Map(), payload: '', oversized: false };
    for (const [k, v] of keys) if (k !== 'm') this.pending.keys.set(k, v);
    if (oversized) {
      this.pending.oversized = true;
    } else if (this.pending.payload.length + payload.length > this.limits.payloadLimit) {
      this.pending.oversized = true;
    } else {
      this.pending.payload += payload;
    }
    if ((toInt(keys.get('m')) ?? 0) === 1) return; // más fragmentos
    const trans = this.pending;
    this.pending = null;
    this.executeTrans(trans, quiet);
  }

  /** Finaliza una transmisión acumulada: valida, almacena y (a=T) pinta. */
  private executeTrans(trans: PendingTrans, quiet: number) {
    const keys = trans.keys;
    const idProvided = toInt(keys.get('i'));
    const id = idProvided ?? ++this.autoId;
    if (trans.oversized) {
      this.respondErr(idProvided === null ? null : id, quiet, 'payload');
      return;
    }
    const fRaw = keys.get('f');
    const f = fRaw === undefined ? 32 : toInt(fRaw);
    if (f === null) {
      this.respondErr(id, quiet, 'f');
      return;
    }
    const t = keys.get('t') ?? 'd';
    if (t !== 'd') {
      this.respondErr(id, quiet, 't');
      return;
    }
    if (f !== 24 && f !== 32 && f !== 100) {
      this.respondErr(id, quiet, 'f');
      return;
    }
    const bytes = decodeBase64(trans.payload);
    if (bytes === null) {
      this.respondErr(id, quiet, 'base64');
      return;
    }
    const paintNow = (keys.get('a') ?? 'T') === 'T';
    if (f === 100) {
      if (bytes.length < 24 || bytes[0] !== 0x89 || bytes[1] !== 0x50) {
        this.respondErr(id, quiet, 'png');
        return;
      }
      if (bytes.length > this.limits.payloadLimit) {
        this.respondErr(id, quiet, 'payload');
        return;
      }
      // IHDR: ancho y alto en big-endian tras firma (8) + cabecera de trozo (8).
      const w = (bytes[16] << 24) | (bytes[17] << 16) | (bytes[18] << 8) | bytes[19];
      const h = (bytes[20] << 24) | (bytes[21] << 16) | (bytes[22] << 8) | bytes[23];
      if (!this.store(id, w, h, null, bytes)) {
        this.respondErr(id, quiet, 'dimensions');
        return;
      }
      this.respondOk(id, quiet);
      if (paintNow) void this.paintPngAsync(id);
      return;
    }
    const s = toInt(keys.get('s'));
    const v = toInt(keys.get('v'));
    if (s === null || v === null || s < 1 || v < 1) {
      this.respondErr(id, quiet, 's,v');
      return;
    }
    if (s > this.limits.maxDimension || v > this.limits.maxDimension || s * v > this.limits.maxPixelsPerImage) {
      this.respondErr(id, quiet, 'dimensions');
      return;
    }
    if (bytes.length !== s * v * (f === 24 ? 3 : 4)) {
      this.respondErr(id, quiet, 'payload');
      return;
    }
    if (!this.store(id, s, v, f === 32 ? bytes : this.rgbToRgba(bytes), null)) {
      this.respondErr(id, quiet, 'dimensions');
      return;
    }
    this.respondOk(id, quiet);
    if (paintNow) {
      const img = this.images.get(id);
      if (img) this.paint(img);
    }
  }

  private rgbToRgba(bytes: Uint8Array): Uint8Array {
    const out = new Uint8Array((bytes.length / 3) * 4);
    for (let i = 0, j = 0; i < bytes.length; i += 3, j += 4) {
      out[j] = bytes[i];
      out[j + 1] = bytes[i + 1];
      out[j + 2] = bytes[i + 2];
      out[j + 3] = 255;
    }
    return out;
  }

  /**
   * Almacena con tope de píxeles y expulsión FIFO. Devuelve false si la imagen
   * excede los límites (sin tocar la caché). Crea el lienzo si hay DOM.
   */
  private store(id: number, w: number, h: number, rgba: Uint8Array | null, png: Uint8Array | null): boolean {
    if (w < 1 || h < 1 || w > this.limits.maxDimension || h > this.limits.maxDimension || w * h > this.limits.maxPixelsPerImage) {
      this.counters.dropped++;
      return false;
    }
    let total = 0;
    for (const img of this.images.values()) total += img.width * img.height;
    while (this.images.size >= this.limits.maxImages || (this.images.size > 0 && total + w * h > this.limits.maxTotalPixels)) {
      const oldest = this.images.keys().next().value as number | undefined;
      if (oldest === undefined) break;
      const img = this.images.get(oldest);
      this.images.delete(oldest);
      if (img) total -= img.width * img.height;
      this.placements = this.placements.filter((p) => p.id !== oldest);
      this.pngBytes.delete(oldest);
    }
    const source = rgba === null ? null : this.buildCanvas(w, h, rgba);
    this.images.set(id, { id, width: w, height: h, source });
    if (png) this.pngBytes.set(id, png);
    this.repaint();
    return true;
  }

  private buildCanvas(w: number, h: number, rgba: Uint8Array): HTMLCanvasElement | null {
    try {
      if (typeof document === 'undefined' || typeof document.createElement !== 'function') return null;
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null;
      if (!ctx || typeof ImageData !== 'function') return null;
      ctx.putImageData(new ImageData(new Uint8ClampedArray(rgba), w, h), 0, 0);
      return canvas;
    } catch {
      return null;
    }
  }

  /** Pinta una imagen en la celda del cursor sobre la capa superpuesta. */
  private paint(img: StoredImage) {
    const buf = this.term.buffer;
    if (!buf || !buf.active) {
      this.counters.dropped++;
      return;
    }
    this.placements.push({ id: img.id, cx: buf.active.cursorX, cy: buf.active.cursorY, cols: 0, rows: 0 });
    this.repaint();
  }

  /** PNG: decodifica en segundo plano y pinta en la celda del cursor medida al
   * transmitir (el OK ya se emitió al validar la firma y el IHDR). */
  private async paintPngAsync(id: number) {
    const buf = this.term.buffer;
    const cx = buf && buf.active ? buf.active.cursorX : 0;
    const cy = buf && buf.active ? buf.active.cursorY : 0;
    try {
      const bytes = this.pngBytes.get(id);
      if (!bytes) return;
      const canvas = await this.decodePng(bytes);
      const img = this.images.get(id);
      if (!canvas || !img) {
        this.counters.dropped++;
        return;
      }
      img.width = canvas.width;
      img.height = canvas.height;
      img.source = canvas;
      this.placements.push({ id, cx, cy, cols: 0, rows: 0 });
      this.repaint();
    } catch {
      this.counters.dropped++;
    }
  }

  private async decodePng(bytes: Uint8Array): Promise<HTMLCanvasElement | null> {
    if (typeof document === 'undefined') return null;
    try {
      const blob = new Blob([bytes as unknown as BlobPart], { type: 'image/png' });
      if (typeof createImageBitmap === 'function') {
        const bitmap = await createImageBitmap(blob);
        const canvas = document.createElement('canvas');
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
        const ctx = typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null;
        if (ctx) ctx.drawImage(bitmap, 0, 0);
        if (typeof bitmap.close === 'function') bitmap.close();
        return canvas;
      }
      return await new Promise((resolve) => {
        const url = URL.createObjectURL(blob);
        const image = new Image();
        image.onload = () => {
          const canvas = document.createElement('canvas');
          canvas.width = image.naturalWidth || 1;
          canvas.height = image.naturalHeight || 1;
          const ctx = typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null;
          if (ctx) ctx.drawImage(image, 0, 0);
          URL.revokeObjectURL(url);
          resolve(canvas);
        };
        image.onerror = () => {
          URL.revokeObjectURL(url);
          resolve(null);
        };
        image.src = url;
      });
    } catch {
      return null;
    }
  }

  /** Redibuja la capa superpuesta completa tras cualquier cambio. */
  private repaint() {
    const screen = this.screenEl();
    if (!screen) return;
    try {
      if (!this.layer || !this.layerCtx || !this.layer.isConnected) {
        if (this.placements.length === 0) return;
        this.layer = null;
        this.layerCtx = null;
        const canvas = document.createElement('canvas');
        canvas.className = 'fil-kitty-layer';
        canvas.width = Math.max(1, screen.clientWidth);
        canvas.height = Math.max(1, screen.clientHeight);
        canvas.style.position = 'absolute';
        canvas.style.left = '0';
        canvas.style.top = '0';
        canvas.style.pointerEvents = 'none';
        screen.appendChild(canvas);
        this.layer = canvas;
        this.layerCtx = typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null;
        if (!this.ro && typeof ResizeObserver === 'function') {
          this.ro = new ResizeObserver(() => this.repaint());
          this.ro.observe(screen);
        }
      } else {
        const w = Math.max(1, screen.clientWidth);
        const h = Math.max(1, screen.clientHeight);
        if (this.layer.width !== w || this.layer.height !== h) {
          this.layer.width = w;
          this.layer.height = h;
        }
      }
      if (!this.layer || !this.layerCtx) return;
      const ctx = this.layerCtx;
      const cols = this.term.cols || 80;
      const rows = this.term.rows || 24;
      const cellW = this.layer.width / cols;
      const cellH = this.layer.height / rows;
      ctx.clearRect(0, 0, this.layer.width, this.layer.height);
      for (const p of this.placements) {
        const img = this.images.get(p.id);
        if (!img || !img.source) continue;
        p.cols = Math.max(1, Math.ceil(img.width / Math.max(1, cellW)));
        p.rows = Math.max(1, Math.ceil(img.height / Math.max(1, cellH)));
        ctx.drawImage(img.source, p.cx * cellW, p.cy * cellH, img.width, img.height);
      }
      if (this.placements.length === 0) {
        this.layer.remove();
        this.layer = null;
        this.layerCtx = null;
      }
    } catch {
      // Sin DOM utilizable: el protocolo sigue vivo (respuestas y caché).
    }
  }

  private screenEl(): HTMLElement | null {
    try {
      const el = (this.term as { element?: HTMLElement | null }).element;
      if (!el || typeof el.querySelector !== 'function') return null;
      return el.querySelector('.xterm-screen') as HTMLElement | null;
    } catch {
      return null;
    }
  }

  private deleteImage(id: number) {
    this.images.delete(id);
    this.placements = this.placements.filter((p) => p.id !== id);
    this.pngBytes.delete(id);
    this.repaint();
  }

  private deleteAtCursor() {
    const buf = this.term.buffer;
    if (!buf || !buf.active || this.placements.length === 0) return;
    const cx = buf.active.cursorX;
    const cy = buf.active.cursorY;
    const keep: Placement[] = [];
    for (const p of this.placements) {
      const dentro = cx >= p.cx && cx <= p.cx + p.cols && cy >= p.cy && cy <= p.cy + p.rows;
      if (dentro) {
        this.images.delete(p.id);
        this.pngBytes.delete(p.id);
      } else {
        keep.push(p);
      }
    }
    this.placements = keep;
    this.repaint();
  }

  /** RIS o `a=d,d=a`: vacía caché, pintados y capa superpuesta. */
  resetImages() {
    this.images.clear();
    this.placements = [];
    this.pngBytes.clear();
    this.pending = null;
    if (this.layer) {
      try { this.layer.remove(); } catch { /* ya desmontado */ }
      this.layer = null;
      this.layerCtx = null;
    }
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.resetImages();
    try { this.ro?.disconnect(); } catch { /* tolerante */ }
    this.ro = null;
  }
}
