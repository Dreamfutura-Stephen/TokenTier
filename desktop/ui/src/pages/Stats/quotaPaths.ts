import { sameQuotaCycle, type Point } from '../../lib/quotaHistory.ts'

export function quotaPaths(points: Point[], percent: boolean, x: (t: number) => number, y: (n: number) => number, cumulative = false) {
  const paths = { path: '', bridge: '' }
  let last: keyof typeof paths | undefined
  let previous = ''
  for (const [i, point] of points.entries()) {
    const [at, value] = point
    const position = +x(at).toFixed(3) + ' ' + +y(value).toFixed(3)
    if (i) {
      const before = points[i - 1]
      // A dashed connector is visual context only. It never creates samples for forecasts.
      const continuous = percent ? sameQuotaCycle(before, point) : at - before[0] <= 1800 && (cumulative ? value >= before[1] : value <= before[1])
      const kind = continuous ? 'path' : 'bridge'
      if (kind !== last) paths[kind] += 'M' + previous
      paths[kind] += 'L' + position
      last = kind
    }
    previous = position
  }
  return paths
}
