/** Chart wording. The widget passes its translations; the core falls back to English. */
export type VizText = (id: string, values?: Record<string, string | number>) => string

export const VIZ_TEXT_EN: Record<string, string> = {
  vizRowsShown: '{shown} of {total} rows shown.',
  vizMissing: 'Missing bars are suppressed or empty values.',
  vizOther: 'Other',
  vizOtherNote: '{count} smaller parts are combined as Other.',
  vizShareOfShown: 'Shares are of the groups shown; suppressed groups are left out.',
  vizSample: 'A sample of {shown} of {total} records is plotted.',
  vizFit: 'Linear fit, r = {r}',
  vizSuppressed: 'suppressed or empty',
  vizInside: 'Inside the area',
  vizOutside: 'Outside the area',
  vizRecords: 'records',
  vizBy: '{value} by {group}',
  vizOf: '{stat} of {field}',
  vizSmallGroups: 'Groups with fewer than {k} records are not shown.',
  vizHot99: 'Hot spot 99%',
  vizHot95: 'Hot spot 95%',
  vizHot90: 'Hot spot 90%',
  vizNs: 'Not significant',
  vizCold90: 'Cold spot 90%',
  vizCold95: 'Cold spot 95%',
  vizCold99: 'Cold spot 99%',
  vizStatCount: 'count',
  vizStatSum: 'sum',
  vizStatMean: 'mean',
  vizStatAvg: 'mean',
  vizStatMedian: 'median',
  vizStatStd: 'standard deviation',
  vizStatStddev: 'standard deviation',
  vizStatMin: 'minimum',
  vizStatMax: 'maximum'
}

export const defaultVizText: VizText = (id, values) => fill(VIZ_TEXT_EN[id] ?? id, values)

export function fill (template: string, values?: Record<string, string | number>): string {
  return values ? template.replace(/\{(\w+)\}/g, (m, k: string) => (k in values ? String(values[k]) : m)) : template
}
