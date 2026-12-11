import { afterEach } from 'vitest'
import { cleanup } from '@testing-library/react'

// Unmount anything a test rendered, and start each test with empty storage.
afterEach(() => {
  cleanup()
  localStorage.clear()
})
