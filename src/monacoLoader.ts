// Monaco pesa: se carga la primera vez que se abre un archivo o un diff.
type MonacoModule = typeof import('./monaco');

let loading: Promise<MonacoModule> | null = null;
let instance: MonacoModule | null = null;
// Una función aparte: en el build Vite mete lo encadenado a `import()` dentro de su precarga, y un
// `catch` ahí no vería los fallos de la hoja de estilos.
const pedir = () => import('./monaco');
/** Hojas que no cargaron. Vite no vuelve a pedirlas, y sin ellas Monaco se montaría sin estilos. */
const hojasRotas = new Set<HTMLLinkElement>();
const anotarRota = (e: Event) => { if (e.target instanceof HTMLLinkElement && e.target.rel === 'stylesheet') hojasRotas.add(e.target); };
const repetirHoja = (rota: HTMLLinkElement) => new Promise<void>((ok, mal) => {
  const hoja = rota.cloneNode() as HTMLLinkElement;
  hoja.onload = () => ok();
  hoja.onerror = () => mal(new Error(`No se pudo cargar ${hoja.href}`));
  rota.replaceWith(hoja);
});
async function cargar() {
  document.addEventListener('error', anotarRota, true);
  try {
    const rotas = [...hojasRotas];
    hojasRotas.clear();
    await Promise.all(rotas.map(repetirHoja));
    return (instance = await pedir());
  } catch (e) { loading = null; throw e; }
  finally { document.removeEventListener('error', anotarRota, true); }
}
/** Un fallo no se guarda: la siguiente llamada vuelve a intentarlo. */
export const loadMonaco = () => (loading ??= cargar());
/** El módulo si ya se cargó; nunca lo carga. */
export const monacoIfLoaded = () => instance;

export const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');
