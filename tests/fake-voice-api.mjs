// Local stand-ins for Sarvam and ElevenLabs, for tests. Logs every request.
import http from 'node:http'; import fs from 'node:fs';
const wav = fs.readFileSync(new URL('./fixtures/tone.wav', import.meta.url)).toString('base64'); const mp3 = fs.readFileSync(new URL('./fixtures/tone.mp3', import.meta.url));
const log = [];
let sttTurn = 0;
http.createServer((req, res) => {
  let body = []; req.on('data', (c) => body.push(c)); req.on('end', () => {
    const buf = Buffer.concat(body);
    const entry = { t: Date.now(), path: req.url, key: req.headers['api-subscription-key'] || req.headers['xi-api-key'] || null, bytes: buf.length };
    if (req.url === '/log') { res.setHeader('content-type','application/json'); return res.end(JSON.stringify(log)); }
    if (req.url.startsWith('/speech-to-text')) {
      sttTurn++;
      entry.form = { hasFile: buf.includes(Buffer.from('name="file"')), lang: /name="language_code"\r\n\r\n(\w+)/.exec(buf.toString('latin1'))?.[1], model: /name="model"\r\n\r\n([\w:.]+)/.exec(buf.toString('latin1'))?.[1] };
      log.push(entry);
      const hindi = sttTurn % 2 === 0;
      res.setHeader('content-type','application/json');
      return res.end(JSON.stringify(hindi ? { transcript: 'Nova, तुम्हें किस पर शक है?', language_code: 'hi-IN' } : { transcript: 'Hey Byte, who do you think is lying?', language_code: 'en-IN' }));
    }
    if (req.url.startsWith('/text-to-speech')) { entry.json = JSON.parse(buf.toString()); log.push(entry); res.setHeader('content-type','application/json'); return res.end(JSON.stringify({ request_id: 'x', audios: [wav] })); }
    if (req.url.startsWith('/v1/speech-to-text')) {
      sttTurn++;
      const t = buf.toString('latin1');
      entry.form = { hasFile: buf.includes(Buffer.from('name="file"')), model: /name="model_id"\r\n\r\n([\w:.]+)/.exec(t)?.[1], lang: /name="language_code"/.test(t) ? 'set' : 'auto' };
      log.push(entry);
      const hindi = sttTurn % 2 === 0;
      res.setHeader('content-type','application/json');
      return res.end(JSON.stringify(hindi ? { text: 'Nova, तुम्हें किस पर शक है?', language_code: 'hin', language_probability: 0.97 } : { text: 'Hey Byte, who do you think is lying?', language_code: 'eng', language_probability: 0.98 }));
    }
    if (req.url.startsWith('/v1/voices')) { log.push(entry); res.setHeader('content-type','application/json'); return res.end(JSON.stringify({ voices: [{ voice_id: 'EL_A' }, { voice_id: 'EL_B' }, { voice_id: 'EL_C' }] })); }
    if (req.url.startsWith('/v1/text-to-speech/')) { entry.json = JSON.parse(buf.toString()); log.push(entry); res.setHeader('content-type','audio/mpeg'); return res.end(mp3); }
    res.statusCode = 404; res.end();
  });
}).listen(3999, () => console.log('fake api on 3999'));
