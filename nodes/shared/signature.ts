import { createHmac, timingSafeEqual } from 'crypto';

/** Deliveries more than this far from the receiver's clock are refused, in either direction. */
export const MAX_SIGNATURE_AGE_SECONDS = 300;

export type SignatureCheck =
	| { ok: true }
	| {
			ok: false;
			reason: 'missing-secret' | 'missing-headers' | 'missing-body' | 'stale' | 'mismatch';
	  };

function header(value: string | string[] | undefined): string {
	if (Array.isArray(value)) return value.length === 1 ? String(value[0]) : '';
	return typeof value === 'string' ? value.trim() : '';
}

/**
 * Checks one SuperSkope delivery. The signature is the hex HMAC-SHA256 of
 * `timestamp + '.' + rawBody`, keyed with the subscription's secret.
 * Always verify the exact bytes received: a parsed and re-serialised body may not match.
 */
export function verifyDelivery({
	secret,
	timestamp,
	signature,
	rawBody,
	nowSeconds = Math.floor(Date.now() / 1000),
}: {
	secret: unknown;
	timestamp: string | string[] | undefined;
	signature: string | string[] | undefined;
	rawBody: Buffer | string | undefined;
	nowSeconds?: number;
}): SignatureCheck {
	if (typeof secret !== 'string' || !secret) return { ok: false, reason: 'missing-secret' };
	const stamp = header(timestamp);
	const given = header(signature).toLowerCase();
	if (!/^\d{1,12}$/.test(stamp) || !/^[a-f0-9]{64}$/.test(given)) {
		return { ok: false, reason: 'missing-headers' };
	}
	if (rawBody === undefined || rawBody === null) return { ok: false, reason: 'missing-body' };
	if (Math.abs(nowSeconds - Number(stamp)) > MAX_SIGNATURE_AGE_SECONDS) {
		return { ok: false, reason: 'stale' };
	}
	const body = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(rawBody, 'utf8');
	const expected = createHmac('sha256', secret)
		.update(Buffer.concat([Buffer.from(`${stamp}.`, 'utf8'), body]))
		.digest();
	const actual = Buffer.from(given, 'hex');
	if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
		return { ok: false, reason: 'mismatch' };
	}
	return { ok: true };
}

/** Signs a body the way SuperSkope does. Used by tests and local tools. */
export function signDelivery(secret: string, timestamp: string, rawBody: Buffer | string): string {
	const body = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(rawBody, 'utf8');
	return createHmac('sha256', secret)
		.update(Buffer.concat([Buffer.from(`${timestamp}.`, 'utf8'), body]))
		.digest('hex');
}
