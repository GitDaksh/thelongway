import { build } from 'esbuild'; import fs from 'fs';
import crypto from 'crypto'; const dev = process.argv.includes('--dev');
const DV = {}, walk = d => { for (const f of fs.readdirSync('public/data/' + d, { withFileTypes: true })) f.isDirectory() ? walk(d + f.name + '/') : DV[d + f.name] = crypto.createHash('md5').update(fs.readFileSync('public/data/' + d + f.name)).digest('hex').slice(0, 7); }; walk('');
const define = { __DV__: JSON.stringify(DV) };
await build({ entryPoints: { game: 'src/main.js' }, bundle: true, format: 'esm', target: 'chrome120', outdir: 'public', minify: !dev, sourcemap: false, logLevel: 'warning', define });
if (fs.existsSync('src/worker.js')) await build({ entryPoints: { worker: 'src/worker.js' }, bundle: true, format: 'esm', target: 'chrome120', outdir: 'public', minify: !dev, logLevel: 'warning', define });
fs.copyFileSync('src/index.html', 'public/index.html'); fs.copyFileSync('src/game.css', 'public/game.css'); console.log('built', (fs.statSync('public/game.js').size / 1024 | 0) + ' KB');
