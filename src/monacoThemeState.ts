/** Tema de Monaco elegido por la interfaz activa; se lee al crear editores y se aplica a los ya abiertos. */
export type MonacoThemeName = 'filigranas-dark' | 'filigranas-light' | 'contraluz-dark' | 'contraluz-light';
/** Temas reales de la interfaz (Claro y Oscuro). */
export type UiThemeId = 'claro' | 'noche';
let current: MonacoThemeName = 'filigranas-dark';
export const monacoThemeName = () => current;
export const setMonacoThemeName = (name: MonacoThemeName) => { current = name; };
/** Lo desconocido cae en Claro, como la interfaz. */
export const monacoThemeFor = (t: UiThemeId): MonacoThemeName =>
  t === 'noche' ? 'contraluz-dark' : 'contraluz-light';
