'use client';

import { useEffect, useRef, useState } from 'react';
import { useTheme } from '@/hooks/useTheme';
import { setTiebreak, useTiebreak } from '@/hooks/useTiebreak';
import { LEAGUE_RULES, type Tiebreak } from '@/lib/config';
import type { ThemePreference } from '@/lib/theme';

const GearIcon = () => (
  <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
    <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
    <circle cx="12" cy="12" r="3" />
  </svg>
);

const THEMES: { value: ThemePreference; label: string }[] = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'system', label: 'System' },
];

const TIEBREAKS: { value: Tiebreak; label: string; detail: string }[] = [
  { value: 'league', label: 'League rules', detail: 'A division tie goes to division record, then points for. Wild cards go to points for.' },
  { value: 'points', label: "Sleeper's", detail: 'Every tie goes to points for, as Sleeper seeds its bracket.' },
];

/** The header's settings: theme, and how ties on record are broken. Saved on this device. */
export default function SettingsMenu() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const { preference, setPreference } = useTheme();
  const tiebreak = useTiebreak();

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const escape = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);

  const choice = (active: boolean) =>
    `rounded-md px-2.5 py-1.5 text-sm transition ${
      active ? 'bg-[var(--hover)] font-medium text-[var(--foreground)] ring-1 ring-[var(--accent)]' : 'text-[var(--foreground)] hover:bg-[var(--hover)]'
    }`;

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface-elevated)] text-[var(--foreground)] shadow-sm transition hover:bg-[var(--hover)]"
        aria-label="Settings"
        aria-expanded={open}
        aria-haspopup="dialog"
        title="Settings"
      >
        <GearIcon />
      </button>
      {open && (
        <div
          role="dialog"
          aria-label="Settings"
          className="absolute right-0 top-12 z-50 w-72 max-w-[calc(100vw-2rem)] rounded-xl border border-[var(--border)] bg-[var(--solid-elevated)] p-4 text-left shadow-lg"
        >
          <div className="text-xs font-medium uppercase tracking-wide text-[var(--muted)]">Theme</div>
          <div className="mt-2 flex gap-1" role="radiogroup" aria-label="Theme">
            {THEMES.map((t) => (
              <button key={t.value} type="button" role="radio" aria-checked={preference === t.value} onClick={() => setPreference(t.value)} className={choice(preference === t.value)}>
                {t.label}
              </button>
            ))}
          </div>
          {LEAGUE_RULES.divisionRecordTiebreakFrom !== null && (
            <>
              <div className="mt-4 text-xs font-medium uppercase tracking-wide text-[var(--muted)]">Tiebreaks</div>
              <div className="mt-2 space-y-1" role="radiogroup" aria-label="Tiebreaks">
                {TIEBREAKS.map((t) => (
                  <button
                    key={t.value}
                    type="button"
                    role="radio"
                    aria-checked={tiebreak === t.value}
                    onClick={() => setTiebreak(t.value)}
                    className={`block w-full rounded-md px-2.5 py-2 text-left transition ${
                      tiebreak === t.value ? 'bg-[var(--hover)] ring-1 ring-[var(--accent)]' : 'hover:bg-[var(--hover)]'
                    }`}
                  >
                    <span className="text-sm font-medium text-[var(--foreground)]">{t.label}</span>
                    <span className="mt-0.5 block text-xs text-[var(--muted)]">{t.detail}</span>
                  </button>
                ))}
              </div>
              <p className="mt-2 text-xs text-[var(--muted)]">
                From the {LEAGUE_RULES.divisionRecordTiebreakFrom} season; earlier seasons used points for. Only on this device.
              </p>
            </>
          )}
        </div>
      )}
    </div>
  );
}
