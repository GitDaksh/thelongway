import { build } from 'esbuild'; import fs from 'fs';
const dev = process.argv.includes('--dev');
await build({ entryPoints: { game: 'src/main.js' }, bundle: true, format: 'esm', target: 'chrome120', outdir: 'public', minify: !dev, sourcemap: false, logLevel: 'warning' });
if (fs.existsSync('src/worker.js')) await build({ entryPoints: { worker: 'src/worker.js' }, bundle: true, format: 'esm', target: 'chrome120', outdir: 'public', minify: !dev, logLevel: 'warning' });
fs.copyFileSync('src/index.html', 'public/index.html'); fs.copyFileSync('src/game.css', 'public/game.css'); console.log('built', (fs.statSync('public/game.js').size / 1024 | 0) + ' KB');
