import { createContext, useContext, type ReactNode } from 'react'
import { useScanner, type UseScannerReturn } from '../hooks/useScanner'

const ScannerContext = createContext<UseScannerReturn | null>(null)

export function ScannerProvider({ children }: { children: ReactNode }) {
  const scanner = useScanner()
  return <ScannerContext.Provider value={scanner}>{children}</ScannerContext.Provider>
}

export function useScannerContext(): UseScannerReturn {
  const ctx = useContext(ScannerContext)
  if (!ctx) throw new Error('useScannerContext must be used inside ScannerProvider')
  return ctx
}
