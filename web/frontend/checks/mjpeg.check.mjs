// Run with `npm run check` (Node 23.6+, which imports TypeScript directly).
import assert from 'node:assert/strict';
import { mjpegSplitter } from '../src/services/mjpeg.ts';

const part = (body) => `--frame\r\nContent-Type: image/jpeg\r\nContent-Length: ${body.length}\r\n\r\n${body}\r\n`;
const bodies = ['first', 'with\r\n\r\ninside', 'third'];
const stream = new TextEncoder().encode(bodies.map(part).join(''));

// Frames must come out whole however the network cuts the stream.
for (const size of [1, 7, stream.length]) {
  const got = [];
  const feed = mjpegSplitter((jpg) => got.push(new TextDecoder().decode(jpg)));
  for (let i = 0; i < stream.length; i += size) feed(stream.subarray(i, i + size));
  assert.deepEqual(got, bodies, `chunks of ${size}`);
}

assert.throws(() => mjpegSplitter(() => {})(new TextEncoder().encode('--frame\r\n\r\n')));
console.log('mjpeg OK');
