import './style.css';
import { APP_NAME } from '@valer/core';

const app = document.querySelector<HTMLDivElement>('#app');

if (app) {
  app.innerHTML = `
    <main class="container">
      <h1>${APP_NAME}</h1>
      <p>Fase 0 — monorepo (web · api · worker) a funcionar.</p>
    </main>
  `;
}
