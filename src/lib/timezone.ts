// All timestamps are stored as UTC ISO strings and displayed in America/Los_Angeles (Las Vegas PT)
// showing BOTH 12-hour AM/PM and 24-hour formats to prevent 11:59 AM vs 11:59 PM errors.

export const LAS_VEGAS_TZ = 'America/Los_Angeles';

function getParts(dateInput: string | Date) {
  const date = typeof dateInput === 'string' ? new Date(dateInput) : dateInput;
  if (Number.isNaN(date.getTime())) {
    return null;
  }

  const dtfDate = new Intl.DateTimeFormat('en-US', {
    timeZone: LAS_VEGAS_TZ,
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });

  const dtf12 = new Intl.DateTimeFormat('en-US', {
    timeZone: LAS_VEGAS_TZ,
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });

  const dtf24 = new Intl.DateTimeFormat('en-US', {
    timeZone: LAS_VEGAS_TZ,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });

  const datePart = dtfDate.format(date);
  const time12 = dtf12.format(date);
  let time24 = dtf24.format(date);
  if (time24.startsWith('24:')) {
    time24 = '00:' + time24.slice(3);
  }

  return { datePart, time12, time24, date };
}

/**
 * Formats a UTC timestamp into Las Vegas PT with BOTH 12h AM/PM and 24h formats.
 * Example: "Sun, Nov 29, 2026 • 11:59 PM (23:59) PT"
 */
export function formatLasVegasPT(dateInput?: string | Date | null): string {
  if (!dateInput) return 'TBD';
  const parts = getParts(dateInput);
  if (!parts) return 'Invalid Date';
  return `${parts.datePart} • ${parts.time12} (${parts.time24}) PT`;
}

export function formatLasVegasDateOnly(dateInput?: string | Date | null): string {
  if (!dateInput) return 'TBD';
  const parts = getParts(dateInput);
  if (!parts) return 'Invalid Date';
  return parts.datePart;
}

export function formatLasVegasTimeBoth(dateInput?: string | Date | null): string {
  if (!dateInput) return 'TBD';
  const parts = getParts(dateInput);
  if (!parts) return 'Invalid Date';
  return `${parts.time12} (${parts.time24}) PT`;
}

export function formatLasVegasDateKey(dateInput?: string | Date | null): string {
  if (!dateInput) return 'Unscheduled';
  const date = typeof dateInput === 'string' ? new Date(dateInput) : dateInput;
  if (Number.isNaN(date.getTime())) return 'Unscheduled';
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: LAS_VEGAS_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

/**
 * Converts a Las Vegas local date+time string ("2026-11-29T23:59") to UTC ISO string.
 * Handles PST/PDT accurately using Intl offset probing.
 */
export function lasVegasLocalToUtcIso(localDateTime: string): string {
  const match = String(localDateTime || '').match(
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/
  );
  if (!match) throw new Error('Enter a valid local date and time in YYYY-MM-DDTHH:mm format.');
  const [, y, m, d, hh, mm, ss = '0'] = match;
  const parts = [y, m, d, hh, mm, ss].map(Number);
  const [year, month, day, hour, minute, second] = parts;
  const localMs = Date.UTC(year, month - 1, day, hour, minute, second);
  const calendar = new Date(localMs);
  if (
    calendar.getUTCFullYear() !== year || calendar.getUTCMonth() !== month - 1 ||
    calendar.getUTCDate() !== day || calendar.getUTCHours() !== hour ||
    calendar.getUTCMinutes() !== minute || calendar.getUTCSeconds() !== second
  ) {
    throw new Error('The local calendar date or time is invalid.');
  }

  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: LAS_VEGAS_TZ,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
    hourCycle: 'h23',
  });
  const zonedParts = (date: Date) => {
    const values: Record<string, number> = {};
    for (const part of formatter.formatToParts(date)) {
      if (part.type !== 'literal') values[part.type] = Number(part.value);
    }
    return values;
  };
  const offsetAt = (date: Date) => {
    const value = zonedParts(date);
    return Date.UTC(
      value.year, value.month - 1, value.day,
      value.hour, value.minute, value.second
    ) - date.getTime();
  };
  const matchesInput = (date: Date) => {
    const value = zonedParts(date);
    return value.year === year && value.month === month && value.day === day &&
      value.hour === hour && value.minute === minute && value.second === second;
  };

  // Probe both sides of nearby DST transitions. Exactly one valid candidate is
  // safe; zero means a DST gap and two means an ambiguous repeated hour.
  const offsets = new Set<number>();
  for (const days of [-2, -1, 0, 1, 2]) {
    offsets.add(offsetAt(new Date(localMs + days * 86_400_000)));
  }
  const candidates = Array.from(offsets)
    .map((offset) => new Date(localMs - offset))
    .filter((date, index, all) =>
      matchesInput(date) && all.findIndex((other) => other.getTime() === date.getTime()) === index
    )
    .sort((a, b) => a.getTime() - b.getTime());
  if (candidates.length === 0) {
    throw new Error('That local time does not exist because of a daylight-saving transition.');
  }
  if (candidates.length > 1) {
    throw new Error('That local time occurs twice because of a daylight-saving transition; choose an unambiguous time.');
  }
  return candidates[0].toISOString();
}


