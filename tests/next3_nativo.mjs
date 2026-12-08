// Servidor del recorrido nativo de Next 3 con perfil aislado (dos fases: antes y después de reiniciar).
// FILIGRANAS_NEXT3_RESULTADO=/tmp/r.json FILIGRANAS_NEXT3_RAIZ=/tmp/raiz node tests/next3_nativo.mjs
// y después, desde el repositorio, para cada fase (1 y 2):
// tauri dev --no-watch --config '{"identifier":"com.filigranas.ide.next3prueba","build":{"devUrl":"http://127.0.0.1:14583/__next3?fase=1","beforeDevCommand":null}}'
// La fase 1 envía un turno real (gasto mínimo) que pide un permiso de escritura.
import { readFile, rename, writeFile } from 'node:fs/promises';
import { createServer } from 'vite';

const output = process.env.FILIGRANAS_NEXT3_RESULTADO;
const raiz = process.env.FILIGRANAS_NEXT3_RAIZ;
if (!output || !raiz) throw new Error('Indica FILIGRANAS_NEXT3_RESULTADO y FILIGRANAS_NEXT3_RAIZ');

const server = await createServer({
  server: { host: '127.0.0.1', port: 14583, strictPort: true },
  define: { __NEXT3_RAIZ__: JSON.stringify(raiz) },
  plugins: [{
    name: 'next3-nativo',
    configureServer(vite) {
      vite.middlewares.use('/__next3_log', async (request, response) => {
        let body = '';
        for await (const chunk of request) body += chunk;
        console.log('[webview]', body);
        response.writeHead(204).end();
      });
      vite.middlewares.use('/__next3_resultado', async (request, response) => {
        let body = '';
        for await (const chunk of request) body += chunk;
        const fase = JSON.parse(body);
        let prev = {};
        try { prev = JSON.parse(await readFile(output, 'utf8')); } catch { /* primera fase */ }
        await writeFile(output + '.tmp', JSON.stringify({ ...prev, ['fase' + fase.fase]: fase }, null, 2) + '\n');
        await rename(output + '.tmp', output);
        response.writeHead(204).end();
      });
      vite.middlewares.use('/__next3', async (request, response, next) => {
        if (request.url && !request.url.startsWith('/?') && request.url !== '/') return next();
        const template = await readFile('index.html', 'utf8');
        const html = await vite.transformIndexHtml('/__next3', template.replace(
          '<script type="module" src="/src/main.ts"></script>',
          '<script type="module" src="/src/main.ts"></script>\n    <script type="module" src="/tests/next3_nativo_webview.ts"></script>',
        ));
        response.writeHead(200, { 'content-type': 'text/html' }).end(html);
      });
    },
  }],
});
await server.listen();
console.log('next3 nativo escuchando en http://127.0.0.1:14583/__next3');
