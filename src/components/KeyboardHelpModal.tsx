import { useState } from 'react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { useT } from '@/lib/useTranslation'
import { cn } from '@/lib/utils'
import {
  Sparkles,
  Network,
  PencilLine,
  BookOpen,
  Keyboard,
  Compass,
  Brain,
  Download,
  Lightbulb,
} from 'lucide-react'

interface Props {
  onClose: () => void
  onRestartTour?: () => void
}

type TabId = 'start' | 'shortcuts' | 'claude' | 'review' | 'import' | 'tips'

const ONBOARDING_KEY = 'mindmap_onboarding_seen'

export function KeyboardHelpModal({ onClose, onRestartTour }: Props) {
  const t = useT()
  const [tab, setTab] = useState<TabId>('start')

  const TABS: { id: TabId; label: string; icon: React.ReactNode }[] = [
    { id: 'start', label: t.helpTabStart, icon: <Compass className="h-3.5 w-3.5" /> },
    { id: 'shortcuts', label: t.helpTabShortcuts, icon: <Keyboard className="h-3.5 w-3.5" /> },
    { id: 'claude', label: t.helpTabClaude, icon: <Brain className="h-3.5 w-3.5" /> },
    { id: 'review', label: t.helpTabReview, icon: <BookOpen className="h-3.5 w-3.5" /> },
    { id: 'import', label: t.helpTabImport, icon: <Download className="h-3.5 w-3.5" /> },
    { id: 'tips', label: t.helpTabTips, icon: <Lightbulb className="h-3.5 w-3.5" /> },
  ]

  const SHORTCUT_SECTIONS = [
    {
      title: t.kbSectionNav,
      rows: [
        ['↑ / k', t.kbMoveUp],
        ['↓ / j', t.kbMoveDown],
        ['→ / l / Enter', t.kbGoDeeper],
        ['← / h / Esc', t.kbGoBack],
        ['Home', t.kbFirstNode],
        ['End', t.kbLastNode],
        ['PageUp / PageDown', t.kbJump10],
        ['Ctrl+Home', t.kbJumpRoot],
        ['Tab / Shift+Tab', t.kbTabMove],
      ],
    },
    {
      title: t.kbSectionEdit,
      rows: [
        ['N', t.kbNewNode],
        ['R / F2', t.kbRename],
        ['Delete / Backspace', t.kbDeleteNode],
        ['Double-click', t.kbDblClickTitle],
        ['Click note area', t.kbClickNote],
        ['Ctrl+Enter', t.kbSaveNote],
        ['Esc', t.kbCancelEdit],
      ],
    },
    {
      title: t.kbSectionSearch,
      rows: [
        ['/ or Ctrl+F', t.kbSearch],
        ['F3', t.kbNextResult],
        ['Shift+F3', t.kbPrevResult],
        ['?', t.kbShowHelp],
      ],
    },
  ]

  const handleRestartTour = () => {
    localStorage.removeItem(ONBOARDING_KEY)
    // Explicit user action — opt in regardless of automation-driver guard
    localStorage.setItem('mindmap_show_tour', '1')
    onClose()
    // Defer to next tick so the dialog unmount finishes first
    setTimeout(() => onRestartTour?.(), 50)
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-3xl w-[92vw] max-h-[88vh] overflow-hidden p-0 gap-0">
        <DialogHeader className="px-6 pt-5 pb-3 border-b border-border/60">
          <DialogTitle className="text-base">{t.helpTitle}</DialogTitle>
          <DialogDescription className="sr-only">
            Keyboard shortcuts and navigation reference
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col sm:flex-row min-h-0 max-h-[calc(88vh-56px)]">
          {/* Sidebar tabs */}
          <nav
            role="tablist"
            aria-orientation="vertical"
            className="shrink-0 sm:w-44 flex sm:flex-col gap-0.5 px-2 sm:px-3 pt-3 pb-2 sm:py-4 border-b sm:border-b-0 sm:border-r border-border/60 overflow-x-auto sm:overflow-x-visible"
          >
            {TABS.map((it) => (
              <button
                key={it.id}
                role="tab"
                aria-selected={tab === it.id}
                onClick={() => setTab(it.id)}
                className={cn(
                  'flex items-center gap-2 shrink-0 px-2.5 py-1.5 rounded-md text-xs sm:text-sm transition-colors text-left',
                  tab === it.id
                    ? 'bg-primary/10 text-foreground font-medium'
                    : 'text-muted-foreground hover:text-foreground hover:bg-muted'
                )}
              >
                <span className="text-muted-foreground/80">{it.icon}</span>
                <span className="whitespace-nowrap">{it.label}</span>
              </button>
            ))}
          </nav>

          {/* Panel */}
          <div className="flex-1 overflow-y-auto px-6 py-5">
            {tab === 'start' && <StartPanel t={t} />}
            {tab === 'shortcuts' && <ShortcutsPanel sections={SHORTCUT_SECTIONS} />}
            {tab === 'claude' && <ClaudePanel t={t} />}
            {tab === 'review' && <ReviewPanel t={t} />}
            {tab === 'import' && <ImportPanel t={t} />}
            {tab === 'tips' && <TipsPanel t={t} />}

            <div className="mt-6 pt-4 border-t border-border/60 flex items-center justify-between text-xs text-muted-foreground">
              <span>{t.helpFooterNeedMore}</span>
              <Button
                variant="outline"
                size="sm"
                className="h-7 text-xs"
                onClick={handleRestartTour}
              >
                {t.helpFooterRestartTour}
              </Button>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

function StartPanel({ t }: { t: ReturnType<typeof useT> }) {
  const steps = [
    // Working with Claude is what sets the app apart, so it comes first.
    { title: t.helpStartStep4Title, body: t.helpStartStep4Body },
    { title: t.helpStartStep1Title, body: t.helpStartStep1Body },
    { title: t.helpStartStep2Title, body: t.helpStartStep2Body },
    { title: t.helpStartStep3Title, body: t.helpStartStep3Body },
  ]
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground leading-relaxed">{t.helpStartLead}</p>
      <ol className="space-y-3">
        {steps.map((step, i) => (
          <li key={i} className="flex gap-3">
            <span className="shrink-0 h-6 w-6 rounded-full bg-primary/15 text-primary text-xs font-semibold flex items-center justify-center">
              {i + 1}
            </span>
            <div className="space-y-0.5">
              <p className="text-sm font-medium text-foreground">{step.title}</p>
              <p className="text-xs text-muted-foreground leading-relaxed">{step.body}</p>
            </div>
          </li>
        ))}
      </ol>
    </div>
  )
}

function ShortcutsPanel({ sections }: { sections: { title: string; rows: string[][] }[] }) {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-5">
      {sections.map((section) => (
        <div key={section.title}>
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground mb-2">
            {section.title}
          </h3>
          <div className="flex flex-col gap-1.5">
            {section.rows.map(([key, desc]) => (
              <div key={key} className="flex items-center justify-between gap-4">
                <span className="text-sm text-muted-foreground shrink min-w-0">{desc}</span>
                <kbd className="text-[11px] shrink-0">{key}</kbd>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  )
}

function ClaudePanel({ t }: { t: ReturnType<typeof useT> }) {
  const items = [
    {
      title: t.helpClaudeBuildTitle,
      body: t.helpClaudeBuildBody,
      icon: <Network className="h-4 w-4" />,
      color: 'bg-violet-500/10 text-violet-600 dark:text-violet-400',
    },
    {
      title: t.helpClaudeEditTitle,
      body: t.helpClaudeEditBody,
      icon: <PencilLine className="h-4 w-4" />,
      color: 'bg-amber-500/10 text-amber-600 dark:text-amber-400',
    },
    {
      title: t.helpClaudeExplainTitle,
      body: t.helpClaudeExplainBody,
      icon: <Sparkles className="h-4 w-4" />,
      color: 'bg-sky-500/10 text-sky-600 dark:text-sky-400',
    },
    {
      title: t.helpClaudeQuizTitle,
      body: t.helpClaudeQuizBody,
      icon: <BookOpen className="h-4 w-4" />,
      color: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
    },
  ]
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground leading-relaxed">{t.helpClaudeLead}</p>
      {items.map((it) => (
        <div
          key={it.title}
          className="rounded-lg border border-border/60 bg-card/40 p-3 flex gap-3"
        >
          <span
            className={cn('h-8 w-8 rounded-md flex items-center justify-center shrink-0', it.color)}
          >
            {it.icon}
          </span>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-medium">{it.title}</p>
            <p className="text-xs text-muted-foreground leading-relaxed mt-0.5">{it.body}</p>
          </div>
        </div>
      ))}
      <p className="text-xs text-muted-foreground/80 italic pt-1">{t.helpClaudeSyncNote}</p>
    </div>
  )
}

function ReviewPanel({ t }: { t: ReturnType<typeof useT> }) {
  const steps = [t.helpReviewStep1, t.helpReviewStep2, t.helpReviewStep3]
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground leading-relaxed">{t.helpReviewLead}</p>
      <ol className="space-y-2">
        {steps.map((s, i) => (
          <li key={i} className="flex gap-3 text-sm">
            <span className="shrink-0 h-5 w-5 rounded-full bg-primary/15 text-primary text-[11px] font-semibold flex items-center justify-center">
              {i + 1}
            </span>
            <span className="text-muted-foreground leading-relaxed">{s}</span>
          </li>
        ))}
      </ol>
    </div>
  )
}

function ImportPanel({ t }: { t: ReturnType<typeof useT> }) {
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground leading-relaxed">{t.helpImportLead}</p>
      <ul className="space-y-2 text-sm">
        <li className="flex gap-2 text-muted-foreground leading-relaxed">
          <span className="text-foreground">•</span>
          <span>{t.helpImportExportRow}</span>
        </li>
        <li className="flex gap-2 text-muted-foreground leading-relaxed">
          <span className="text-foreground">•</span>
          <span>{t.helpImportHtmlRow}</span>
        </li>
        <li className="flex gap-2 text-muted-foreground leading-relaxed">
          <span className="text-foreground">•</span>
          <span>{t.helpImportImportRow}</span>
        </li>
        <li className="flex gap-2 text-muted-foreground leading-relaxed">
          <span className="text-foreground">•</span>
          <span>{t.helpImportAttachmentsRow}</span>
        </li>
      </ul>
    </div>
  )
}

function TipsPanel({ t }: { t: ReturnType<typeof useT> }) {
  const tips = [t.helpTip1, t.helpTip2, t.helpTip3, t.helpTip4, t.helpTip5]
  return (
    <ul className="space-y-2.5">
      {tips.map((tip, i) => (
        <li key={i} className="flex gap-2.5 text-sm text-muted-foreground leading-relaxed">
          <Lightbulb className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
          <span>{tip}</span>
        </li>
      ))}
    </ul>
  )
}
