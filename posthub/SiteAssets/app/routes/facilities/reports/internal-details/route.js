import { defineRoute, SiteApi } from '../../../../libs/nofbiz/nofbiz.base.js'

import { createDataTable } from '../../../../components/dataTable.js'
import { createDonutChart } from '../../../../components/charts/donutChart.js'
import { createGroupedBarChart } from '../../../../components/charts/groupedBarChart.js'
import { createHorizontalBarChart } from '../../../../components/charts/horizontalBarChart.js'
import { createFlowMatrix, FLOW_MATRIX_LABELS } from '../../../../components/charts/flowMatrix.js'
import { createLineChart } from '../../../../components/charts/lineChart.js'

import { STATUS_LABELS, TRACKING_NUMBER_LABEL } from '../../../../utils/constants.js'
import { getUserDisplayName } from '../../../../utils/user-helpers.js'
import { guardAccess } from '../../../../utils/access.js'
import { TOOLTIPS } from '../../../../utils/copy.js'

import { createReportDashboard } from '../utils/reportDashboard.js'
import { fetchInternalMonth, monthStart } from '../utils/report-data.js'
import { internalKpiCards } from '../utils/report-kpis.js'
import {
  COLOR_OUTGOING,
  COLOR_INCOMING,
  shortLabel,
  colorFor,
  avg,
  sumBy,
  pct,
  fmtPctValue,
  formatDuration,
  statusSlices,
  getOrigin,
  dispatchDate,
  packageDeliveryMs,
  avgTimeByGroup,
  weeklySeries,
  reportOffices,
  destinationOf,
  addressedTo,
  internalOfficesIn,
  internalKpis,
  internalBuildingStats,
  internalFlowMatrix,
  filterInternalByBuilding,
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
  config.setRouteTitle('Internal Mail Report')

  // Facilities route: employee+ access required
  if (!guardAccess('EMPLOYEE')) return []

  const siteApi = new SiteApi()
  const T = TOOLTIPS.reports

  /**
   * All aggregates for the selected month + building filter. Filtered: charts
   * and table cover mail sent from or addressed to the office; KPIs and the
   * status donut are the office's own figures (its row in the table).
   */
  function compute({ data, office, offices, monthKey }) {
    const buildings = reportOffices(offices, internalOfficesIn(data.packages, data.timeline))
    const cur = filterInternalByBuilding(data.packages, data.timeline, office)
    const k = internalKpis(cur.packages, cur.timeline, office)
    const { stat, dispatchIndex } = internalBuildingStats(cur.packages, cur.timeline, buildings)
    const { rows: avgRows, byGroup: avgByBuilding } = avgTimeByGroup(cur.packages, cur.timeline, buildings, destinationOf)

    // % Delivered per office mirrors the KPI (Delivered / Sent): delivered as a
    // share of all mail addressed to the office, so the Total row equals the KPI.
    const indicatorRows = buildings.map(b => ({
      building: b,
      ...stat[b],
      pctDelivered: pct(stat[b].delivered, stat[b].addressed),
      avg: avgByBuilding[b] || 0,
    }))
    const sumOf = (key) => sumBy(indicatorRows, r => r[key])

    return {
      buildings,
      office,
      cur,
      dispatchIndex,
      k,
      avgRows,
      indicatorRows,
      indicatorTotals: {
        building: 'Total',
        sent: sumOf('sent'),
        addressed: sumOf('addressed'),
        received: sumOf('received'),
        delivered: sumOf('delivered'),
        pctDelivered: pct(sumOf('delivered'), sumOf('addressed')),
        avg: avg([...packageDeliveryMs(cur.timeline).values()]),
      },
      flow: internalFlowMatrix(cur.packages, buildings, dispatchIndex),
      weekly: weeklySeries(cur.packages, monthStart(monthKey), buildings, {
        groupOf: pkg => getOrigin(pkg, dispatchIndex),
        dateOf: pkg => dispatchDate(pkg, dispatchIndex),
      }),
      // Same set as % Delivered, so the donut's center matches its slices.
      statuses: statusSlices(addressedTo(cur.packages, office)),
    }
  }

  function render(m, charts) {
    const { buildings, k } = m

    charts.volumeByBuilding.update({
      categories: buildings,
      series: [
        { name: 'Sent', color: COLOR_OUTGOING, values: m.indicatorRows.map(r => r.sent) },
        { name: 'Received', color: COLOR_INCOMING, values: m.indicatorRows.map(r => r.received) },
      ],
    })
    charts.volumeDonut.update(
      m.indicatorRows.map((r, i) => ({ label: shortLabel(r.building), value: r.sent, color: colorFor(i) })),
      { centerLabel: String(m.indicatorTotals.sent), centerSublabel: m.office ? 'from or to office' : 'total sent' },
    )
    charts.flowMatrix.update({ buildings, matrix: m.flow })
    charts.weekly.update({ series: m.weekly })
    charts.avgTime.update(m.avgRows)
    charts.indicators.update({
      columns: [
        { key: 'building', label: 'Office', align: 'left', isHeader: true },
        { key: 'sent', label: 'Sent', align: 'right', tooltip: T.sentInternal },
        { key: 'received', label: 'Received', align: 'right', tooltip: T.receivedInternal },
        { key: 'delivered', label: 'Delivered', align: 'right', tooltip: T.deliveredInternal },
        { key: 'pctDelivered', label: '% Delivered', align: 'right', format: fmtPctValue, tooltip: T.deliveredPctInternal },
        { key: 'avg', label: 'Avg Time', align: 'right', format: formatDuration, tooltip: T.avgDeliveryTimeInternal },
      ],
      rows: m.indicatorRows.map(r => ({ ...r, building: shortLabel(r.building) })),
      footer: m.indicatorTotals,
    })
    charts.statusDonut.update(m.statuses, { centerLabel: fmtPctValue(k.pctDelivered), centerSublabel: 'delivered' })

    return internalKpiCards(['sent', 'received', 'delivered', 'pctDelivered', 'avgTime'], k)
  }

  function exportSheets(m, info) {
    const { k } = m
    const deliveryMs = packageDeliveryMs(m.cur.timeline)
    return [
      {
        name: 'Summary',
        rows: kpiSheetRows(info, [
          ['Sent', k.sent],
          ['Received', k.received],
          ['Delivered', k.delivered],
          ['% Delivered', toPct(k.pctDelivered)],
          ['Avg delivery time (h)', toHours(k.avgMs)],
        ]),
      },
      {
        name: 'By office',
        rows: [...m.indicatorRows, m.indicatorTotals].map(r => ({
          Office: r.building,
          Sent: r.sent,
          'Addressed (incl. in transit)': r.addressed,
          Received: r.received,
          Delivered: r.delivered,
          '% Delivered': toPct(r.pctDelivered),
          'Avg delivery time (h)': toHours(r.avg),
        })),
      },
      {
        name: 'Flow between offices',
        rows: matrixSheetRows(m.buildings, m.buildings, m.flow, { ...FLOW_MATRIX_LABELS, rowLabel: shortLabel }),
      },
      { name: 'Weekly volume', rows: weeklySheetRows(m.weekly) },
      { name: 'Status', rows: statusSheetRows(m.statuses, 'Items') },
      {
        name: 'Items',
        rows: m.cur.packages.map(pkg => ({
          [TRACKING_NUMBER_LABEL]: pkg.Title,
          Status: STATUS_LABELS[pkg.Status] || pkg.Status,
          Origin: getOrigin(pkg, m.dispatchIndex),
          Destination: destinationOf(pkg),
          Sender: getUserDisplayName(pkg.Sender),
          Recipient: getUserDisplayName(pkg.Recipient),
          'Registered On': formatDateTime(pkg.Created),
          'Dispatched On': formatDateTime(dispatchDate(pkg, m.dispatchIndex)),
          'Delivery time (h)': toHours(deliveryMs.get(pkg.Title)),
        })),
      },
    ]
  }

  return createReportDashboard(config, {
    siteApi,
    reportKey: 'internal',
    title: 'Internal Mail Report',
    subtitle: 'mail dispatched between offices, with delivery rates and times.',
    filterLabel: 'Office',
    filterHint: 'Origin or destination',
    rows: [
      {
        class: 'reports__overview',
        cards: [
          { key: 'volumeByBuilding', title: 'Volume by Office', subtitle: 'Sent and received per office', tooltip: T.volumeInternal },
          { key: 'volumeDonut', title: 'Share by Origin Office', subtitle: 'Share of sent mail per drop-off office' },
          { key: 'flowMatrix', title: 'Mail Flow Between Offices', subtitle: 'Origin (rows) to destination (columns)', scroll: true, tooltip: T.flowMatrix },
        ],
      },
      {
        class: 'reports__detail-2col',
        cards: [
          { key: 'weekly', title: 'Weekly Volume by Office', subtitle: 'Mail sent per week, by origin office', tooltip: T.weekly },
          { key: 'avgTime', title: 'Avg Delivery Time by Office', subtitle: 'Dispatch to collection, by destination office', tooltip: T.avgDeliveryTimeInternal },
        ],
      },
      {
        class: 'reports__summary',
        cards: [
          { key: 'indicators', title: 'Indicators by Office', subtitle: 'Volumes and delivery per office', scroll: true, tooltip: T.indicatorsInternal },
          { key: 'statusDonut', title: 'Status Breakdown', subtitle: "Current status of the month's mail", tooltip: T.statusInternal },
        ],
      },
    ],
    createCharts: (m) => ({
      volumeByBuilding: createGroupedBarChart({ container: m.volumeByBuilding, data: { categories: [], series: [] }, options: { labelFormatter: shortLabel } }),
      volumeDonut: createDonutChart({ container: m.volumeDonut, data: [] }),
      flowMatrix: createFlowMatrix({ container: m.flowMatrix, labelFormatter: shortLabel }),
      weekly: createLineChart({ container: m.weekly, data: { series: [] }, options: { ticksAtPoints: true } }),
      avgTime: createHorizontalBarChart({ container: m.avgTime, data: [], options: { valueFormatter: formatDuration } }),
      indicators: createDataTable({ container: m.indicators }),
      statusDonut: createDonutChart({ container: m.statusDonut, data: [] }),
    }),
    load: (monthKey) => fetchInternalMonth(siteApi, monthKey),
    compute,
    render,
    exportSheets,
  })
})
