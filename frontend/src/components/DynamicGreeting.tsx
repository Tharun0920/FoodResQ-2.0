import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { GreetingRanges } from '../lib/api';

const DEFAULT_RANGES: GreetingRanges = {
  morning_start: 5,
  afternoon_start: 12,
  evening_start: 17,
};

export function resolveGreetingPeriod(
  now: Date,
  ranges: GreetingRanges = DEFAULT_RANGES,
): 'morning' | 'afternoon' | 'evening' {
  try {
    const hour = now.getHours();
    if (Number.isNaN(hour) || hour < 0 || hour > 23) return 'morning';
    const mStart = Number.isFinite(ranges.morning_start) ? ranges.morning_start : 5;
    const aStart = Number.isFinite(ranges.afternoon_start) ? ranges.afternoon_start : 12;
    const eStart = Number.isFinite(ranges.evening_start) ? ranges.evening_start : 17;

    if (hour >= mStart && hour < aStart) return 'morning';
    if (hour >= aStart && hour < eStart) return 'afternoon';
    return 'evening';
  } catch {
    return 'morning';
  }
}

interface DynamicGreetingProps {
  ranges?: GreetingRanges;
}

/**
 * Mandatory Post-Login Top-Right Dashboard Greeting (Section 6).
 * Line 1: Good Morning / Good Afternoon / Good Evening (browser local time, auto-updating)
 * Line 2: Welcome to FoodResQ2.0 (exact string)
 */
export function DynamicGreeting({ ranges = DEFAULT_RANGES }: DynamicGreetingProps) {
  const { t, i18n } = useTranslation();
  const [period, setPeriod] = useState<'morning' | 'afternoon' | 'evening'>(() =>
    resolveGreetingPeriod(new Date(), ranges),
  );

  useEffect(() => {
    const recompute = () => {
      setPeriod(resolveGreetingPeriod(new Date(), ranges));
    };

    recompute();
    // Poll every 15 seconds so boundary transitions and timezone/clock changes update automatically
    const intervalId = window.setInterval(recompute, 15000);

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        recompute();
      }
    };
    window.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', recompute);

    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', recompute);
    };
  }, [ranges]);

  const greetingText =
    i18n.language === 'en'
      ? period === 'morning'
        ? 'Good Morning'
        : period === 'afternoon'
          ? 'Good Afternoon'
          : 'Good Evening'
      : t(`greeting.${period}`);

  return (
    <div
      data-testid="dashboard-dynamic-greeting"
      className="text-right leading-tight shrink-0"
      aria-live="polite"
    >
      <div className="text-xs sm:text-sm font-semibold text-slate-900 whitespace-nowrap">
        {greetingText}
      </div>
      <div className="text-[11px] sm:text-xs font-medium text-emerald-700 whitespace-nowrap">
        Welcome to FoodResQ2.0
      </div>
    </div>
  );
}
