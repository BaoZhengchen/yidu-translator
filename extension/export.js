// Keep valid, overlapping cues intact. Only a live caption without a usable
// end time gets a synthetic end, bounded by the next distinct start.
const MAX_SECONDS = Math.floor((Number.MAX_SAFE_INTEGER - 2000) / 1000);
const validTime = value => Number.isFinite(value) && value >= 0 && value <= MAX_SECONDS;
const two = n => String(n).padStart(2, '0');

function clock(seconds, showHours) {
  const hours = Math.floor(seconds / 3600);
  const parts = [two(Math.floor(seconds / 60) % 60), two(seconds % 60)];
  if (showHours || hours) parts.unshift(showHours ? two(hours) : String(hours));
  return parts.join(':');
}

export function formatTime(seconds) {
  return clock(validTime(seconds) ? Math.floor(seconds) : 0, false);
}

function srtTime(ms) {
  return clock(Math.floor(ms / 1000), true) + ',' + String(ms % 1000).padStart(3, '0');
}

function clean(value) {
  if (typeof value !== 'string') return '';
  // Remove empty lines so no text can accidentally start another SRT block.
  return value.split(/\r\n?|\n|\u2028|\u2029/)
    .map(line => line.replace(/\t/g, ' ').replace(/[\p{Cc}\u200b\u202a-\u202e\u2066-\u2069\ufeff]/gu, '').trim())
    .filter(Boolean).join('\n');
}

export function formatHistory(rows, format) {
  if (!['srt', 'translated', 'txt'].includes(format)) throw new RangeError('不支持该字幕格式。');
  const cues = [];
  for (const row of rows) {
    if (!validTime(row?.start)) continue;
    const original = clean(row.original);
    const translation = clean(row.translation);
    if (!original && !translation) continue;
    const text = format === 'translated' ? translation || original :
      translation && original && translation !== original ? original + '\n' + translation : original || translation;
    const start = Math.round(row.start * 1000);
    const end = validTime(row.end) && row.end > row.start
      ? Math.max(start + 1, Math.round(row.end * 1000)) : null;
    cues.push({ start, end, text });
  }
  cues.sort((a, b) => a.start - b.start);
  if (!cues.length) return '';
  if (format === 'txt') {
    return cues.map(cue => '[' + formatTime(cue.start / 1000) + '] ' + cue.text).join('\n\n') + '\n';
  }

  let nextStart = Infinity;
  const blocks = new Array(cues.length);
  for (let i = cues.length - 1; i >= 0; i--) {
    const { start, end, text } = cues[i];
    if (cues[i + 1]?.start > start) nextStart = cues[i + 1].start;
    const until = end ?? Math.min(start + 2000, nextStart);
    blocks[i] = [i + 1, srtTime(start) + ' --> ' + srtTime(until), text].join('\n');
  }
  return blocks.join('\n\n') + '\n';
}
