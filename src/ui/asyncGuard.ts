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
      controller?.abort();
      generation += 1;
      const myGen = generation;
      controller = new AbortController();
      return {
        generation: myGen,
        signal: controller.signal,
        isCurrent: () => myGen === generation && !controller?.signal.aborted,
      };
    },
    cancel(): void {
      generation += 1;
      controller?.abort();
      controller = null;
    },
    currentGeneration: () => generation,
  };
}
