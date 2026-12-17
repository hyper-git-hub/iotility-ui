/** Title Case for API enum values: "false_positive" → "False Positive", "dashcam" → "DashCam". */
export function violationLabel(value: string | null | undefined): string {
  const key = violationKey(value);
  const special: Record<string, string> = { dashcam: 'DashCam', false_positive: 'False Positive' };
  return special[key] ?? key.split('_').filter(Boolean).map((word) => word[0].toUpperCase() + word.slice(1)).join(' ');
}

/** The API's lowercase form of a label or value: "False Positive" → "false_positive", "DashCam" → "dashcam". */
export function violationKey(value: string | null | undefined): string {
  return String(value ?? '').trim().toLowerCase().replace(/[\s-]+/g, '_');
}

/** Money in the row/summary currency (ISO code or symbol); the screen's £ when none is sent. */
export function formatViolationMoney(amount: number, currency?: string | null): string {
  const code = currency?.trim() ?? '';
  if (/^[A-Za-z]{3}$/.test(code)) {
    try {
      return new Intl.NumberFormat('en-GB', {
        style: 'currency',
        currency: code.toUpperCase(),
        minimumFractionDigits: 0,
        maximumFractionDigits: 2,
      }).format(amount);
    } catch {
      /* not an ISO code: shown as a prefix below */
    }
  }
  const prefix = code || '£';
  return `${prefix}${prefix.length > 1 ? ' ' : ''}${amount.toLocaleString('en-GB', { maximumFractionDigits: 2 })}`;
}

