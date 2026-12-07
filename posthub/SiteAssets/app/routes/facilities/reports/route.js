import {
  defineRoute,
  Container,
  Text,
  Button,
  Router,
  getIcon,
  Toast,
  SiteApi,
  Loader,
} from '../../../libs/nofbiz/nofbiz.base.js'

import { createNavbar } from '../../../components/navbar.js'
import { createChartCard } from '../../../components/chartCard.js'
import { createPageHeader } from '../../../components/pageHeader.js'
import { createGroupedBarChart } from '../../../components/charts/groupedBarChart.js'
import { createFlowMatrix } from '../../../components/charts/flowMatrix.js'

import { guardAccess } from '../../../utils/access.js'
import { TOOLTIPS } from '../../../utils/copy.js'

import { REPORTS_PATH, loadActiveLocationTitles, registerReportCleanup } from './utils/reportDashboard.js'
import { currentMonthKey, monthLabel, fetchInternalMonth, fetchExternalMonth } from './utils/report-data.js'
import { internalKpiCards, externalKpiCards } from './utils/report-kpis.js'
import {
  COLOR_OUTGOING,
  COLOR_INCOMING,
  shortLabel,
  buildDispatchIndex,
  reportOffices,
  internalOfficesIn,
  internalKpis,
  internalFlowMatrix,
  externalKpis,
  externalOfficeStats,
} from './utils/report-stats.js'

/**
 * Reports landing: current-month summary, internal mail (left) vs external
 * mail (right). Each panel (or its "Detailed view" button) opens the
 * month-scoped detail dashboard.
 */
export default defineRoute((config) => {
  config.setRouteTitle('Reports')

  // Facilities route: employee+ access required
  if (!guardAccess('EMPLOYEE')) return []

  const siteApi = new SiteApi()
  const monthKey = currentMonthKey()

  const { header } = createPageHeader({
    title: 'Reports',
    subtitle: `${monthLabel(monthKey)} so far. Open a full report for earlier months, office filters and exports.`,
    backPath: 'facilities',
  })

  /**
   * One clickable summary panel + its "Detailed view" button.
   * @returns {{ column: Container, kpiRow: Container, chartCard: object }}
   */
  function createSummaryPanel({ title, description, icon, detailPath, chartTitle, chartSubtitle, chartTooltip }) {
    const open = () => Router.navigateTo(`${REPORTS_PATH}/${detailPath}`)
    const kpiRow = new Container([], { class: 'reports-summary__kpis' })
    const chartCard = createChartCard({ title: chartTitle, subtitle: chartSubtitle, tooltip: chartTooltip, class: 'reports__card--scroll' })

    const panel = new Container([
      new Container([
        new Container([getIcon(icon)], { class: 'reports-summary__icon', as: 'span' }),
        new Container([
          new Text(title, { type: 'h2', class: 'reports-summary__title' }),
          new Text(description, { type: 'p', class: 'reports-summary__description' }),
        ]),
      ], { class: 'reports-summary__header' }),
      kpiRow,
      chartCard.card,
    ], {
      class: 'reports-summary__panel',
      onClickHandler: open,
    })

    const column = new Container([
      panel,
      new Button('Open Full Report', { onClickHandler: open, class: 'reports-summary__button' }),
    ], { class: 'reports-summary__column' })

    return { column, kpiRow, chartCard }
  }

  const internal = createSummaryPanel({
    title: 'Internal Mail',
    description: 'Mail sent between company offices',
    icon: 'mail-send-line',
    detailPath: 'internal-details',
    chartTitle: 'Mail Flow Between Offices',
    chartSubtitle: 'Origin (rows) to destination (columns)',
    chartTooltip: TOOLTIPS.reports.flowMatrix,
  })

  const external = createSummaryPanel({
    title: 'External Mail',
    description: 'Mail received from and sent to external parties',
    icon: 'mail-unread-line',
    detailPath: 'external-details',
    chartTitle: 'Volume by Office',
    chartSubtitle: 'Incoming and outgoing items per office',
    chartTooltip: TOOLTIPS.reports.volumeExternal,
  })

  // --- Charts ---

  let flowMatrix = null
  let volumeByOffice = null
  const isAborted = registerReportCleanup(config, () => [flowMatrix, volumeByOffice])

  function renderInternal({ packages, timeline }, activeOffices) {
    const buildings = reportOffices(activeOffices, internalOfficesIn(packages, timeline))
    const k = internalKpis(packages, timeline)
    internal.kpiRow.children = internalKpiCards(['sent', 'delivered', 'pctDelivered', 'avgTime'], k)
    flowMatrix = createFlowMatrix({ container: internal.chartCard.getMountElement(), labelFormatter: shortLabel })
    flowMatrix.render()
    flowMatrix.update({ buildings, matrix: internalFlowMatrix(packages, buildings, buildDispatchIndex(timeline)) })
  }

  function renderExternal(data, activeOffices) {
    const offices = reportOffices(activeOffices, data.all.map(r => r.office))
    const k = externalKpis(data, data.timeline)
    external.kpiRow.children = externalKpiCards(['incoming', 'outgoing', 'delivered', 'pctDelivered'], k)
    const stat = externalOfficeStats(data.all, offices)
    volumeByOffice = createGroupedBarChart({
      container: external.chartCard.getMountElement(),
      data: {
        categories: offices,
        series: [
          { name: 'Incoming', color: COLOR_INCOMING, values: offices.map(o => stat[o].incoming) },
          { name: 'Outgoing', color: COLOR_OUTGOING, values: offices.map(o => stat[o].outgoing) },
        ],
      },
      options: { labelFormatter: shortLabel },
    })
    volumeByOffice.render()
  }

  // --- Data ---

  const pageLoader = new Loader(new Text('Loading...'), { animation: 'pulse' })

  async function loadSummary() {
    if (isAborted()) return
    pageLoader.enable()
    const loading = Toast.loading('Loading reports...')
    const offices = await loadActiveLocationTitles(siteApi)
    const [internalRes, externalRes] = await Promise.allSettled([
      fetchInternalMonth(siteApi, monthKey),
      // Summary needs no item rows (categories). The timeline read is shared
      // with the internal fetch (same window, see getCreatedBetween).
      fetchExternalMonth(siteApi, monthKey, { withItems: false }),
    ])
    if (isAborted()) {
      loading.dismiss()
      return
    }

    if (internalRes.status === 'fulfilled') renderInternal(internalRes.value, offices)
    else console.error('[Reports.summary] internal mail load failed', internalRes.reason)
    if (externalRes.status === 'fulfilled') renderExternal(externalRes.value, offices)
    else console.error('[Reports.summary] external mail load failed', externalRes.reason)

    const failed = [internalRes, externalRes].filter(r => r.status === 'rejected').length
    if (failed) loading.error(failed === 2 ? 'Could not load reports. Refresh to try again.' : 'Some report data failed to load. Refresh to try again.')
    else loading.dismiss()
    pageLoader.disable()
  }

  // Defer to after the route mounts: Loader.enable() is a no-op on an unmounted loader.
  setTimeout(loadSummary, 0)

  const grid = new Container([internal.column, external.column], { class: 'reports-summary__grid' })
  const bodyArea = new Container([grid, pageLoader], { class: 'reports-summary__body' })
  const contentArea = new Container([header, bodyArea], { class: 'posthub__page-content' })

  return [createNavbar(), contentArea]
})
