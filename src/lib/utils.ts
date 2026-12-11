import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

/** The `name` of a thrown Error/DOMException (e.g. 'AbortError'), or undefined. */
export function errorName(e: unknown): string | undefined {
  return e instanceof Error ? e.name : undefined
}
