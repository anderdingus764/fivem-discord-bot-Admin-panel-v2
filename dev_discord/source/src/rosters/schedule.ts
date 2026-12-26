export function lastDaily(now: number, hour: number): number {
  const d = new Date(now);
  d.setHours(hour, 0, 0, 0);
  if (d.getTime() > now) d.setDate(d.getDate() - 1);
  return d.getTime();
}

export function lastWeekly(now: number, hour: number, weekday: number): number {
  const d = new Date(lastDaily(now, hour));
  while (d.getDay() !== weekday) d.setDate(d.getDate() - 1);
  return d.getTime();
}

export function nextWeekly(now: number, hour: number, weekday: number): number {
  const d = new Date(lastWeekly(now, hour, weekday));
  d.setDate(d.getDate() + 7);
  return d.getTime();
}
