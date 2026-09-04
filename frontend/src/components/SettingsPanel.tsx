import { X } from 'lucide-react'
import { useState } from 'react'
import type { AppSettings } from '../types'
import { isStaticDataMode } from '../api'
import { WatchlistManager } from './WatchlistManager'

export function SettingsPanel({
  open,
  onClose,
  settings,
  watchlistTickers,
  watchlistLoading,
  onSave,
  onAddTicker,
  onRemoveTicker,
}: {
  open: boolean
  onClose: () => void
  settings: AppSettings | null
  watchlistTickers: string[]
  watchlistLoading: boolean
  onSave: (patch: Partial<AppSettings>) => Promise<void>
  onAddTicker: (t: string) => Promise<void>
  onRemoveTicker: (t: string) => Promise<void>
}) {
  const [saveError, setSaveError] = useState<string | null>(null)
  if (!open) return null

  const s = settings ?? {
    ibkr_enabled: false,
    ibkr_host: '127.0.0.1',
    ibkr_port: 4002,
    ibkr_client_id: 12,
    sell_threshold: 5,
    buy_threshold: -5,
    earnings_buffer_days: 7,
    forecast_horizon: 12,
    portfolio_size: 100000,
    feishu_webhook: '',
    scan_push_enabled: false,
    iv_a_push_enabled: false,
    alert_mode: false,
    alert_sensitivity: 'flip_only',
    last_alert_sent: '',
  }

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/50 backdrop-blur-sm">
      <button type="button" className="h-full flex-1" aria-label="Close settings" onClick={onClose} />
      <aside className="h-full w-full max-w-md overflow-y-auto border-l border-white/[0.08] bg-[#0b0d11] p-6 shadow-2xl">
        <div className="mb-6 flex items-center justify-between">
          <h2 className="font-sans text-lg font-semibold text-white">Settings</h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-2 hover:bg-white/5"
            aria-label="Close"
          >
            <X className="h-5 w-5 text-gray-400" />
          </button>
        </div>

        <form
          className="space-y-5"
          onSubmit={async (e) => {
            e.preventDefault()
            const fd = new FormData(e.currentTarget)
            setSaveError(null)
            if (isStaticDataMode) {
              try {
                await onSave({
                  scan_push_enabled: fd.get('scan_push_enabled') === 'on',
                  iv_a_push_enabled: fd.get('iv_a_push_enabled') === 'on',
                  alert_mode: fd.get('alert_mode') === 'on',
                })
                onClose()
              } catch {
                setSaveError('Could not save Feishu delivery settings')
              }
              return
            }
            await onSave({
              ibkr_enabled: fd.get('ibkr_enabled') === 'on',
              ibkr_host: String(fd.get('ibkr_host') || ''),
              ibkr_port: Number(fd.get('ibkr_port') || 4002),
              ibkr_client_id: Number(fd.get('ibkr_client_id') || 12),
              sell_threshold: Number(fd.get('sell_threshold')),
              buy_threshold: Number(fd.get('buy_threshold')),
              earnings_buffer_days: Number(fd.get('earnings_buffer_days')),
              forecast_horizon: Number(fd.get('forecast_horizon')),
              portfolio_size: Number(fd.get('portfolio_size')),
              feishu_webhook: String(fd.get('feishu_webhook') || ''),
              scan_push_enabled: fd.get('scan_push_enabled') === 'on',
              iv_a_push_enabled: fd.get('iv_a_push_enabled') === 'on',
              alert_mode: fd.get('alert_mode') === 'on',
              alert_sensitivity: String(fd.get('alert_sensitivity') || 'flip_only'),
            })
            onClose()
          }}
        >
          <WatchlistManager
            tickers={watchlistTickers}
            loading={watchlistLoading}
            onAdd={onAddTicker}
            onRemove={onRemoveTicker}
          />

          {isStaticDataMode ? (
            <div className="space-y-3 border-t border-white/[0.06] pt-5">
              <div className="text-xs font-medium uppercase tracking-wide text-gray-500">
                Feishu cloud delivery
              </div>
              <div className="space-y-2 rounded-lg border border-white/[0.08] bg-black/20 p-3 text-xs">
                <label className="flex items-center justify-between gap-4 text-gray-300">
                  <span>IV$ Grade A alerts</span>
                  <input type="checkbox" name="iv_a_push_enabled" defaultChecked={Boolean(s.iv_a_push_enabled)} />
                </label>
                <label className="flex items-center justify-between gap-4 text-gray-300">
                  <span>Full scan summary</span>
                  <input type="checkbox" name="scan_push_enabled" defaultChecked={Boolean(s.scan_push_enabled)} />
                </label>
                <label className="flex items-center justify-between gap-4 text-gray-300">
                  <span>Signal-movement alerts</span>
                  <input type="checkbox" name="alert_mode" defaultChecked={s.alert_mode !== false} />
                </label>
                <p className="border-t border-white/[0.06] pt-2 leading-5 text-gray-500">
                  Movement alerts cover signal flips, large net-edge changes, sharp price moves, and new Grade A setups. The Feishu webhook is never sent to the browser.
                </p>
              </div>
              {saveError && <p className="text-xs text-sell">{saveError}</p>}
              <button
                type="submit"
                className="w-full rounded-lg border border-accent/40 bg-accent/15 py-2.5 font-mono text-sm font-semibold text-accent hover:bg-accent/25"
              >
                Save cloud delivery
              </button>
            </div>
          ) : (
            <>
          <div className="border-t border-white/[0.06] pt-5">
            <label className="flex items-center gap-2 text-sm text-gray-300">
              <input type="checkbox" name="ibkr_enabled" defaultChecked={s.ibkr_enabled} />
              IBKR mode (Gateway / TWS)
            </label>
            <p className="mt-1 text-[11px] text-gray-500">
              Uses live IV when connected; otherwise falls back to yfinance with a [yf] hint.
            </p>
            <div className="mt-3 grid grid-cols-3 gap-3">
              <div>
                <label className="text-[11px] uppercase text-gray-500">Host</label>
                <input
                  name="ibkr_host"
                  defaultValue={s.ibkr_host}
                  className="mt-1 w-full rounded border border-white/[0.1] bg-black/30 px-2 py-1.5 font-mono text-xs"
                />
              </div>
              <div>
                <label className="text-[11px] uppercase text-gray-500">Port</label>
                <input
                  name="ibkr_port"
                  type="number"
                  defaultValue={s.ibkr_port}
                  className="mt-1 w-full rounded border border-white/[0.1] bg-black/30 px-2 py-1.5 font-mono text-xs"
                />
              </div>
              <div>
                <label className="text-[11px] uppercase text-gray-500">Client ID</label>
                <input
                  name="ibkr_client_id"
                  type="number"
                  defaultValue={s.ibkr_client_id}
                  className="mt-1 w-full rounded border border-white/[0.1] bg-black/30 px-2 py-1.5 font-mono text-xs"
                />
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <Field
              label="Sell threshold %"
              name="sell_threshold"
              defaultValue={s.sell_threshold}
            />
            <Field
              label="Buy threshold %"
              name="buy_threshold"
              defaultValue={s.buy_threshold}
            />
            <Field
              label="Earnings buffer (days)"
              name="earnings_buffer_days"
              defaultValue={s.earnings_buffer_days}
            />
            <Field
              label="GARCH horizon (days)"
              name="forecast_horizon"
              defaultValue={s.forecast_horizon}
            />
          </div>

          <div>
            <label className="text-[11px] uppercase text-gray-500">Portfolio size ($)</label>
            <input
              name="portfolio_size"
              type="number"
              defaultValue={s.portfolio_size}
              className="mt-1 w-full rounded border border-white/[0.1] bg-black/30 px-2 py-1.5 font-mono text-sm"
            />
          </div>

          <div>
            <label className="text-[11px] uppercase text-gray-500">Feishu webhook URL</label>
            <input
              name="feishu_webhook"
              defaultValue={s.feishu_webhook}
              className="mt-1 w-full rounded border border-white/[0.1] bg-black/30 px-2 py-1.5 font-mono text-xs"
            />
          </div>

          <div className="space-y-2 rounded-lg border border-white/[0.08] bg-black/20 p-3">
            <label className="flex items-center gap-2 text-sm text-gray-300">
              <input type="checkbox" name="scan_push_enabled" defaultChecked={Boolean(s.scan_push_enabled)} />
              Scan push to Feishu
            </label>
            <div className="text-[11px] text-gray-500">
              Sends full scan summary to Feishu only when enabled. Does not affect IV$ or background alerts.
            </div>
          </div>

          <div className="space-y-2 rounded-lg border border-white/[0.08] bg-black/20 p-3">
            <label className="flex items-center gap-2 text-sm text-gray-300">
              <input type="checkbox" name="iv_a_push_enabled" defaultChecked={Boolean(s.iv_a_push_enabled)} />
              IV$ Grade A push to Feishu
            </label>
            <div className="text-[11px] text-gray-500">
              Separate from scan summary: sends only when scan finds IV$ Grade A tickers. Off by default.
            </div>
          </div>

          <div className="space-y-2 rounded-lg border border-white/[0.08] bg-black/20 p-3">
            <label className="flex items-center gap-2 text-sm text-gray-300">
              <input type="checkbox" name="alert_mode" defaultChecked={Boolean(s.alert_mode)} />
              Background alerts
            </label>
            <div>
              <label className="text-[11px] uppercase text-gray-500">Alert sensitivity</label>
              <select
                name="alert_sensitivity"
                defaultValue={s.alert_sensitivity ?? 'flip_only'}
                className="mt-1 w-full rounded border border-white/[0.1] bg-black/30 px-2 py-1.5 font-mono text-xs"
              >
                <option value="flip_only">Only on signal flip</option>
                <option value="edge_every_scan">Every scan if edge &gt; threshold</option>
              </select>
            </div>
            <div className="font-mono text-[11px] text-gray-500">
              Last alert sent:{' '}
              {s.last_alert_sent ? new Date(s.last_alert_sent).toLocaleString() : '—'}
            </div>
          </div>

          <button
            type="submit"
            className="w-full rounded-lg border border-accent/40 bg-accent/15 py-2.5 font-mono text-sm font-semibold text-accent hover:bg-accent/25"
          >
            Save
          </button>
            </>
          )}
        </form>
      </aside>
    </div>
  )
}

function Field({
  label,
  name,
  defaultValue,
}: {
  label: string
  name: string
  defaultValue: number
}) {
  return (
    <div>
      <label className="text-[11px] uppercase text-gray-500">{label}</label>
      <input
        name={name}
        type="number"
        step="any"
        defaultValue={defaultValue}
        className="mt-1 w-full rounded border border-white/[0.1] bg-black/30 px-2 py-1.5 font-mono text-xs"
      />
    </div>
  )
}
