import { useEffect, useRef, useState } from 'react'

export function useAnimatedNumber(value: number, decimals = 2, durationMs = 400) {
  const [display, setDisplay] = useState(value)
  const fromRef = useRef(value)

  useEffect(() => {
    const start = fromRef.current
    const end = value
    fromRef.current = end
    if (!Number.isFinite(end)) {
      setDisplay(end)
      return
    }
    if (start === end) {
      setDisplay(end)
      return
    }
    const t0 = performance.now()
    let raf: number
    const step = (now: number) => {
      const t = Math.min(1, (now - t0) / durationMs)
      const eased = 1 - (1 - t) ** 3
      const v = start + (end - start) * eased
      setDisplay(v)
      if (t < 1) raf = requestAnimationFrame(step)
    }
    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
  }, [value, durationMs])

  return Number.isFinite(display) ? display.toFixed(decimals) : '—'
}
