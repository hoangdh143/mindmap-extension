import { useMemo } from 'react'
import ReactMarkdown, { defaultUrlTransform } from 'react-markdown'
import remarkMath from 'remark-math'
import rehypeKatex from 'rehype-katex'
import remarkGfm from 'remark-gfm'
import { ArrowUpRight } from 'lucide-react'
import type { Components, ExtraProps } from 'react-markdown'
import { parseVideoUrl } from '@/lib/media'
import { NoteImage, VideoEmbed } from '@/components/NoteMedia'
import { linkifyCardRefs, CARD_LINK_HREF } from '@/lib/cardLinks'

interface Props {
  content: string
  className?: string
  /**
   * When provided, `[[Term]]` references in the markdown render as clickable
   * cross-links; clicking calls this with the term so the host can navigate to
   * (or create) the matching card.
   */
  onCardLink?: (term: string) => void
}

/** Pull the plain-text label out of a react-markdown anchor's children. */
function childrenText(children: React.ReactNode): string {
  if (typeof children === 'string') return children
  if (Array.isArray(children)) return children.map(childrenText).join('')
  return ''
}

type HastNode = NonNullable<ExtraProps['node']>

/** The text inside a hast element (for a link's label). */
function hastText(node: HastNode | HastNode['children'][number]): string {
  if (node.type === 'text') return node.value
  if ('children' in node) return node.children.map((c) => hastText(c)).join('')
  return ''
}

/**
 * A paragraph that holds nothing but one link to a video: the video it should
 * embed, with the link's label (when it has its own label).
 */
function soleVideoLink(node: HastNode | undefined) {
  if (!node) return null
  const kids = node.children.filter((c) => !(c.type === 'text' && c.value.trim() === ''))
  const only = kids[0]
  if (kids.length !== 1 || only?.type !== 'element' || only.tagName !== 'a') return null
  const { href } = only.properties
  if (typeof href !== 'string') return null
  const video = parseVideoUrl(href)
  return video ? { video, label: hastText(only) } : null
}

/**
 * Normalize math delimiters and improve inline fraction readability.
 *
 * 1. \(...\) → $...$ and \[...\] → $$...$$ so remark-math can parse them
 *    (some models, e.g. DeepSeek, ignore $...$ instructions and fall back
 *    to LaTeX-native delimiters that remark-math doesn't handle).
 *
 * 2. Prepend \displaystyle to inline $...$ blocks that contain \frac so
 *    KaTeX renders fractions at full size instead of cramped textstyle.
 */
function normalizeMath(content: string): string {
  return (
    content
      // \[...\] → $$...$$ (must run before \(...\) to avoid prefix collision)
      .replace(/\\\[([\s\S]+?)\\\]/g, (_: string, m: string) => `$$${m}$$`)
      // \(...\) → $...$
      .replace(/\\\(([\s\S]+?)\\\)/g, (_: string, m: string) => `$${m}$`)
      // Inline fractions: add \displaystyle so numerator/denominator render at readable size
      .replace(/\$([^$\n]+)\$/g, (match: string, inner: string) =>
        inner.includes('\\frac') && !inner.trimStart().startsWith('\\displaystyle')
          ? `$\\displaystyle ${inner}$`
          : match
      )
  )
}

export function MarkdownContent({ content, className, onCardLink }: Props) {
  const components: Components = useMemo(
    () => ({
      // A video link on its own line becomes an embedded player.
      p: ({ node, children, ...props }) => {
        const found = soleVideoLink(node)
        if (found) {
          return (
            <div className="note-media-block">
              <VideoEmbed video={found.video} title={found.label} />
            </div>
          )
        }
        return <p {...props}>{children}</p>
      },
      // Images: `![alt](src)`; one whose source is a video link embeds the video.
      img: ({ src, alt }) => {
        if (typeof src !== 'string' || !src) return null
        const video = parseVideoUrl(src)
        if (video) return <VideoEmbed video={video} title={alt} />
        return <NoteImage src={src} alt={alt ?? ''} />
      },
      a: ({ href, children, node: _node, ...props }) => {
        if (href === CARD_LINK_HREF) {
          const term = childrenText(children)
          // No handler (e.g. read-only contexts): show the term without a dead link.
          if (!onCardLink) return <span className="card-link">{children}</span>
          return (
            <a
              href={CARD_LINK_HREF}
              className="card-link"
              title={`Go to "${term}"`}
              // Stop mousedown from reaching the note container: otherwise its
              // mousedown handler re-renders and replaces this anchor mid-click,
              // so the click never lands (link opens the editor instead).
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.preventDefault()
                e.stopPropagation()
                onCardLink(term)
              }}
            >
              {children}
              <ArrowUpRight className="card-link-icon" aria-hidden />
            </a>
          )
        }
        return (
          <a
            {...props}
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            // Stop mousedown from reaching the note container: its mousedown handler
            // opens the editor, which replaces this anchor before the click lands —
            // so the link would open the editor instead of a new tab.
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
          >
            {children}
          </a>
        )
      },
    }),
    [onCardLink]
  )

  const normalized = useMemo(() => normalizeMath(linkifyCardRefs(content)), [content])

  return (
    <div className={`markdown-body ${className ?? ''}`}>
      <ReactMarkdown
        remarkPlugins={[remarkMath, remarkGfm]}
        rehypePlugins={[rehypeKatex]}
        components={components}
        // react-markdown's default sanitizer drops data: URLs, which blanks inline
        // images pasted/dropped into the note editor. Permit data:image/ specifically;
        // everything else still goes through the default safe-protocol transform.
        urlTransform={(url) => (url.startsWith('data:image/') ? url : defaultUrlTransform(url))}
      >
        {normalized}
      </ReactMarkdown>
    </div>
  )
}
