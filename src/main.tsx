import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import { Toaster } from 'sonner'
import { QueryClientProvider } from '@tanstack/react-query'
import './index.css'
import 'katex/dist/katex.min.css'
import '@fontsource/inter/400.css'
import '@fontsource/inter/500.css'
import '@fontsource/inter/600.css'
import '@fontsource/lora/400.css'
import '@fontsource/lora/500.css'
import '@fontsource/lora/600.css'
import '@fontsource/lora/700.css'
import '@fontsource/lora/400-italic.css'
import '@fontsource/jetbrains-mono/400.css'
import '@fontsource/jetbrains-mono/500.css'
import '@fontsource/nunito/400.css'
import '@fontsource/nunito/500.css'
import '@fontsource/nunito/600.css'
import '@fontsource/nunito/700.css'

import { AppProvider } from '@/state/AppContext'
import { TooltipProvider } from '@/components/ui/tooltip'
import { App } from './App'
import { MapsPage } from '@/pages/MapsPage'
import { ReviewPage } from '@/pages/ReviewPage'
import { queryClient } from '@/lib/queryClient'
import { applyTheme, loadSettings } from '@/models/Settings'

// Apply saved theme preferences before first paint to avoid flash
applyTheme(loadSettings())

const rootElement = document.getElementById('root')
if (!rootElement) throw new Error('Missing #root element')

createRoot(rootElement).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <TooltipProvider>
          <Toaster position="bottom-right" richColors closeButton />
          <Routes>
            <Route
              path="/dashboard"
              element={
                <AppProvider>
                  <App />
                </AppProvider>
              }
            />
            <Route path="/maps" element={<MapsPage />} />
            <Route path="/review" element={<ReviewPage />} />
            <Route path="*" element={<Navigate to="/maps" replace />} />
          </Routes>
        </TooltipProvider>
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>
)
