/** Tema de Monaco elegido por la interfaz activa; se lee al crear editores y se aplica a los ya abiertos. */
export type MonacoThemeName = 'filigranas-dark' | 'filigranas-light' | 'contraluz-dark' | 'contraluz-light' | 'contraluz-negro';
/** Temas reales de la interfaz (Claro, Noche y Negro intenso). */
export type UiThemeId = 'claro' | 'noche' | 'negro';
let current: MonacoThemeName = 'filigranas-dark';
export const monacoThemeName = () => current;
export const setMonacoThemeName = (name: MonacoThemeName) => { current = name; };
/** Cada tema real tiene el suyo: Negro intenso no hereda el grafito de Noche. Lo desconocido cae en Claro, como la interfaz. */
export const monacoThemeFor = (t: UiThemeId): MonacoThemeName =>
  t === 'noche' ? 'contraluz-dark' : t === 'negro' ? 'contraluz-negro' : 'contraluz-light';
