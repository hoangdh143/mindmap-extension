/**
 * Starting points for a new map. Each template builds a fresh root card (new
 * ids every time) in the app's language.
 */
import { createNode, type Node } from '@/models/Node'
import type { Lang } from '@/lib/i18n'

export type TemplateId = 'blank' | 'study' | 'project' | 'reading' | 'meeting'

interface Outline {
  title: string
  note?: string
  children?: Outline[]
}

interface TemplateText {
  name: string
  description: string
  outline: Outline
}

const TEMPLATES: Record<Lang, Record<Exclude<TemplateId, 'blank'>, TemplateText>> = {
  en: {
    study: {
      name: 'Study topic',
      description: 'Key ideas, terms, examples and questions to review.',
      outline: {
        title: 'New topic',
        note: 'What this topic is about, in one or two sentences.',
        children: [
          { title: 'Key ideas', note: 'The few ideas everything else builds on.' },
          { title: 'Terms', note: 'Vocabulary to know, one card per term.' },
          { title: 'Examples', note: 'Worked examples or cases.' },
          { title: 'Common mistakes', note: 'What is easy to get wrong.' },
          { title: 'Questions to review', note: 'Turn on review for the cards to remember.' },
        ],
      },
    },
    project: {
      name: 'Project plan',
      description: 'Goals, scope, milestones, risks and open questions.',
      outline: {
        title: 'New project',
        note: 'One-line summary of the project.',
        children: [
          { title: 'Goals', note: 'What success looks like, and how it is measured.' },
          { title: 'Scope', children: [{ title: 'In scope' }, { title: 'Out of scope' }] },
          { title: 'Milestones', note: 'Dates and deliverables.' },
          { title: 'Risks', note: 'What could go wrong, and the plan for each.' },
          { title: 'Team', note: 'Who owns what.' },
          { title: 'Open questions' },
        ],
      },
    },
    reading: {
      name: 'Reading notes',
      description: 'Summary, key points, quotes and your own takeaways.',
      outline: {
        title: 'Book or article title',
        note: 'Author, year, and why you are reading it.',
        children: [
          { title: 'Summary', note: 'The main argument in a few sentences.' },
          { title: 'Key points', note: 'One card per chapter or idea.' },
          { title: 'Quotes', note: 'Passages worth keeping, with page numbers.' },
          { title: 'My takeaways', note: 'What you will do or think differently.' },
          { title: 'Questions', note: 'What you disagree with or want to look up.' },
        ],
      },
    },
    meeting: {
      name: 'Meeting notes',
      description: 'Agenda, discussion, decisions and action items.',
      outline: {
        title: 'Meeting',
        note: 'Date, attendees and purpose.',
        children: [
          { title: 'Agenda' },
          { title: 'Discussion', note: 'Notes per agenda item.' },
          { title: 'Decisions', note: 'What was decided, and why.' },
          { title: 'Action items', note: 'Owner and due date for each.' },
          { title: 'Follow-ups' },
        ],
      },
    },
  },
  vi: {
    study: {
      name: 'Chủ đề học tập',
      description: 'Ý chính, thuật ngữ, ví dụ và câu hỏi ôn tập.',
      outline: {
        title: 'Chủ đề mới',
        note: 'Chủ đề này nói về điều gì, trong một hai câu.',
        children: [
          { title: 'Ý chính', note: 'Những ý nền tảng cho mọi thứ còn lại.' },
          { title: 'Thuật ngữ', note: 'Từ vựng cần biết, mỗi thẻ một thuật ngữ.' },
          { title: 'Ví dụ', note: 'Ví dụ có lời giải hoặc tình huống.' },
          { title: 'Lỗi thường gặp', note: 'Những chỗ dễ nhầm.' },
          { title: 'Câu hỏi ôn tập', note: 'Bật ôn tập cho các thẻ cần nhớ.' },
        ],
      },
    },
    project: {
      name: 'Kế hoạch dự án',
      description: 'Mục tiêu, phạm vi, mốc thời gian, rủi ro và câu hỏi mở.',
      outline: {
        title: 'Dự án mới',
        note: 'Tóm tắt dự án trong một dòng.',
        children: [
          { title: 'Mục tiêu', note: 'Thế nào là thành công, và đo lường ra sao.' },
          { title: 'Phạm vi', children: [{ title: 'Trong phạm vi' }, { title: 'Ngoài phạm vi' }] },
          { title: 'Mốc thời gian', note: 'Ngày và sản phẩm bàn giao.' },
          { title: 'Rủi ro', note: 'Điều gì có thể sai, và phương án cho từng rủi ro.' },
          { title: 'Nhóm', note: 'Ai phụ trách việc gì.' },
          { title: 'Câu hỏi mở' },
        ],
      },
    },
    reading: {
      name: 'Ghi chú đọc sách',
      description: 'Tóm tắt, ý chính, trích dẫn và điều bạn rút ra.',
      outline: {
        title: 'Tên sách hoặc bài viết',
        note: 'Tác giả, năm, và lý do bạn đọc.',
        children: [
          { title: 'Tóm tắt', note: 'Lập luận chính trong vài câu.' },
          { title: 'Ý chính', note: 'Mỗi chương hoặc ý một thẻ.' },
          { title: 'Trích dẫn', note: 'Đoạn đáng giữ lại, kèm số trang.' },
          { title: 'Điều tôi rút ra', note: 'Bạn sẽ làm hoặc nghĩ khác đi điều gì.' },
          { title: 'Câu hỏi', note: 'Điều bạn không đồng ý hoặc muốn tìm hiểu thêm.' },
        ],
      },
    },
    meeting: {
      name: 'Biên bản họp',
      description: 'Chương trình, thảo luận, quyết định và việc cần làm.',
      outline: {
        title: 'Cuộc họp',
        note: 'Ngày, người tham dự và mục đích.',
        children: [
          { title: 'Chương trình' },
          { title: 'Thảo luận', note: 'Ghi chú theo từng mục.' },
          { title: 'Quyết định', note: 'Điều đã quyết định, và lý do.' },
          { title: 'Việc cần làm', note: 'Người phụ trách và hạn cho từng việc.' },
          { title: 'Theo dõi tiếp' },
        ],
      },
    },
  },
}

const BLANK: Record<Lang, { name: string; description: string }> = {
  en: { name: 'Blank map', description: 'Start from an empty map.' },
  vi: { name: 'Sơ đồ trống', description: 'Bắt đầu từ một sơ đồ trống.' },
}

export const TEMPLATE_IDS: readonly TemplateId[] = [
  'blank',
  'study',
  'project',
  'reading',
  'meeting',
]

/** Display name and one-line description of a template. */
export function templateInfo(id: TemplateId, lang: Lang): { name: string; description: string } {
  if (id === 'blank') return BLANK[lang]
  const { name, description } = TEMPLATES[lang][id]
  return { name, description }
}

function build(outline: Outline): Node {
  return {
    ...createNode(outline.title),
    note: outline.note ?? '',
    children: (outline.children ?? []).map(build),
  }
}

/** A new root card for the template, with fresh ids; null for the blank map. */
export function buildTemplate(id: TemplateId, lang: Lang): Node | null {
  return id === 'blank' ? null : build(TEMPLATES[lang][id].outline)
}
