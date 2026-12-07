import { defineRoute, SiteApi } from '../../../../libs/nofbiz/nofbiz.base.js'

import { createDataTable } from '../../../../components/dataTable.js'
import { createDonutChart } from '../../../../components/charts/donutChart.js'
import { createGroupedBarChart } from '../../../../components/charts/groupedBarChart.js'
import { createHorizontalBarChart } from '../../../../components/charts/horizontalBarChart.js'
import { createFlowMatrix } from '../../../../components/charts/flowMatrix.js'
import { createLineChart } from '../../../../components/charts/lineChart.js'

import { STATUS_LABELS, DIRECTION_LABELS, TRACKING_NUMBER_LABEL } from '../../../../utils/constants.js'
import { guardAccess } from '../../../../utils/access.js'
import { TOOLTIPS } from '../../../../utils/copy.js'

import { createReportDashboard } from '../utils/reportDashboard.js'
import { fetchExternalMonth, monthStart } from '../utils/report-data.js'
import { externalKpiCards } from '../utils/report-kpis.js'
import {
  COLOR_OUTGOING,
  COLOR_INCOMING,
  shortLabel,
  colorFor,
  sumBy,
  pct,
  fmtPctValue,
  formatDuration,
  statusSlices,
  packageDeliveryMs,
  avgTimeByGroup,
  crossMatrix,
  weeklySeries,
  reportOffices,
  externalKpis,
  externalOfficeStats,
  filterExternalByOffice,
} from '../utils/report-stats.js'
import {
  toHours,
  toPct,
  formatDateTime,
  kpiSheetRows,
  matrixSheetRows,
  weeklySheetRows,
  statusSheetRows,
} from '../utils/report-export.js'

