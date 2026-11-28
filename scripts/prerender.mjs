import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const rootDir = process.cwd();
const distDir = path.join(rootDir, 'dist');
const ssrDir = path.join(rootDir, 'dist-ssr');
const htmlPath = path.join(distDir, 'index.html');
const entryPath = path.join(ssrDir, 'entry-server.js');

const { render } = await import(pathToFileURL(entryPath).href);
const appHtml = render();

const template = fs.readFileSync(htmlPath, 'utf8');
const target = '<div id="root"></div>';
if (!template.includes(target)) {
  throw new Error('No se encontró <div id="root"></div> en dist/index.html');
}

const finalHtml = template.replace(target, `<div id="root">${appHtml}</div>`);
fs.writeFileSync(htmlPath, finalHtml, 'utf8');
fs.rmSync(ssrDir, { recursive: true, force: true });

const plainText = appHtml.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const wordCount = plainText.split(' ').filter(Boolean).length;
console.log(`Prerrenderizado completado en dist/index.html (${wordCount} palabras, ${finalHtml.length} bytes)`);
