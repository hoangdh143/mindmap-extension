/**
 * Daily review: every map in the folder with cards due for spaced-repetition
 * review, plus the review streak. Starting a map opens it with `?review=1`,
 * which starts its review session.
 */
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { ArrowLeft, BookOpen, Check, Flame, Network } from 'lucide-react'
import { usePageT } from '@/lib/useTranslation'
import { listFolderMaps } from '@/lib/localFolder'
import { loadSettings } from '@/models/Settings'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

/** Days with at least one rated review card, as 'YYYY-MM-DD'; written by the review session. */
const REVIEW_DAYS_KEY = 'mindmap_review_days'

function dayKey(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

function readReviewDays(): Set<string> {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(REVIEW_DAYS_KEY) ?? '[]')
    return new Set(Array.isArray(raw) ? raw.filter((d) => typeof d === 'string') : [])
  } catch {
    return new Set()
  }
}

/** Consecutive review days ending today, or ending yesterday when today has none yet. */
function streakLength(days: Set<string>, today: Date): number {
  const d = new Date(today)
  if (!days.has(dayKey(d))) d.setDate(d.getDate() - 1)
  let n = 0
  while (days.has(dayKey(d))) {
    n++
    d.setDate(d.getDate() - 1)
  }
  return n
}

export function ReviewPage() {
  const t = usePageT()
  const lang = loadSettings().language
  const mapsQuery = useQuery({
    queryKey: ['maps'],
    queryFn: listFolderMaps,
    staleTime: 0,
    refetchInterval: 5000,
  })
  const due = (mapsQuery.data ?? [])
    .filter((m) => m.dueCount > 0)
    .sort((a, b) => b.dueCount - a.dueCount)
  const totalDue = due.reduce((sum, m) => sum + m.dueCount, 0)

  const today = new Date()
  const days = readReviewDays()
  const streak = streakLength(days, today)
  const week = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(today)
    d.setDate(d.getDate() - (6 - i))
    return {
      key: dayKey(d),
      label: d.toLocaleDateString(lang, { weekday: 'narrow' }),
      done: days.has(dayKey(d)),
      isToday: i === 6,
    }
  })

  return (
    <div className="min-h-screen bg-background text-foreground">
      <div className="sticky top-0 z-10 border-b border-border/60 bg-background/80 backdrop-blur-xl">
        <div className="mx-auto flex h-14 max-w-3xl items-center gap-3 px-4">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-gradient-to-br from-primary to-violet-500 text-primary-foreground shadow-sm">
            <Network className="h-4 w-4" />
          </div>
          <h1 className="text-sm font-semibold tracking-tight">{t.reviewPageTitle}</h1>
          <span className="flex-1" />
          <Button asChild variant="ghost" size="sm" className="h-8 gap-1.5 text-xs">
            <Link to="/maps">
              <ArrowLeft className="h-3.5 w-3.5" />
              {t.reviewBackToMaps}
            </Link>
          </Button>
        </div>
      </div>

      <div className="mx-auto max-w-3xl space-y-5 px-4 py-6">
        {/* Streak */}
        <div className="flex flex-wrap items-center gap-4 rounded-2xl border border-border/60 bg-card/60 p-5">
          <div className="flex items-center gap-3">
            <span
              className={cn(
                'flex h-10 w-10 items-center justify-center rounded-xl',
                streak > 0 ? 'bg-orange-500/15 text-orange-500' : 'bg-muted text-muted-foreground'
              )}
            >
              <Flame className="h-5 w-5" />
            </span>
            <div>
              <p className="text-base font-semibold tracking-tight" data-testid="review-streak">
                {streak > 0 ? t.reviewStreak(streak) : t.reviewNoStreak}
              </p>
              <p className="text-xs text-muted-foreground">
                {totalDue > 0 ? t.reviewTotalDue(totalDue) : t.reviewAllCaughtUp}
              </p>
            </div>
          </div>
          <span className="flex-1" />
          <div aria-label={t.reviewLast7Days} className="flex items-end gap-1.5">
            {week.map((d) => (
              <div key={d.key} className="flex flex-col items-center gap-1" title={d.key}>
                <span
                  className={cn(
                    'flex h-7 w-7 items-center justify-center rounded-lg border text-[10px]',
                    d.done
                      ? 'border-orange-500/40 bg-orange-500/20 text-orange-600 dark:text-orange-400'
                      : 'border-border/60 bg-background/60 text-transparent',
                    d.isToday && 'ring-1 ring-primary/50'
                  )}
                >
                  <Check className="h-3.5 w-3.5" />
                </span>
                <span className="text-[10px] text-muted-foreground">{d.label}</span>
              </div>
            ))}
          </div>
        </div>

        {/* Maps with due cards */}
        {mapsQuery.data === undefined ? (
          <div className="py-12 text-center text-sm text-muted-foreground">{t.mapsLoading}</div>
        ) : due.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-border/60 py-14 text-center">
            <Check className="mx-auto mb-3 h-8 w-8 text-emerald-500" />
            <p className="text-sm font-medium">{t.reviewAllCaughtUp}</p>
            <p className="mx-auto mt-1 max-w-sm text-xs text-muted-foreground">
              {t.reviewAllCaughtUpBody}
            </p>
          </div>
        ) : (
          <div>
            <p className="mb-3 text-sm text-muted-foreground">{t.reviewPageSubtitle}</p>
            <ul className="space-y-2">
              {due.map((m) => (
                <li
                  key={m.id}
                  className="flex items-center gap-3 rounded-xl border border-border/50 bg-card/60 p-4"
                >
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-rose-500/15 text-sm font-semibold text-rose-600 dark:text-rose-400">
                    {m.dueCount}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{m.title || t.mapsUntitled}</p>
                    {m.topics.length > 0 && (
                      <p className="truncate text-xs text-muted-foreground">
                        {m.topics.join(' · ')}
                      </p>
                    )}
                  </div>
                  <Button asChild size="sm" className="h-8 gap-1.5 text-xs">
                    <Link to={`/dashboard?id=${m.id}&review=1`}>
                      <BookOpen className="h-3.5 w-3.5" />
                      {t.reviewStart}
                    </Link>
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  )
}
