const MAX_SNAPSHOT_AGE_MS = 60_000;

export function evaluateTradingRisk({
  policy,
  account,
  positions = [],
  proposedOrder,
  now = Date.now(),
  activeHalt = null,
}) {
  const reasons = [];
  if (!policy || policy.enabled !== true) reasons.push('MANDATE_DISABLED');
  if (activeHalt) reasons.push('ACCOUNT_HALTED');
  if (!account) reasons.push('ACCOUNT_SNAPSHOT_MISSING');
  if (account) {
    const timestamp = Date.parse(account.brokerTimestamp);
    if (!Number.isFinite(timestamp) || now - timestamp > MAX_SNAPSHOT_AGE_MS || timestamp > now + 5_000) {
      reasons.push('ACCOUNT_SNAPSHOT_STALE');
    }
    if (!Number.isFinite(account.equity) || account.equity <= 0) reasons.push('INVALID_ACCOUNT_EQUITY');
    if (!Number.isFinite(account.realisedDayPnl)) reasons.push('INVALID_DAILY_PNL');
    if (Number.isFinite(account.realisedDayPnl) && account.realisedDayPnl <= -Math.abs(policy.maxDailyLoss)) {
      reasons.push('DAILY_LOSS_LIMIT_REACHED');
    }
  }
  if (!Array.isArray(positions)) reasons.push('POSITIONS_UNAVAILABLE');
  else {
    const open = positions.filter(position => position.status === 'open');
    if (open.length >= Number(policy.maxOpenPositions)) reasons.push('MAX_OPEN_POSITIONS_REACHED');
    if (open.some(position => !Number.isFinite(position.quantity) || position.quantity <= 0 ||
      !Number.isFinite(position.markPrice) || position.markPrice <= 0)) reasons.push('POSITION_DATA_INVALID');
  }
  if (!proposedOrder || !Number.isFinite(proposedOrder.notional) || proposedOrder.notional <= 0) {
    reasons.push('ORDER_NOTIONAL_INVALID');
  }
  if (account && proposedOrder && Number.isFinite(proposedOrder.notional) &&
      proposedOrder.notional > account.equity) reasons.push('INSUFFICIENT_EQUITY_FOR_NOTIONAL');
  return { allowed: reasons.length === 0, reasons };
}
