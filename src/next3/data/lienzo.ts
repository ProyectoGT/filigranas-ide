// Guardado diferido del lienzo de Brain: una revisión pendiente por proyecto, sin Solid ni IPC.
import { paresConfirmadosDe, type Relaciones } from './pure.ts';
import type { World } from './backend';

type Lienzo = World['canvas'][string];
export type EscribirLienzo = (pid: string, cv: Lienzo, relaciones: Relaciones) => Promise<boolean>;

type Registro = {
  /** Último contenido conocido del lienzo, cargado o editado. */
  visto: string;
  /** Revisión de `visto`, la última que editó el usuario y la última escrita por completo. */
  rev: number; editada: number; escrita: number;
  /** Lo que hay en pantalla procede de una disposición leída: solo entonces se puede escribir. */
  leido: boolean;
  relaciones: Relaciones;
  timer?: ReturnType<typeof setTimeout>;
  /** Escrituras en orden: nunca hay dos del mismo proyecto a la vez. */
  cola: Promise<unknown>;
};

export function crearLienzo(escribir: EscribirLienzo, alCambiar: () => void, espera = 700) {
  const registros = new Map<string, Registro>();
  let ediciones = 0;
  const de = (pid: string) => {
    let r = registros.get(pid);
    if (!r) registros.set(pid, r = { visto: '', rev: 0, editada: 0, escrita: 0, leido: false, relaciones: new Map(), cola: Promise.resolve() });
    return r;
  };
  const programar = (pid: string, r: Registro) => { clearTimeout(r.timer); r.timer = setTimeout(() => void guardar(pid), espera); };

  /** Escribe la última revisión sin guardar. Si falla, sigue pendiente y se reintenta con la siguiente llamada. */
  function guardar(pid: string): Promise<boolean> {
    const r = de(pid);
    clearTimeout(r.timer);
    const este = r.cola.then(async () => {
      const rev = r.rev;
      if (r.escrita === rev) return true;
      const ok = await escribir(pid, JSON.parse(r.visto), r.relaciones).catch(() => false);
      if (ok) { r.escrita = rev; alCambiar(); }
      return ok;
    });
    r.cola = este;
    return este;
  }
  const editados = () => [...registros].filter(([, r]) => r.editada > r.escrita).map(([pid]) => pid);

  return {
    guardar,
    /** Escribe lo que el usuario tenga sin guardar en cualquier proyecto. False si algo no se guardó. */
    guardarTodo: () => Promise.all(editados().map(guardar)).then(r => r.every(Boolean)),
    /** Solo cuentan las ediciones: lo que se coloca al cargar se guarda sin retener el cierre. */
    pendiente: () => editados().length > 0,
    /** Cambia con cada edición, de cualquier proyecto. */
    revision: () => ediciones,
    /** Si esa relación consta en Brain; las dibujadas y aún sin crear, no. */
    enBrain: (pid: string, par: string) => !!registros.get(pid)?.relaciones.get(par),
    leido: (pid: string) => registros.get(pid)?.leido ?? false,
    /** Último contenido sin guardar; manda sobre lo que haya en disco. */
    sinGuardar: (pid: string): Lienzo | undefined => { const r = registros.get(pid); return r && r.rev > r.escrita ? JSON.parse(r.visto) : undefined; },
    /** El lienzo en pantalla cambió por una carga. `desdeDisco`: relaciones leídas, si sustituye al anterior. */
    cargado(pid: string, cv: Lienzo, leido: boolean, desdeDisco?: Relaciones) {
      const r = de(pid);
      r.leido = leido;
      if (!leido) return;
      if (desdeDisco) r.relaciones = new Map([...paresConfirmadosDe(cv)].map(k => [k, desdeDisco.get(k) ?? []]));
      const snap = JSON.stringify(cv);
      if (snap === r.visto) return;
      r.visto = snap; r.rev++;
      programar(pid, r);
    },
    /** Aplica a lo que se guarde o se recupere del proyecto un cambio que confirmó otro flujo. Cuenta como edición al cerrar. */
    corregir(pid: string, cambio: (cv: Lienzo) => Lienzo) {
      const r = registros.get(pid);
      if (!r?.visto) return;
      const snap = JSON.stringify(cambio(JSON.parse(r.visto)));
      if (snap === r.visto) return;
      r.visto = snap; r.editada = ++r.rev; ediciones++;
      programar(pid, r);
      alCambiar();
    },
    /** Actualiza la instantánea en memoria tras un saneamiento ya escrito en disco, sin marcar edición pendiente. */
    limpiar(pid: string, cambio: (cv: Lienzo) => Lienzo) {
      const r = registros.get(pid);
      if (!r?.visto) return;
      r.visto = JSON.stringify(cambio(JSON.parse(r.visto)));
    },
    /** El lienzo en pantalla cambió. Es una edición si difiere de lo último conocido. */
    observar(pid: string, cv: Lienzo) {
      const r = de(pid), snap = JSON.stringify(cv);
      if (!r.leido || snap === r.visto) return;
      r.visto = snap; r.editada = ++r.rev; ediciones++;
      programar(pid, r);
      alCambiar();
    },
  };
}
