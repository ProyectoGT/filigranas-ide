/**
 * H2 / HALL-018: protector de cargas asíncronas por generación + `AbortController`.
 * Garantiza que respuestas tardías de una vista/proyecto anterior nunca sobrescriban
 * el estado actual del usuario al navegar rápido entre proyectos o destinos.
 */

export interface AsyncLoadToken {
  readonly generation: number;
  readonly signal: AbortSignal;
  isCurrent(): boolean;
}

export function createAsyncLoadGuard() {
  let generation = 0;
  let controller: AbortController | null = null;

  return {
    begin(): AsyncLoadToken {
      const previous = controller;
      generation += 1;
      const myGen = generation;
      const mine = new AbortController();
      controller = mine;
      // abort dispara listeners síncronos que pueden iniciar otra generación.
      previous?.abort();
      return {
        generation: myGen,
        signal: mine.signal,
        isCurrent: () => myGen === generation && !mine.signal.aborted,
      };
    },
    cancel(): void {
      generation += 1;
      const previous = controller;
      controller = null;
      previous?.abort();
    },
    currentGeneration: () => generation,
  };
}
