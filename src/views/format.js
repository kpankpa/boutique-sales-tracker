export function money(value) {
  return `GHS ${Number(value || 0).toFixed(2)}`;
}

export function dateTime(value) {
  if (!value) return '-';
  const normalized = String(value).replace(' ', 'T');
  const date = new Date(normalized.endsWith('Z') ? normalized : `${normalized}Z`);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleString('en-GB', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit'
  });
}

export function formatDeliveryLabel(value) {
  const raw = String(value ?? '')
    .replace(/\s*[,|:-]?\s*(?:delivery\s+)?fee\s+(?:to be\s+)?confirmed\s+(?:on|via)\s+whatsapp\b/ig, '')
    .replace(/\s*[,|:-]?\s*(?:confirmed|to be confirmed)\s+(?:on|via)\s+whatsapp\b/ig, '')
    .trim();
  if (!raw) return '';
  const parts = raw
    .split(/\s+[\u2013\u2014-]\s+/)
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length < 2) return raw;
  return `${parts[0]}, ${parts.slice(1).join(', ')}`;
}
