import https from 'node:https';
const host = 'audiet-pc.tail743b25.ts.net';

function getViaIp(ip, pathname, servername) {
  return new Promise((resolve) => {
    let cert = null;
    const req = https.request({ host: ip, port: 443, path: pathname, servername, method: 'GET', timeout: 15000,
      headers: { host: servername, 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) deployment-verify' } }, (res) => {
      let body = '';
      res.on('data', d => body += d.toString('utf8'));
      res.on('end', () => resolve({ status: res.statusCode, ct: res.headers['content-type'], len: body.length,
        issuer: cert && cert.issuer && (cert.issuer.O || cert.issuer.CN), subject: cert && cert.subject && cert.subject.CN,
        alt: cert && cert.subjectaltname, body: body.slice(0, 400) }));
    });
    req.on('socket', (s) => { s.on('secureConnect', () => { cert = s.getPeerCertificate(); }); });
    req.on('error', e => resolve({ error: e.code || e.message }));
    req.on('timeout', () => { req.destroy(); resolve({ error: 'TIMEOUT' }); });
    req.end();
  });
}

const ips = ['103.84.155.217','103.84.155.153'];
for (const ip of ips) console.log('via', ip, '/api/health =>', JSON.stringify(await getViaIp(ip, '/api/health', host)));
const page = await getViaIp(ips[0], '/', host);
console.log('via', ips[0], '/ =>', JSON.stringify({ status: page.status, ct: page.ct, len: page.len, issuer: page.issuer, subject: page.subject, alt: page.alt }));
console.log('body head:', (page.body || '').replace(/\s+/g, ' ').slice(0, 300));
