import { CircleHelp } from 'lucide-react'
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
import { COLUMN_TOOLTIPS, type ColumnTooltipId } from './columnTooltips'

/** Hover delay before tooltip appears — one line to tune (e.g. 500–1500). */
export const TOOLTIP_DELAY_MS = 5000

const TOOLTIP_FADE_MS = 175
const TOOLTIP_MAX_WIDTH_PX = 320
const VIEWPORT_MARGIN = 8
const CURSOR_OFFSET = 12

type Point = { x: number; y: number }

function useCoarsePointer() {
  const [coarse, setCoarse] = useState(false)
  useEffect(() => {
    const mq = window.matchMedia('(hover: none), (pointer: coarse)')
    const update = () => setCoarse(mq.matches)
    update()
    mq.addEventListener('change', update)
    return () => mq.removeEventListener('change', update)
  }, [])
  return coarse
}

function clampPosition(
  desired: Point,
  size: { w: number; h: number },
  anchor: Point,
): Point {
  const maxW = window.innerWidth - VIEWPORT_MARGIN * 2
  const maxH = window.innerHeight - VIEWPORT_MARGIN * 2
  const w = Math.min(size.w, maxW)
  const h = Math.min(size.h, maxH)

  let left = desired.x
  let top = desired.y

  if (left + w > window.innerWidth - VIEWPORT_MARGIN) {
    left = anchor.x - w - CURSOR_OFFSET
  }
  if (top + h > window.innerHeight - VIEWPORT_MARGIN) {
    top = anchor.y - h - CURSOR_OFFSET
  }
  if (left < VIEWPORT_MARGIN) left = VIEWPORT_MARGIN
  if (top < VIEWPORT_MARGIN) top = VIEWPORT_MARGIN
  if (left + w > window.innerWidth - VIEWPORT_MARGIN) {
    left = window.innerWidth - VIEWPORT_MARGIN - w
  }
  if (top + h > window.innerHeight - VIEWPORT_MARGIN) {
    top = window.innerHeight - VIEWPORT_MARGIN - h
  }

  return { x: left, y: top }
}

