import { useContext, useState } from 'react'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { usePageT } from '@/lib/useTranslation'
import { getT, type T } from '@/lib/i18n'
import { AppContext } from '@/state/useApp'
import { cn } from '@/lib/utils'
import { Network, Columns, Keyboard, Sparkles, BookOpen, Check, ArrowRight } from 'lucide-react'

export const ONBOARDING_KEY = 'mindmap_onboarding_seen'

interface Props {
  onClose: () => void
}

/** The app's strings inside a map (live language preview included), or the saved language elsewhere. */
function useTourT(): T {
  const app = useContext(AppContext)
  const pageT = usePageT()
  return app ? getT(app.previewLang ?? app.state.settings.language) : pageT
}

// Shown on first launch, both on the maps page and inside a map.
export function OnboardingTour({ onClose }: Props) {
  const t = useTourT()
  const [step, setStep] = useState(0)

  const steps = [
    {
      icon: <Network className="h-6 w-6" />,
      title: t.onbWelcomeTitle,
      body: t.onbWelcomeBody,
      isWelcome: true,
    },
    {
      icon: <Sparkles className="h-6 w-6" />,
      title: t.onbStep3Title,
      body: t.onbStep3Body,
    },
    {
      icon: <Columns className="h-6 w-6" />,
      title: t.onbStep1Title,
      body: t.onbStep1Body,
    },
    {
      icon: <Keyboard className="h-6 w-6" />,
      title: t.onbStep2Title,
      body: t.onbStep2Body,
    },
    {
      icon: <BookOpen className="h-6 w-6" />,
      title: t.onbStep4Title,
      body: t.onbStep4Body,
    },
    {
      icon: <Check className="h-6 w-6" />,
      title: t.onbStep5Title,
      body: t.onbStep5Body,
      isFinal: true,
    },
  ] as const

  const current = steps[step] ?? steps[0]
  const isFirst = step === 0
  const isLast = step === steps.length - 1

  const finish = () => {
    localStorage.setItem(ONBOARDING_KEY, '1')
    onClose()
  }

  return (
    <Dialog open onOpenChange={(open) => !open && finish()}>
      <DialogContent
        className="max-w-md w-[92vw] p-0 overflow-hidden gap-0"
        data-testid="onboarding-tour"
        aria-describedby={undefined}
      >
        {/* Hero */}
        <div className="relative px-7 pt-7 pb-5 bg-gradient-to-br from-primary/10 via-violet-500/5 to-transparent">
          <div className="absolute -top-6 -right-6 h-32 w-32 rounded-full bg-gradient-to-br from-primary/25 to-violet-500/15 blur-3xl pointer-events-none" />
          <div className="relative flex items-center gap-3">
            <div className="h-11 w-11 rounded-xl bg-gradient-to-br from-primary to-violet-500 text-primary-foreground flex items-center justify-center shadow-md shadow-primary/30">
              {current.icon}
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-semibold tracking-tight">{current.title}</h2>
              <p className="text-[11px] uppercase tracking-wider text-muted-foreground mt-0.5">
                {isFirst ? t.onbStart : isLast ? t.onbDone : `${step} / ${steps.length - 2}`}
              </p>
            </div>
          </div>
        </div>

        <div className="px-7 pt-2 pb-5">
          <p className="text-sm text-foreground/85 leading-relaxed">{current.body}</p>
        </div>

        {/* Progress dots */}
        <div className="px-7 pb-4 flex items-center justify-center gap-1.5">
          {steps.map((_, i) => (
            <button
              key={i}
              aria-label={`Step ${i + 1}`}
              onClick={() => setStep(i)}
              className={cn(
                'h-1.5 rounded-full transition-all',
                i === step
                  ? 'w-6 bg-primary'
                  : 'w-1.5 bg-muted-foreground/30 hover:bg-muted-foreground/60'
              )}
            />
          ))}
        </div>

        {/* Actions */}
        <div className="px-6 py-4 border-t border-border/60 bg-muted/20 flex items-center justify-between gap-2">
          {isFirst ? (
            <>
              <Button variant="ghost" size="sm" onClick={finish} data-testid="onboarding-skip">
                {t.onbSkip}
              </Button>
              <Button size="sm" onClick={() => setStep(1)} data-testid="onboarding-start">
                {t.onbStart}
                <ArrowRight className="h-3.5 w-3.5 ml-1.5" />
              </Button>
            </>
          ) : (
            <>
              <Button variant="ghost" size="sm" onClick={() => setStep((s) => Math.max(0, s - 1))}>
                {t.onbBack}
              </Button>
              {isLast ? (
                <Button size="sm" onClick={finish} data-testid="onboarding-done">
                  {t.onbDone}
                  <Check className="h-3.5 w-3.5 ml-1.5" />
                </Button>
              ) : (
                <Button
                  size="sm"
                  onClick={() => setStep((s) => Math.min(steps.length - 1, s + 1))}
                  data-testid="onboarding-next"
                >
                  {t.onbNext}
                  <ArrowRight className="h-3.5 w-3.5 ml-1.5" />
                </Button>
              )}
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
