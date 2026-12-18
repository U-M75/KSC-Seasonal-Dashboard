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
  if (!localDateTime) return new Date().toISOString();
  const [datePart, timePart = '00:00'] = localDateTime.split('T');
  const [y, m, d] = datePart.split('-').map(Number);
  const [hh, mm] = timePart.split(':').map(Number);

  // Start with UTC guess and adjust by actual America/Los_Angeles offset at that instant
  const utcGuess = new Date(Date.UTC(y, m - 1, d, hh, mm, 0));
  const tzString = utcGuess.toLocaleString('en-US', { timeZone: LAS_VEGAS_TZ });
  const tzAsUtc = new Date(tzString);
  const offsetMs = utcGuess.getTime() - tzAsUtc.getTime();
  return new Date(utcGuess.getTime() + offsetMs).toISOString();
}

export function formatCurrency(amount: number): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: amount % 1 === 0 ? 0 : 2,
  }).format(amount);
}

export function formatSignedCurrency(amount: number): string {
  const abs = formatCurrency(Math.abs(amount));
  if (amount > 0) return `+${abs}`;
  if (amount < 0) return `-${abs}`;
  return '$0';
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
  if (Number.isNaN(a) || Number.isNaN(b)) return { kind: 'none', message: '' };
  const diffHours = Math.round((b - a) / 3600000);
  if (diffHours === 0) return { kind: 'none', message: '' };

  const direction = diffHours < 0 ? 'early' : 'late';
  const absHours = Math.abs(diffHours);
  if (absHours <= 13) {
    return {
      kind: 'ampm',
      message: `AM/PM Mismatch Alert! Shopify ends ${absHours}h ${direction} vs Season Record.`,
    };
  }
  const days = Math.round(absHours / 24);
  return {
    kind: 'date',
    message: `End date mismatch! Shopify ends ${days} day${days === 1 ? '' : 's'} ${direction} vs Season Record.`,
  };
}
