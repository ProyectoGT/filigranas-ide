// AmbientField · Contraluz VI: mesa de dibujo junto a una ventana.
// Respeta Calma y prefers-reduced-motion sin coste de CPU cuando está en reposo.
import type { Component } from 'solid-js';

export const AmbientField: Component = () => (
  <div id="desk" aria-hidden="true">
    <div class="desk-light" />
    <div class="desk-dots" />
  </div>
);
