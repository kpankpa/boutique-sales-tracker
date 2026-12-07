export function analyticsWindow(days = 14) {
  const requestedDays = Number(days) || 14;
  const windowDays = Math.max(1, Math.min(90, Math.floor(requestedDays)));
  const start = new Date();
  start.setUTCHours(0, 0, 0, 0);
  start.setUTCDate(start.getUTCDate() - windowDays + 1);
  return { windowDays, sinceDay: start.toISOString().slice(0, 10) };
}
