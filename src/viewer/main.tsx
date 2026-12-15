/** Entry of the exported page: reads the map embedded in it and shows it. */
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@/index.css'
import 'katex/dist/katex.min.css'
import { DATA_ELEMENT_ID } from '@/lib/htmlExport'
import { LangContext } from '@/lib/useTranslation'
import { isObject, normalizeNode, str } from '@/models/normalize'
import { ViewerApp } from './ViewerApp'

const raw: unknown = JSON.parse(document.getElementById(DATA_ELEMENT_ID)?.textContent ?? 'null')
const data = isObject(raw) ? raw : {}
const lang = str(data['lang'], navigator.language).startsWith('vi') ? 'vi' : 'en'

const html = document.documentElement
html.lang = lang
html.classList.toggle('dark', window.matchMedia('(prefers-color-scheme: dark)').matches)
html.setAttribute('data-color-theme', str(data['colorTheme'], 'violet'))

const rootElement = document.getElementById('root')
if (!rootElement) throw new Error('Missing #root element')

createRoot(rootElement).render(
  <StrictMode>
    <LangContext value={lang}>
      <ViewerApp root={normalizeNode(data['root'])} />
    </LangContext>
  </StrictMode>
)
