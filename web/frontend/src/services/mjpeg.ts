/**
 * Splits an MJPEG (multipart/x-mixed-replace) byte stream into JPEG frames.
 * Needs a Content-Length on every part, which the backend's stream sends.
 */
export function mjpegSplitter(onFrame: (jpg: Uint8Array<ArrayBuffer>) => void) {
  let buf = new Uint8Array(0);

  return (chunk: Uint8Array) => {
    const joined = new Uint8Array(buf.length + chunk.length);
    joined.set(buf);
    joined.set(chunk, buf.length);
    buf = joined;

    for (;;) {
      const body = bodyStart(buf);
      if (body < 0) return;
      const length = /content-length:\s*(\d+)/i.exec(new TextDecoder().decode(buf.subarray(0, body)));
      if (!length) throw new Error('MJPEG part without Content-Length');
      const end = body + Number(length[1]);
      if (buf.length < end) return;
      onFrame(buf.slice(body, end));
      buf = buf.slice(end);
    }
  };
}

/** Index just past the blank line that ends a part's headers, or -1. */
function bodyStart(b: Uint8Array) {
  for (let i = 3; i < b.length; i++) {
    if (b[i] === 10 && b[i - 1] === 13 && b[i - 2] === 10 && b[i - 3] === 13) return i + 1;
  }
  return -1;
}
