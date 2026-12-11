import { useState } from 'react'
import { useApp } from '@/state/useApp'
import { useT } from '@/lib/useTranslation'
import { MarkdownContent } from '@/components/MarkdownContent'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Badge } from '@/components/ui/badge'
import { ScrollArea } from '@/components/ui/scroll-area'
import { ArrowUpRight, Maximize2, Minimize2 } from 'lucide-react'

const EXPANDED_KEY = 'mindmap_review_expanded'

export function ReviewDialog() {
  const { state, reviewRate, toggleReveal, setMode, navTo } = useApp()
  const t = useT()
  const { reviewQueue, reviewSessionTotal, reviewRevealed } = state
  const item = reviewQueue[0]
  // Persist the expanded preference so it survives across cards and sessions.
  const [expanded, setExpanded] = useState(() => localStorage.getItem(EXPANDED_KEY) === '1')
  const remaining = reviewQueue.length

  const toggleExpanded = () => {
    setExpanded((prev) => {
      const next = !prev
      try {
        localStorage.setItem(EXPANDED_KEY, next ? '1' : '0')
      } catch {
        /* quota */
      }
      return next
    })
  }

  if (!item) return null

  // Jump to the reviewed card in the mindmap and leave the review session.
  const goToCard = () => {
    navTo(item.path)
    setMode('normal')
  }

  return (
    <Dialog open onOpenChange={(open) => !open && setMode('normal')}>
      <DialogContent
        data-testid="review-dialog"
        data-expanded={expanded}
        className={`transition-[max-width] duration-200 ${expanded ? 'max-w-3xl' : 'max-w-lg'}`}
      >
        <DialogHeader>
          <div className="flex items-center justify-between">
            <DialogTitle>{t.reviewTitle}</DialogTitle>
            <DialogDescription className="sr-only">
              Spaced repetition review session
            </DialogDescription>
            {/* mr-6 keeps the controls clear of the dialog's absolute close button */}
            <div className="flex items-center gap-2 mr-6">
              <Badge variant="secondary" data-testid="review-counter">
                {remaining} / {reviewSessionTotal} left
              </Badge>
              <button
                type="button"
                data-testid="review-expand-toggle"
                onClick={toggleExpanded}
                title={expanded ? t.collapseDialog : t.expandDialog}
                aria-label={expanded ? t.collapseDialog : t.expandDialog}
                className="text-muted-foreground hover:text-foreground transition-colors"
              >
                {expanded ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
              </button>
            </div>
          </div>
        </DialogHeader>

        <div className="flex flex-col gap-4 min-h-[180px]">
          <div className="rounded-lg bg-muted/50 p-4 border border-border flex items-start justify-between gap-3">
            <p className="text-base font-semibold leading-snug">{item.node.title}</p>
            <button
              type="button"
              data-testid="review-go-to-card"
              onClick={goToCard}
              title={t.goToCard}
              className="shrink-0 inline-flex items-center gap-0.5 rounded text-xs text-primary hover:underline"
            >
              {t.goToCard}
              <ArrowUpRight className="h-3.5 w-3.5" aria-hidden />
            </button>
          </div>

          {!reviewRevealed ? (
            // R1: `mt-auto` only works if parent stretches — give explicit top spacing instead.
            <Button
              data-testid="reveal-button"
              variant="outline"
              className="w-full mt-2"
              onClick={toggleReveal}
            >
              {t.revealAnswer}
            </Button>
          ) : (
            <div className="flex flex-col gap-4 animate-in fade-in-0 slide-in-from-top-2 duration-200">
              {item.node.note && (
                <ScrollArea
                  className={`rounded-md border border-border bg-muted/20 px-3 pt-3 pb-1 ${expanded ? 'max-h-[60vh]' : 'max-h-44'}`}
                >
                  <MarkdownContent
                    content={item.node.note}
                    className={`text-muted-foreground ${expanded ? 'text-base' : 'text-sm'}`}
                  />
                </ScrollArea>
              )}
              <div className="grid grid-cols-4 gap-2">
                {[
                  { label: t.ratingAgain, quality: 1, variant: 'destructive' as const },
                  { label: t.ratingHard, quality: 3, variant: 'outline' as const },
                  { label: t.ratingGood, quality: 4, variant: 'secondary' as const },
                  { label: t.ratingEasy, quality: 5, variant: 'default' as const },
                ].map(({ label, quality, variant }) => (
                  <Button
                    key={label}
                    data-testid={`rate-${label.toLowerCase().replace(/\s+/g, '-')}`}
                    variant={variant}
                    size="sm"
                    onClick={() => reviewRate(quality)}
                  >
                    {label}
                  </Button>
                ))}
              </div>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
