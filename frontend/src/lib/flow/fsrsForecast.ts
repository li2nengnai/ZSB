export interface ForecastBucket {
  dayOffset: number;
  label: string;
  count: number;
}

const weekdays = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];

export function getStudyDayStart(now: Date, rolloverHour: number): Date {
  const start = new Date(now);
  if (start.getHours() < rolloverHour) start.setDate(start.getDate() - 1);
  start.setHours(rolloverHour, 0, 0, 0);
  return start;
}

export function forecastDue(
  cards: Array<{ fsrs_state?: { state: string; due_at: string } | null }>, now: Date, rolloverHour = 4,
): ForecastBucket[] {
  const start = getStudyDayStart(now, rolloverHour);
  const buckets: ForecastBucket[] = [{ dayOffset: -1, label: "逾期", count: 0 }];
  const boundaries: number[] = [];
  for (let dayOffset = 0; dayOffset <= 7; dayOffset++) {
    const date = new Date(start);
    date.setDate(start.getDate() + dayOffset);
    date.setHours(rolloverHour, 0, 0, 0);
    boundaries.push(date.getTime());
    if (dayOffset === 7) break;
    const label = dayOffset === 0 ? "今天" : dayOffset === 1 ? "明天" : weekdays[date.getDay()];
    buckets.push({ dayOffset, label, count: 0 });
  }
  for (const { fsrs_state } of cards) {
    if (!fsrs_state || fsrs_state.state === "new") continue;
    const due = Date.parse(fsrs_state.due_at);
    const bucket = boundaries.findIndex((boundary) => due < boundary);
    if (bucket >= 0) buckets[bucket].count++;
  }
  return buckets;
}
