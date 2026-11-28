function inRing(point, ring) {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [x, y] = ring[i]
    const [prevX, prevY] = ring[j]
    const cross = (point.lng - x) * (prevY - y) - (point.lat - y) * (prevX - x)
    if (cross === 0 && point.lng >= Math.min(x,prevX) && point.lng <= Math.max(x,prevX)
        && point.lat >= Math.min(y,prevY) && point.lat <= Math.max(y,prevY)) return 'edge'
    if ((y > point.lat) !== (prevY > point.lat) &&
        point.lng < (prevX - x) * (point.lat - y) / (prevY - y) + x) inside = !inside
  }
  return inside
}

export function containsPoint(geometry, point) {
  const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates
  return polygons.some(([outer, ...holes]) => {
    if (!inRing(point, outer)) return false
    return !holes.some((ring) => inRing(point, ring) === true)
  })
}

export function isInCityWards(wards, point) {
  if (!wards || !Number.isFinite(point?.lng) || !Number.isFinite(point?.lat)) return false
  return wards.features.some(({ bbox: [west, south, east, north], geometry }) =>
    point.lng >= west && point.lng <= east && point.lat >= south && point.lat <= north &&
    containsPoint(geometry, point))
}
