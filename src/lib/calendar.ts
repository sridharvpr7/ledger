/**
 * Returns the day that should be selected when opening or changing the calendar month.
 * The current local month opens on today; other months open on day one.
 */
export function getInitialSelectedCalendarDay(monthKey: string, today = new Date()): number {
  const match = /^(\d{4})-(\d{2})$/.exec(monthKey);
  if (!match) return today.getDate();

  const year = Number(match[1]);
  const month = Number(match[2]);
  if (month < 1 || month > 12) return today.getDate();

  return year === today.getFullYear() && month === today.getMonth() + 1
    ? today.getDate()
    : 1;
}
