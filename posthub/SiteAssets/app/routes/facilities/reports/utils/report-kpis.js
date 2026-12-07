import { getIcon } from '../../../../libs/nofbiz/nofbiz.base.js'
import { createKpiCard } from '../../../../components/kpiCard.js'
import { TOOLTIPS } from '../../../../utils/copy.js'
import { fmtPctValue, formatDuration } from './report-stats.js'

/**
 * KPI tile definitions shared by the reports summary and the detail pages, so
 * a metric has the same label, icon, sublabel and tooltip everywhere.
 * `value` / `sublabel` (when a function) take the object from internalKpis()
 * or externalKpis().
 */
const T = TOOLTIPS.reports

const INTERNAL_KPIS = {
  sent: { label: 'Sent', icon: 'send-plane-line', value: k => k.sent, tooltip: T.sentInternal },
  received: { label: 'Received', icon: 'inbox-line', value: k => k.received, tooltip: T.receivedInternal },
  delivered: { label: 'Delivered', icon: 'checkbox-circle-line', value: k => k.delivered, tooltip: T.deliveredInternal },
  pctDelivered: { label: '% Delivered', icon: 'check-double-line', modifier: 'delivered', value: k => fmtPctValue(k.pctDelivered), tooltip: T.deliveredPctInternal },
  avgTime: { label: 'Avg Delivery Time', icon: 'route-line', value: k => formatDuration(k.avgMs), sublabel: 'dispatch to collection', tooltip: T.avgDeliveryTimeInternal },
}

const EXTERNAL_KPIS = {
  incoming: { label: 'Incoming', icon: 'inbox-line', value: k => k.incoming, sublabel: k => `${k.trackedQty} tracked, ${k.loggedIncomingQty} logged`, tooltip: T.incomingExternal },
  outgoing: { label: 'Outgoing', icon: 'send-plane-line', value: k => k.outgoing, tooltip: T.outgoing },
  delivered: { label: 'Delivered', icon: 'checkbox-circle-line', value: k => k.delivered, sublabel: 'tracked items', tooltip: T.deliveredExternal },
  pctDelivered: { label: '% Delivered', icon: 'check-double-line', modifier: 'delivered', value: k => fmtPctValue(k.pctDelivered), sublabel: 'of tracked items', tooltip: T.deliveredPctExternal },
  avgTime: { label: 'Avg Delivery Time', icon: 'route-line', value: k => formatDuration(k.avgMs), sublabel: 'registration to collection', tooltip: T.avgDeliveryTimeExternal },
}

function kpiCards(defs, keys, k) {
  return keys.map((key) => {
    const { icon, value, sublabel, ...rest } = defs[key]
    return createKpiCard({
      ...rest,
      icon: getIcon(icon),
      value: value(k),
      sublabel: typeof sublabel === 'function' ? sublabel(k) : sublabel,
    })
  })
}

/** Internal KPI tiles, in `keys` order (keys of INTERNAL_KPIS). */
export const internalKpiCards = (keys, k) => kpiCards(INTERNAL_KPIS, keys, k)

/** External KPI tiles, in `keys` order (keys of EXTERNAL_KPIS). */
export const externalKpiCards = (keys, k) => kpiCards(EXTERNAL_KPIS, keys, k)
