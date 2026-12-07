import { __dayjs } from '../../../../libs/nofbiz/nofbiz.base.js'
import {
  LIST_PACKAGES,
  LIST_TIMELINE_ENTRIES,
  LIST_EXTERNAL_PACKAGES,
  LIST_EXTERNAL_ITEMS,
  LIST_EXTERNAL_LOG,
} from '../../../../utils/constants.js'
import { DAYJS_FORMAT, buildDateRangeClause } from '../../../../utils/date-helpers.js'
import { readItemsInIdWindows } from '../../../../utils/list-read.js'
import { externalRecords, externalCategoryRecords, buildDispatchIndex, dispatchDate } from './report-stats.js'

/**
 * Month-scoped data loading for reports. Reports always cover exactly ONE
 * calendar month. Pending items are dropped here (never relevant for reporting).
 * - Internal mail and external tracked collections: DISPATCHED in the month,
 *   dated by their first timeline entry after `pending` (see buildDispatchIndex),
 *   not by Created. For external collections that entry is the registration.
 * - External logged mail: CREATED in the month (no workflow, no timeline).
 */

const MONTH_KEY_FORMAT = 'YYYY-MM'

export const currentMonthKey = () => __dayjs().format(MONTH_KEY_FORMAT)
export const monthStart = (key) => __dayjs(`${key}-01`).startOf('month')
export const monthLabel = (key) => monthStart(key).format('MMMM YYYY')
const shiftMonthKey = (key, months) => monthStart(key).add(months, 'month').format(MONTH_KEY_FORMAT)

/** Most recent `count` months (current first), as { key, label }. */
export function recentMonths(count = 24) {
  const now = monthStart(currentMonthKey())
  return Array.from({ length: count }, (_, i) => {
    const key = now.subtract(i, 'month').format(MONTH_KEY_FORMAT)
    return { key, label: monthLabel(key) }
  })
}

const notPending = (item) => item.Status !== 'pending'

// Server-side Created range is padded by a day on each side. The CAML bound
// and the browser can disagree on time zone (UTC vs Lisbon summer time), and
// collection items are written just after their header (may cross midnight).
// Exact month membership is decided client-side (dispatch month / title joins).
const RANGE_PAD_DAYS = 1

// Identical reads in flight at the same time share one request: the summary
// loads internal and external mail together, and both need the same timeline
// window. Entries are dropped once settled, so nothing is cached.
const readsInFlight = new Map()

/**
 * Items Created between the start of `fromKey` and the end of `toKey` (padded,
 * see RANGE_PAD_DAYS). Created is not indexed, so the range is applied inside
 * threshold-safe ID windows (a plain Where on it fails once a list passes
 * 5,000 items). Callers must not mutate the returned array (may be shared).
 */
function getCreatedBetween(siteApi, listName, fromKey, toKey) {
  const id = `${listName}|${fromKey}|${toKey}`
  if (!readsInFlight.has(id)) {
    const from = monthStart(fromKey).subtract(RANGE_PAD_DAYS, 'day').format(DAYJS_FORMAT)
    const to = monthStart(toKey).endOf('month').add(RANGE_PAD_DAYS, 'day').format(DAYJS_FORMAT)
    const read = readItemsInIdWindows(siteApi, listName, { where: buildDateRangeClause(from, to, 'Created') })
      .finally(() => readsInFlight.delete(id))
    readsInFlight.set(id, read)
  }
  return readsInFlight.get(id)
}

// Status changes happen after creation, so the timeline window extends past the
// report month. Bounded to keep old-month reports from pulling the whole list;
// deliveries slower than this are not attributed a delivery time.
const TIMELINE_TAIL_MONTHS = 3
const timelineEndKey = (key) => shiftMonthKey(key, TIMELINE_TAIL_MONTHS)

// Mail is dispatched some time after it is registered (internal drop-off), so
// a month's dispatches include records registered in earlier months. Records
// and their timeline are read from this many months back; mail registered
// longer than this before its dispatch is not picked up.
const DISPATCH_LOOKBACK_MONTHS = 2
const lookbackKey = (key) => shiftMonthKey(key, -DISPATCH_LOOKBACK_MONTHS)

/** Timeline entries belonging to `records` (by tracking number). */
function timelineFor(timeline, records) {
  const titles = new Set(records.map(r => r.Title))
  return timeline.filter(e => titles.has(e.Title))
}

/**
 * Workflow records (internal packages or external tracked collections)
 * dispatched in month `key`, plus the timeline read with them. `dispatchedIn`
 * is the row predicate applied: not pending and dispatched in the month per the
 * timeline (dispatchDate). Mail registered on the 30th and dispatched on the
 * 2nd belongs to the later month.
 */
async function readDispatched(siteApi, listName, key) {
  const [records, timeline] = await Promise.all([
    getCreatedBetween(siteApi, listName, lookbackKey(key), key),
    getCreatedBetween(siteApi, LIST_TIMELINE_ENTRIES, lookbackKey(key), timelineEndKey(key)),
  ])
  const dispatchIndex = buildDispatchIndex(timeline)
  const dispatchedIn = (row) =>
    notPending(row) && dispatchDate(row, dispatchIndex).format(MONTH_KEY_FORMAT) === key
  return { records: records.filter(dispatchedIn), timeline, dispatchIndex, dispatchedIn }
}

/**
 * Internal mail dispatched in one month.
 * @returns {Promise<{ packages: object[], timeline: object[] }>}
 */
export async function fetchInternalMonth(siteApi, key) {
  const { records: packages, timeline } = await readDispatched(siteApi, LIST_PACKAGES, key)
  return { packages, timeline: timelineFor(timeline, packages) }
}

/**
 * External mail for one month, normalized via externalRecords(): tracked
 * collections dispatched (registered) in the month per the timeline, log rows
 * Created in it. Item rows are optional (the summary skips them).
 * @returns {Promise<{ tracked, logged, all, categories, timeline }>}
 */
export async function fetchExternalMonth(siteApi, key, { withItems = true } = {}) {
  const [{ records: headers, timeline, dispatchIndex, dispatchedIn }, logRows, items] = await Promise.all([
    readDispatched(siteApi, LIST_EXTERNAL_PACKAGES, key),
    getCreatedBetween(siteApi, LIST_EXTERNAL_LOG, key, key),
    withItems ? getCreatedBetween(siteApi, LIST_EXTERNAL_ITEMS, lookbackKey(key), key) : Promise.resolve([]),
  ])
  // Log rows have no timeline, so dispatchedIn dates them by Created.
  const recs = externalRecords(headers, logRows.filter(dispatchedIn), dispatchIndex)
  return {
    ...recs,
    categories: externalCategoryRecords(items, recs.tracked, recs.logged),
    timeline: timelineFor(timeline, recs.tracked),
  }
}
