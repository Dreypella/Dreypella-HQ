const MAX_SNAPSHOT_AGE_MS = 60_000;
const FUTURE_CLOCK_TOLERANCE_MS = 5_000;

export function evaluateTradingRisk({
  policy,
  account,
  positions,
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
    if (!Number.isFinite(timestamp) || now - timestamp > MAX_SNAPSHOT_AGE_MS ||
        timestamp > now + FUTURE_CLOCK_TOLERANCE_MS) reasons.push('ACCOUNT_SNAPSHOT_STALE');
    if (!Number.isFinite(account.equity) || account.equity <= 0) reasons.push('INVALID_ACCOUNT_EQUITY');
    if (account.dailyPnlComplete !== true) reasons.push('DAILY_PNL_INCOMPLETE');
    if (!Number.isFinite(account.realisedDayPnl) ||
        !Number.isFinite(account.unrealisedDayPnl ?? 0) ||
        !Number.isFinite(account.feesDay ?? 0) ||
        !Number.isFinite(account.swapsDay ?? 0)) {
      reasons.push('INVALID_DAILY_PNL');
    } else if (Number.isFinite(policy?.maxDailyLoss) && policy.maxDailyLoss > 0 &&
        account.realisedDayPnl + (account.unrealisedDayPnl ?? 0) - Math.abs(account.feesDay ?? 0) - Math.abs(account.swapsDay ?? 0) <= -Math.abs(policy.maxDailyLoss)) {
      reasons.push('DAILY_LOSS_LIMIT_REACHED');
    } else if (!Number.isFinite(policy?.maxDailyLoss) || policy.maxDailyLoss <= 0) {
      reasons.push('DAILY_LOSS_LIMIT_NOT_CONFIGURED');
    }
    if (Number.isFinite(account.marginAvailable) && account.marginAvailable < 0) {
      reasons.push('INVALID_MARGIN_DATA');
    }
    if (account.reconciliationStatus !== 'matched') {
      reasons.push('ACCOUNT_RECONCILIATION_MISMATCH');
    }
    if (account.marginReconciliationStatus !== 'matched') reasons.push('MARGIN_RECONCILIATION_MISMATCH')
  }

  if (!Array.isArray(positions)) reasons.push('POSITIONS_UNAVAILABLE');
  else {
    const open = positions.filter(position => position.status === 'open');
    if (!Number.isInteger(policy?.maxOpenPositions) || policy.maxOpenPositions < 1) {
      reasons.push('MAX_POSITIONS_NOT_CONFIGURED');
    } else if (open.length >= policy.maxOpenPositions) reasons.push('MAX_OPEN_POSITIONS_REACHED');
    if (open.some(position => !Number.isFinite(position.quantity) || position.quantity <= 0 ||
        !Number.isFinite(position.markPrice) || position.markPrice <= 0 ||
        !['long', 'short'].includes(position.side))) reasons.push('POSITION_DATA_INVALID');
    if (positions.some(position => position.status === 'discrepancy')) {
      reasons.push('POSITION_RECONCILIATION_MISMATCH');
    }
  }

  if (!proposedOrder || !Number.isFinite(proposedOrder.notional) || proposedOrder.notional <= 0) {
    reasons.push('ORDER_NOTIONAL_INVALID');
  } else {
    if (Number.isFinite(policy?.maxOrderNotional) &&
        proposedOrder.notional > policy.maxOrderNotional) reasons.push('MAX_ORDER_NOTIONAL_EXCEEDED');
    if (account && Number.isFinite(account.equity) && proposedOrder.notional > account.equity) {
      reasons.push('INSUFFICIENT_EQUITY_FOR_NOTIONAL');
    }
    if (account && Number.isFinite(account.marginAvailable) &&
        Number.isFinite(proposedOrder.requiredMargin) &&
        proposedOrder.requiredMargin > account.marginAvailable) reasons.push('INSUFFICIENT_MARGIN');
  }
  return { allowed: reasons.length === 0, reasons: [...new Set(reasons)] };
}
