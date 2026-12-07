import { Container, Text } from '../libs/nofbiz/nofbiz.base.js'
import { createTextWithTooltip } from '../utils/tooltip.js'

/**
 * Reusable KPI tile.
 *
 * @param {object} args
 * @param {string} args.label    Caption above the value (e.g. "Total Mail").
 * @param {string|number} args.value  Primary metric, large.
 * @param {string} [args.sublabel]    Optional smaller line below value (e.g. unit, comparison).
 * @param {string} [args.modifier]    Optional BEM modifier (adds posthub__kpi-card--{modifier}).
 * @param {string} [args.icon]        Optional icon SVG string (from getIcon).
 * @param {string} [args.tooltip]     Hover help on the label: how the metric is calculated.
 */
export function createKpiCard({ label, value, sublabel, modifier, icon, tooltip }) {
  const cls = modifier ? `posthub__kpi-card posthub__kpi-card--${modifier}` : 'posthub__kpi-card'

  const headerChildren = []
  if (icon) {
    headerChildren.push(new Container([icon], { class: 'posthub__kpi-card__icon', as: 'span' }))
  }
  headerChildren.push(createTextWithTooltip(label, tooltip, { type: 'p', class: 'posthub__kpi-card__label' }))

  const children = [
    new Container(headerChildren, { class: 'posthub__kpi-card__header' }),
    new Text(String(value), { type: 'p', class: 'posthub__kpi-card__value' }),
  ]

  if (sublabel) {
    children.push(new Container(
      [new Text(sublabel, { type: 'span', class: 'posthub__kpi-card__sublabel' })],
      { class: 'posthub__kpi-card__footer' },
    ))
  }

  return new Container(children, { class: cls })
}
