const numberFormat = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 })
const matchDate = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata',
})

export const studioAccessKey = 'cricedge_studio_access'
export const reportTabs = ['Overview', 'Pitch', 'Teams', 'Players', 'Matchups', 'Weather', 'Expert Analysis']
export const show = (value, suffix = '') => value == null ? '—' : (typeof value === 'number' ? numberFormat.format(value) : value) + suffix
export const localTime = value => value ? matchDate.format(new Date(value)) + ' IST' : '—'
