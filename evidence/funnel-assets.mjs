import https from 'node:https';
const host = 'audiet-pc.tail743b25.ts.net';
const ip = '103.84.155.217';
function get(pathname) {
  return new Promise((resolve) => {
    const req = https.request({ host: ip, port: 443, path: pathname, servername: host, method: 'GET', timeout: 20000, headers: { host, 'user-agent': 'Mozilla/5.0 verify' } }, (res) => {
      let n = 0; res.on('data', d => n += d.length); res.on('end', () => resolve({ path: pathname, status: res.statusCode, ct: res.headers['content-type'], bytes: n }));
    });
    req.on('error', e => resolve({ path: pathname, error: e.code || e.message }));
    req.on('timeout', () => { req.destroy(); resolve({ path: pathname, error: 'TIMEOUT' }); });
    req.end();
  });
}
function getText(pathname) {
  return new Promise((resolve) => {
    const req = https.request({ host: ip, port: 443, path: pathname, servername: host, method: 'GET', timeout: 20000, headers: { host, 'user-agent': 'Mozilla/5.0 verify' } }, (res) => {
      let b = ''; res.on('data', d => b += d); res.on('end', () => resolve(b));
    });
    req.on('error', () => resolve('')); req.on('timeout', () => { req.destroy(); resolve(''); }); req.end();
  });
}
const html = await getText('/');
const assets = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map(m => m[1]);
console.log('assets found:', JSON.stringify(assets));
for (const a of assets) console.log(JSON.stringify(await get(a)));
for (const p of ['/api/health','/api/stocks']) console.log(JSON.stringify(await get(p)));