export default defineRoute((config) => {
  config.setRouteTitle('External Mail Report')

  // Facilities route: employee+ access required
  if (!guardAccess('EMPLOYEE')) return []

  const siteApi = new SiteApi()
  const T = TOOLTIPS.reports
  // Donut slices beyond this are folded into "Other" (palette has 6 colors).
  const MAX_CATEGORY_SLICES = 5
  const officeOf = (r) => r.office
  const qtyOf = (r) => r.qty
  const dateOf = (r) => r.date

  /** Categories ordered by volume desc, as [{ category, qty }]. */
  function categoryTotals(records) {
    const totals = new Map()
    for (const r of records) totals.set(r.category, (totals.get(r.category) || 0) + r.qty)
    return [...totals].map(([category, qty]) => ({ category, qty })).sort((a, b) => b.qty - a.qty)
  }

  function categorySlices(totals) {
    const top = totals.slice(0, MAX_CATEGORY_SLICES)
    const otherQty = sumBy(totals.slice(MAX_CATEGORY_SLICES), t => t.qty)
    const slices = top.map((t, i) => ({ label: t.category, value: t.qty, color: colorFor(i) }))
    if (otherQty > 0) slices.push({ label: 'Other', value: otherQty, color: colorFor(MAX_CATEGORY_SLICES) })
    return slices
  }

  /** All aggregates for the selected month + office filter. */
  function compute({ data, office, offices: activeOffices, monthKey }) {
    const offices = reportOffices(activeOffices, data.all.map(officeOf))
    const cur = filterExternalByOffice(data, office)
    const k = externalKpis(cur, cur.timeline)
    const stat = externalOfficeStats(cur.all, offices)
    const { rows: avgRows, byGroup: avgByOffice } = avgTimeByGroup(cur.tracked, cur.timeline, offices, officeOf)

    const indicatorRows = offices.map(o => ({
      office: o,
      ...stat[o],
      pctDelivered: pct(stat[o].delivered, stat[o].tracked),
      avg: avgByOffice[o] || 0,
    }))
    const sumOf = (key) => sumBy(indicatorRows, r => r[key])

    const totals = categoryTotals(cur.categories)
    const categories = totals.map(t => t.category)

    return {
      offices,
      cur,
      k,
      avgRows,
      indicatorRows,
      indicatorTotals: {
        office: 'Total',
        incoming: sumOf('incoming'),
        outgoing: sumOf('outgoing'),
        tracked: sumOf('tracked'),
        delivered: sumOf('delivered'),
        pctDelivered: pct(sumOf('delivered'), sumOf('tracked')),
        avg: k.avgMs,
      },
      categoryTotal: sumBy(totals, t => t.qty),
      categorySlices: categorySlices(totals),
      categories,
      categoryMatrix: crossMatrix(cur.categories, categories, offices, r => r.category, officeOf, qtyOf),
      weekly: weeklySeries(cur.all, monthStart(monthKey), offices, { groupOf: officeOf, dateOf, weightOf: qtyOf }),
      statuses: statusSlices(cur.tracked, qtyOf),
    }
  }

  function render(m, charts) {
    const { offices, k } = m

    charts.volumeByOffice.update({
      categories: offices,
      series: [
        { name: 'Incoming', color: COLOR_INCOMING, values: m.indicatorRows.map(r => r.incoming) },
        { name: 'Outgoing', color: COLOR_OUTGOING, values: m.indicatorRows.map(r => r.outgoing) },
      ],
    })
    charts.categoryDonut.update(m.categorySlices, { centerLabel: String(m.categoryTotal), centerSublabel: 'items' })
    charts.categoryMatrix.update({ rows: m.categories, cols: offices, matrix: m.categoryMatrix })
    charts.weekly.update({ series: m.weekly })
    charts.avgTime.update(m.avgRows)
    charts.indicators.update({
      columns: [
        { key: 'office', label: 'Office', align: 'left', isHeader: true },
        { key: 'incoming', label: 'Incoming', align: 'right', tooltip: T.incomingExternal },
        { key: 'outgoing', label: 'Outgoing', align: 'right', tooltip: T.outgoing },
        { key: 'tracked', label: 'Tracked', align: 'right', tooltip: T.trackedExternal },
        { key: 'delivered', label: 'Delivered', align: 'right', tooltip: T.deliveredExternal },
        { key: 'pctDelivered', label: '% Delivered', align: 'right', format: fmtPctValue, tooltip: T.deliveredPctExternal },
        { key: 'avg', label: 'Avg Time', align: 'right', format: formatDuration, tooltip: T.avgDeliveryTimeExternal },
      ],
      rows: m.indicatorRows.map(r => ({ ...r, office: shortLabel(r.office) })),
      footer: m.indicatorTotals,
    })
    charts.statusDonut.update(m.statuses, { centerLabel: fmtPctValue(k.pctDelivered), centerSublabel: 'delivered' })

    return externalKpiCards(['incoming', 'outgoing', 'delivered', 'pctDelivered', 'avgTime'], k)
  }

  function exportSheets(m, info) {
    const { k } = m
    const deliveryMs = packageDeliveryMs(m.cur.timeline)
    return [
      {
        name: 'Summary',
        rows: kpiSheetRows(info, [
          ['Incoming items', k.incoming],
          ['Outgoing items', k.outgoing],
          ['Incoming tracked items', k.trackedQty],
          ['Incoming logged items', k.loggedIncomingQty],
          ['Delivered (tracked items)', k.delivered],
          ['% Delivered (of tracked)', toPct(k.pctDelivered)],
          ['Avg delivery time (h)', toHours(k.avgMs)],
        ]),
      },
      {
        name: 'By office',
        rows: [...m.indicatorRows, m.indicatorTotals].map(r => ({
          Office: r.office,
          Incoming: r.incoming,
          Outgoing: r.outgoing,
          Tracked: r.tracked,
          Delivered: r.delivered,
          '% Delivered': toPct(r.pctDelivered),
          'Avg delivery time (h)': toHours(r.avg),
        })),
      },
      {
        name: 'Categories by office',
        rows: matrixSheetRows(m.categories, m.offices, m.categoryMatrix, { corner: 'Category', rowTotal: 'Total', colTotal: 'Total' }),
      },
      { name: 'Weekly volume', rows: weeklySheetRows(m.weekly) },
      { name: 'Status', rows: statusSheetRows(m.statuses, 'Items') },
      {
        name: 'Tracked',
        rows: m.cur.tracked.map(r => ({
          [TRACKING_NUMBER_LABEL]: r.Title,
          Status: STATUS_LABELS[r.Status] || r.Status,
          Office: r.office,
          Items: r.qty,
          'Received On': formatDateTime(r.date),
          'Delivery time (h)': toHours(deliveryMs.get(r.Title)),
        })),
      },
      {
        name: 'Logged',
        rows: m.cur.logged.map(r => ({
          'Log ID': r.Title,
          Direction: DIRECTION_LABELS[r.direction] || r.direction,
          Office: r.office,
          Category: r.category,
          Quantity: r.qty,
          'Received On': formatDateTime(r.date),
        })),
      },
    ]
  }

  return createReportDashboard(config, {
    siteApi,
    reportKey: 'external',
    title: 'External Mail Report',
    subtitle: 'mail received from and sent to external parties, counted in items.',
    filterLabel: 'Office',
    filterHint: 'Receiving or sending office',
    rows: [
      {
        class: 'reports__overview',
        cards: [
          { key: 'volumeByOffice', title: 'Volume by Office', subtitle: 'Incoming and outgoing items per office', tooltip: T.volumeExternal },
          { key: 'categoryDonut', title: 'Volume by Category', subtitle: `Top ${MAX_CATEGORY_SLICES} categories, the rest grouped as Other`, tooltip: T.categoryCounting },
          { key: 'categoryMatrix', title: 'Categories by Office', subtitle: 'Category (rows) per office (columns)', scroll: true, tooltip: T.categoryCounting },
        ],
      },
      {
        class: 'reports__detail-2col',
        cards: [
          { key: 'weekly', title: 'Weekly Volume by Office', subtitle: 'Incoming and outgoing items per week, by office', tooltip: T.weekly },
          { key: 'avgTime', title: 'Avg Delivery Time by Office', subtitle: 'Registration to collection, tracked mail only', tooltip: T.avgDeliveryTimeExternal },
        ],
      },
      {
        class: 'reports__summary',
        cards: [
          { key: 'indicators', title: 'Indicators by Office', subtitle: 'Volumes and delivery per office', scroll: true, tooltip: T.indicatorsExternal },
          { key: 'statusDonut', title: 'Status Breakdown', subtitle: 'Current status of tracked items', tooltip: T.statusExternal },
        ],
      },
    ],
    createCharts: (m) => ({
      volumeByOffice: createGroupedBarChart({ container: m.volumeByOffice, data: { categories: [], series: [] }, options: { labelFormatter: shortLabel } }),
      categoryDonut: createDonutChart({ container: m.categoryDonut, data: [] }),
      categoryMatrix: createFlowMatrix({
        container: m.categoryMatrix,
        labelFormatter: shortLabel,
        rowLabelFormatter: (c) => c,
        labels: { corner: 'Category \\ Office', rowTotal: 'Total', colTotal: 'Total', cell: 'at' },
      }),
      weekly: createLineChart({ container: m.weekly, data: { series: [] }, options: { ticksAtPoints: true } }),
      avgTime: createHorizontalBarChart({ container: m.avgTime, data: [], options: { valueFormatter: formatDuration } }),
      indicators: createDataTable({ container: m.indicators }),
      statusDonut: createDonutChart({ container: m.statusDonut, data: [] }),
    }),
    load: (monthKey) => fetchExternalMonth(siteApi, monthKey),
    compute,
    render,
    exportSheets,
  })
})
