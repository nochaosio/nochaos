// Captures the portal snippet (/setup?method=k8s), exactly as the user
// copies it, and writes the version WITHOUT the key to manifests/portal-snippet.txt.
// Also takes a cropped screenshot of the code block.
import { writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { login } from './session.mjs';
import { browser, setupSnippet } from '../../../lib/ui.mjs';
import { crop } from '../../lib/shot.mjs';

const HERE = join(dirname(fileURLToPath(import.meta.url)), '..');
const c = await login();
const stub = { cleanups: [], onCleanup(fn) { this.cleanups.push(fn); } };
const { page } = await browser(stub, c);
const raw = await setupSnippet(page, 'k8s');
writeFileSync(join(HERE, 'manifests/portal-snippet.txt'), raw);
await crop(page, join(HERE, 'results/00-portal-snippet.png'), { selector: '.codeblock', maxHeight: 900 });
console.log(raw);
for (const fn of stub.cleanups) await fn();
