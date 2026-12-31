/** Movimiento reducido (`calm`) y Calma (`calma`) son ajustes distintos; cualquiera de los dos para las animaciones. */
export const sinMovimiento = (root: Element = document.documentElement): boolean =>
  root.classList.contains('calm') || root.classList.contains('calma');
