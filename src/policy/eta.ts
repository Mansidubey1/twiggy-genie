import type { EtaBreakdown } from '../shared/types.js';

const EARTH_RADIUS_KM = 6371;
// Documented urban Indian delivery speed assumption: ~18 km/h effective average (traffic + pickup/handoff)
const AVG_SPEED_KM_PER_HOUR = 18;
const RIDER_DISPATCH_BUFFER_MIN = 3;
const CITY_FALLBACK_DISTANCE_KM = 3.2;

function toRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

export function haversineDistanceKm(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  // Multiply straight-line distance by 1.25 road-winding factor for realistic urban travel distance
  return Number((EARTH_RADIUS_KM * c * 1.25).toFixed(2));
}

export function calculateEta(params: {
  prepTimeMinutes: number;
  restaurantLat?: number | null;
  restaurantLng?: number | null;
  deliveryLat?: number | null;
  deliveryLng?: number | null;
}): EtaBreakdown {
  const prepTimeMinutes = Math.max(5, Math.round(params.prepTimeMinutes));
  const hasCoords =
    typeof params.restaurantLat === 'number' &&
    typeof params.restaurantLng === 'number' &&
    typeof params.deliveryLat === 'number' &&
    typeof params.deliveryLng === 'number';

  if (hasCoords) {
    const distanceKm = haversineDistanceKm(
      params.restaurantLat!,
      params.restaurantLng!,
      params.deliveryLat!,
      params.deliveryLng!
    );
    const travelTimeMinutes = Math.max(
      4,
      Math.round((distanceKm / AVG_SPEED_KM_PER_HOUR) * 60 + RIDER_DISPATCH_BUFFER_MIN)
    );
    return {
      prepTimeMinutes,
      travelTimeMinutes,
      totalEtaMinutes: prepTimeMinutes + travelTimeMinutes,
      distanceKm,
      model: 'haversine',
      assumptions: 'ETA = kitchen prep + rider travel (Haversine × 1.25 road factor at 18 km/h + 3 min handoff buffer).',
    };
  }

  const travelTimeMinutes = Math.max(
    4,
    Math.round((CITY_FALLBACK_DISTANCE_KM / AVG_SPEED_KM_PER_HOUR) * 60 + RIDER_DISPATCH_BUFFER_MIN)
  );
  return {
    prepTimeMinutes,
    travelTimeMinutes,
    totalEtaMinutes: prepTimeMinutes + travelTimeMinutes,
    distanceKm: CITY_FALLBACK_DISTANCE_KM,
    model: 'city_fallback',
    assumptions: `Fallback ETA using ${CITY_FALLBACK_DISTANCE_KM} km intra-city assumption (no delivery coordinates provided) at 18 km/h + 3 min handoff buffer.`,
  };
}
