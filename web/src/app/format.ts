// Numbers as the app shows them.
// License: GNU AGPL, version 3 or later.

/** Bytes as iOS shows them (powers of 1000): "1.2 MB". */
export function formatBytes(bytes: number): string {
  const units = ["bytes", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000;
    unit++;
  }
  const digits = unit === 0 || value >= 100 ? 0 : 1;
  return `${value.toFixed(digits)} ${units[unit]}`;
}

/** "1 note", "20 notes". */
export function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** One decimal, without a trailing ".0". */
function oneDecimal(value: number): string {
  return String(Math.round(value * 10) / 10);
}

/** A time span as Anki's answer buttons say it: "45s", "10m", "3h", "4d", "1.5mo", "2.2y". */
export function formatSpan(seconds: number): string {
  const s = Math.max(0, seconds);
  const day = 86_400;
  if (s < 60) {
    return `${Math.round(s)}s`;
  }
  if (s < 3600) {
    return `${oneDecimal(s / 60)}m`;
  }
  if (s < day) {
    return `${oneDecimal(s / 3600)}h`;
  }
  if (s < 30 * day) {
    return `${oneDecimal(s / day)}d`;
  }
  if (s < 365 * day) {
    return `${oneDecimal(s / (30 * day))}mo`;
  }
  return `${oneDecimal(s / (365 * day))}y`;
}

/** How long an answer took: "3.5s", "1.5m". */
export function formatSeconds(seconds: number): string {
  return seconds < 60 ? `${oneDecimal(Math.max(0, seconds))}s` : formatSpan(seconds);
}
