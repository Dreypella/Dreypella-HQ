const CURRENCY_PATTERN = /^[A-Z]{3}$/;
const HIGH_IMPACT = new Set(['high', 'critical']);
const MAX_FEED_AGE_MS = 15 * 60_000;

function relevantCurrencies(symbol, explicit = []) {
  const values = new Set(explicit.filter(value => typeof value === 'string' && CURRENCY_PATTERN.test(value)));
  const normalized = String(symbol || '').toUpperCase();
  const forex = normalized.match(/^([A-Z]{3})[/_-]?([A-Z]{3})$/);
  if (forex) { values.add(forex[1]); values.add(forex[2]); }
  if (normalized.includes('XAU') || normalized.includes('GOLD')) values.add('USD');
  if (normalized.includes('XAG') || normalized.includes('SILVER')) values.add('USD');
  return [...values];
}

export function evaluateFundamentalContext({
  symbol,
  side,
  now = Date.now(),
  feedTimestamp,
  events = [],
  currencyCodes = [],
  blackoutBeforeMinutes = 30,
  blackoutAfterMinutes = 15,
  requireFreshFeed = true,
}) {
  const reasons = [];
  if (!['buy', 'sell'].includes(side)) reasons.push('FUNDAMENTAL_SIDE_INVALID');
  if (!Number.isFinite(blackoutBeforeMinutes) || blackoutBeforeMinutes < 0 ||
      !Number.isFinite(blackoutAfterMinutes) || blackoutAfterMinutes < 0) {
    reasons.push('FUNDAMENTAL_BLACKOUT_CONFIG_INVALID');
  }
  const feedTime = Date.parse(feedTimestamp);
  const feedFresh = Number.isFinite(feedTime) && now >= feedTime - 5_000 &&
    now - feedTime <= MAX_FEED_AGE_MS;
  if (requireFreshFeed && !feedFresh) reasons.push('FUNDAMENTAL_FEED_STALE');

  const relevant = new Set(relevantCurrencies(symbol, currencyCodes));
  if (!Array.isArray(events)) reasons.push('ECONOMIC_CALENDAR_UNAVAILABLE');
  else {
    for (const event of events) {
      if (!event || !relevant.has(event.currency) || !HIGH_IMPACT.has(String(event.impact || '').toLowerCase())) continue;
      const eventTime = Date.parse(event.timestamp);
      if (!Number.isFinite(eventTime)) {
        reasons.push('ECONOMIC_EVENT_TIME_INVALID');
        continue;
      }
      const before = blackoutBeforeMinutes * 60_000;
      const after = blackoutAfterMinutes * 60_000;
      if (now >= eventTime - before && now <= eventTime + after) {
        reasons.push('HIGH_IMPACT_EVENT_BLACKOUT');
        break;
      }
    }
  }
  return {
    allowed: reasons.length === 0,
    reasons: [...new Set(reasons)],
    relevantCurrencies: [...relevant],
    feedFresh,
  };
}