function TooltipLayer({
  id,
  content,
  position,
  visible,
  onMeasured,
}: {
  id: string
  content: string
  position: Point
  visible: boolean
  onMeasured: (size: { w: number; h: number }, anchor: Point) => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const anchorRef = useRef(position)
  anchorRef.current = position

  useLayoutEffect(() => {
    if (!visible || !ref.current) return
    const rect = ref.current.getBoundingClientRect()
    onMeasured({ w: rect.width, h: rect.height }, anchorRef.current)
  }, [visible, content, onMeasured])

  if (!visible) return null

  return createPortal(
    <div
      ref={ref}
      id={id}
      role="tooltip"
      className="pointer-events-none fixed z-[9999] rounded-lg border border-white/[0.12] bg-[#141820] px-3 py-2.5 text-[13px] leading-relaxed text-gray-200 shadow-lg shadow-black/50"
      style={{
        left: position.x,
        top: position.y,
        maxWidth: TOOLTIP_MAX_WIDTH_PX,
        opacity: 0,
        animation: `tooltip-fade-in ${TOOLTIP_FADE_MS}ms ease-out forwards`,
      }}
    >
      {content}
    </div>,
    document.body,
  )
}

export function ColumnTooltipTrigger({
  columnId,
  children,
  className = '',
  variant = 'header',
}: {
  columnId: ColumnTooltipId
  children: ReactNode
  className?: string
  variant?: 'header' | 'cell'
}) {
  const content = COLUMN_TOOLTIPS[columnId]
  const tooltipId = useId()
  const describedById = `col-tip-${columnId}-${tooltipId.replace(/:/g, '')}`
  const triggerRef = useRef<HTMLSpanElement>(null)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [visible, setVisible] = useState(false)
  const [position, setPosition] = useState<Point>({ x: 0, y: 0 })
  const anchorPoint = useRef<Point>({ x: 0, y: 0 })
  const coarse = useCoarsePointer()
  const touchOpen = useRef(false)

  const clearTimer = useCallback(() => {
    if (timerRef.current != null) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
  }, [])

  const hide = useCallback(() => {
    clearTimer()
    touchOpen.current = false
    setVisible(false)
  }, [clearTimer])

  const placeNear = useCallback((clientX: number, clientY: number) => {
    anchorPoint.current = { x: clientX, y: clientY }
    setPosition({
      x: clientX + CURSOR_OFFSET,
      y: clientY + CURSOR_OFFSET,
    })
  }, [])

  const showNow = useCallback(
    (clientX: number, clientY: number) => {
      placeNear(clientX, clientY)
      setVisible(true)
    },
    [placeNear],
  )

  const scheduleShow = useCallback(
    (clientX: number, clientY: number) => {
      clearTimer()
      timerRef.current = setTimeout(() => {
        showNow(clientX, clientY)
      }, TOOLTIP_DELAY_MS)
    },
    [clearTimer, showNow],
  )

  const onMeasured = useCallback(
    (size: { w: number; h: number }, anchor: Point) => {
      setPosition((prev) => {
        const next = clampPosition(prev, size, anchor)
        if (next.x === prev.x && next.y === prev.y) return prev
        return next
      })
    },
    [],
  )

  useEffect(() => {
    if (!visible || !coarse) return
    const onPointerDown = (e: PointerEvent) => {
      const t = e.target as Node
      if (triggerRef.current?.contains(t)) return
      const tip = document.getElementById(describedById)
      if (tip?.contains(t)) return
      hide()
    }
    document.addEventListener('pointerdown', onPointerDown)
    return () => document.removeEventListener('pointerdown', onPointerDown)
  }, [visible, coarse, hide, describedById])

  const onMouseEnter = (e: React.MouseEvent) => {
    if (coarse) return
    scheduleShow(e.clientX, e.clientY)
  }

  const onMouseMove = (e: React.MouseEvent) => {
    if (coarse || !visible) return
    placeNear(e.clientX, e.clientY)
  }

  const onMouseLeave = () => hide()

  const onFocus = (e: React.FocusEvent) => {
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
    showNow(rect.left + rect.width / 2, rect.bottom)
  }

  const onBlur = () => hide()

  const toggleTouch = (e: React.MouseEvent) => {
    e.stopPropagation()
    if (touchOpen.current) {
      hide()
      return
    }
    const rect = triggerRef.current?.getBoundingClientRect()
    const x = rect ? rect.left + rect.width / 2 : e.clientX
    const y = rect ? rect.bottom : e.clientY
    touchOpen.current = true
    showNow(x, y)
  }

  const onTriggerClick = (e: React.MouseEvent) => {
    if (!coarse) return
    toggleTouch(e)
  }

  const headerPad = variant === 'header' ? '' : 'block w-full min-w-0'

  return (
    <>
      <span
        ref={triggerRef}
        tabIndex={0}
        aria-describedby={visible ? describedById : undefined}
        className={`${headerPad} ${className} outline-none focus-visible:ring-1 focus-visible:ring-accent/50 rounded-sm`}
        onMouseEnter={onMouseEnter}
        onMouseMove={onMouseMove}
        onMouseLeave={onMouseLeave}
        onFocus={onFocus}
        onBlur={onBlur}
        onClick={onTriggerClick}
      >
        <span className="inline-flex items-center gap-1">
          {children}
          {coarse && (
            <button
              type="button"
              tabIndex={-1}
              aria-label={`${columnId} column help`}
              className="inline-flex shrink-0 rounded p-0.5 text-gray-500 hover:text-gray-300"
              onClick={toggleTouch}
            >
              <CircleHelp className="h-3 w-3" />
            </button>
          )}
        </span>
      </span>
      <TooltipLayer
        id={describedById}
        content={content}
        position={position}
        visible={visible}
        onMeasured={onMeasured}
      />
    </>
  )
}
