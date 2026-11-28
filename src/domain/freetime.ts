export interface Busy { start: Date; end: Date; label: string }
export interface Gap { start: Date; end: Date; minutes: number }

/** Free gaps of at least minMinutes between dayStart and dayEnd, given busy blocks (may overlap). */
export function freeGaps(dayStart: Date, dayEnd: Date, busy: Busy[], minMinutes = 30): Gap[] {
  const blocks = busy
    .map((b) => ({ start: Math.max(b.start.getTime(), dayStart.getTime()), end: Math.min(b.end.getTime(), dayEnd.getTime()) }))
    .filter((b) => b.end > b.start)
    .sort((a, b) => a.start - b.start);
  const gaps: Gap[] = [];
  let cursor = dayStart.getTime();
  const push = (s: number, e: number) => {
    const minutes = Math.round((e - s) / 60000);
    if (minutes >= minMinutes) gaps.push({ start: new Date(s), end: new Date(e), minutes });
  };
  for (const b of blocks) {
    if (b.start > cursor) push(cursor, b.start);
    cursor = Math.max(cursor, b.end);
  }
  if (dayEnd.getTime() > cursor) push(cursor, dayEnd.getTime());
  return gaps;
}