/**
 * Season end values are inclusive. New rows use 11:59:59 PT; legacy rows often
 * use 11:59:00 PT for the same displayed final minute. Return an exclusive
 * bound so the final minute/second is not dropped by API date filters.
 * Exact midnight/other exclusive boundaries are left unchanged.
 */
export function getSeasonWindowEndExclusiveMs(value: string | Date): number {
  const date = value instanceof Date ? new Date(value) : new Date(value);
  const ms = date.getTime();
  if (!Number.isFinite(ms)) return Number.NaN;
  if (date.getUTCMinutes() !== 59) return ms;
  return ms + (date.getUTCSeconds() === 0 ? 60_000 : 1_000);
}

export function isWithinSeasonWindow(
  value: string | Date,
  startAtPt: string | Date,
  endAtPt: string | Date
): boolean {
  const time = value instanceof Date ? value.getTime() : new Date(value).getTime();
  const start = startAtPt instanceof Date ? startAtPt.getTime() : new Date(startAtPt).getTime();
  const endExclusive = getSeasonWindowEndExclusiveMs(endAtPt);
  return Number.isFinite(time) && Number.isFinite(start) && Number.isFinite(endExclusive) &&
    time >= start && time < endExclusive;
}

export function formatCurrency(amount: number, currency = 'USD'): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency,
    maximumFractionDigits: amount % 1 === 0 ? 0 : 2,
  }).format(amount);
}

export function formatSignedCurrency(amount: number, currency = 'USD'): string {
  const abs = formatCurrency(Math.abs(amount), currency);
  if (amount > 0) return `+${abs}`;
  if (amount < 0) return `-${abs}`;
  return formatCurrency(0, currency);
}

export function formatSignedPct(pct: number): string {
  const fixed = Math.abs(pct).toFixed(2);
  if (pct > 0) return `+${fixed}%`;
  if (pct < 0) return `-${fixed}%`;
  return '0.00%';
}


export interface EndMismatch {
  kind: 'none' | 'ampm' | 'date';
  message: string;
}

// Compares a season record's end time with Shopify's end time.
// Small gaps (up to 13h) are AM/PM-style mistakes; bigger gaps are wrong end dates.
export function describeEndMismatch(
  intended?: string | null,
  actual?: string | null
): EndMismatch {
  if (!intended || !actual) return { kind: 'none', message: '' };
  const a = new Date(intended).getTime();
  const b = new Date(actual).getTime();
  if (!Number.isFinite(a) || !Number.isFinite(b) || a === b) return { kind: 'none', message: '' };

  const diffMs = b - a;
  const direction = diffMs < 0 ? 'early' : 'late';
  const absHours = Math.abs(diffMs) / 3_600_000;
  const hoursLabel = `${Number(absHours.toFixed(2))}h`;
  if (absHours <= 13) {
    return {
      kind: 'ampm',
      message: `AM/PM Mismatch Alert! Shopify ends ${hoursLabel} ${direction} vs Season Record.`,
    };
  }
  return {
    kind: 'date',
    message: `End date/time mismatch! Shopify ends ${hoursLabel} ${direction} vs Season Record.`,
  };
}
