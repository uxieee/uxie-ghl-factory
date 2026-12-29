// The frames of a Connect stream with JSON (application/connect+json): one flag byte, four bytes for the length (the largest first), then the JSON.
// Flag 0 is a message. Flag 2 is the end, and it must come: its JSON may hold an error. A frame that is compressed (flag 1 or 3) is none that this reader knows. Nothing but "metadata" may stand in the end beside an error.
// A stream is read as a whole or not at all: a cut-off answer is a fault, never the part that came through.
export const FRAMES_TYPE = 'application/connect+json';
/** The largest answer that is read. A page with its CSS has some ten thousand letters. */
export const MOST_FRAME_BYTES = 8_000_000;
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v), strict = (bytes) => new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);

/** One message as one frame. */
export function frameOf(message) {
  const text = Buffer.from(JSON.stringify(message), 'utf8'), head = Buffer.alloc(5); head.writeUInt32BE(text.length, 1); return Buffer.concat([head, text]);
}

/** Every message of an answer: {events} when the stream came to its end, {events, error: {code, message}} when the end says an error, or {fault} when it cannot be read as a whole. */
export function framesOf(bytes) {
  const all = Buffer.from(bytes.buffer ?? bytes, bytes.byteOffset ?? 0, bytes.byteLength), events = [];
  for (let at = 0; at < all.length;) {
    if (all.length - at < 5) return { fault: 'the answer was cut off' };
    const flag = all[at], size = all.readUInt32BE(at + 1), from = at + 5;
    if (flag !== 0 && flag !== 2) return { fault: `a frame has the flag ${flag}, which this tool cannot read (it can be compressed)` };
    if (size > all.length - from) return { fault: 'the answer was cut off: a frame is shorter than it says' };
    let json; try { json = JSON.parse(strict(all.subarray(from, from + size)) || '{}'); } catch { return { fault: 'a frame holds no JSON in clean UTF-8' }; }
    if (!isObj(json)) return { fault: 'a frame holds no message' };
    at = from + size;
    if (flag === 0) { events.push(json); continue; }
    if (at !== all.length) return { fault: 'something stands behind the end of the answer' };
    if (Object.keys(json).every((k) => k === 'metadata')) return { events };
    const e = isObj(json.error) ? json.error : { code: json.code, message: typeof json.error === 'string' ? json.error : json.message }, text = (v, most) => (typeof v === 'string' ? v.slice(0, most) : ''); return { events, error: { code: text(e.code, 60) || 'unknown', message: text(e.message, 300) } };
  }
  return { fault: 'the answer was cut off: its end did not come' };
}
