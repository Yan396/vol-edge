import { getStore } from '@netlify/blobs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';

const file = '.vol-edge-alerts/paper.json';
const store = getStore({
  name: 'vol-edge-private-forward',
  siteID: process.env.NETLIFY_SITE_ID,
  token: process.env.NETLIFY_AUTH_TOKEN,
  consistency: 'strong',
});
const key = 'straddles-v1';
if (process.argv[2] === 'load') {
  const data = await store.get(key, { type: 'json' });
  await mkdir('.vol-edge-alerts', { recursive: true });
  await writeFile(file, JSON.stringify(data ?? {}));
} else if (process.argv[2] === 'save') {
  await store.setJSON(key, JSON.parse(await readFile(file, 'utf8')));
} else {
  throw new Error('Expected load or save');
}
