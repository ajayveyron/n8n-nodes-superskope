const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
// A dotted public hostname ending in a letters-only top-level domain. IP addresses never match.
const HOSTNAME = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

export const WORKSPACE_HINT = 'Use your SuperSkope address, like acme.superskope.com.';

function parseUrl(value: string): URL | null {
	try {
		return new URL(value);
	} catch {
		return null;
	}
}

/**
 * Turns what a person typed as their workspace address into the HTTPS origin the API lives on.
 * Accepts `acme`, `acme.superskope.com` or `https://acme.superskope.com/anything`.
 * A bare label becomes `<label>.superskope.com`. Any other host is allowed only over HTTPS on
 * port 443, as a dotted hostname: never an IP address, `localhost`, another port or a URL with
 * credentials in it. Throws an Error with a plain message when the address is not usable.
 */
export function workspaceOrigin(input: unknown): string {
	const value = typeof input === 'string' ? input.trim() : '';
	if (!value) throw new Error(`Enter your workspace address. ${WORKSPACE_HINT}`);
	const label = value.toLowerCase();
	if (LABEL.test(label)) return `https://${label}.superskope.com`;

	const url = parseUrl(/^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value : `https://${value}`);
	if (!url) throw new Error(`That workspace address is not valid. ${WORKSPACE_HINT}`);
	if (url.protocol !== 'https:') {
		throw new Error(`The workspace address must use https. ${WORKSPACE_HINT}`);
	}
	if (url.username || url.password) {
		throw new Error(
			`Remove the user name or password from the workspace address. ${WORKSPACE_HINT}`,
		);
	}
	if (url.port && url.port !== '443') {
		throw new Error(`The workspace address cannot use another port. ${WORKSPACE_HINT}`);
	}
	const host = url.hostname.toLowerCase();
	if (host === 'localhost' || host.endsWith('.localhost') || !HOSTNAME.test(host)) {
		throw new Error(`The workspace address must be a public host name. ${WORKSPACE_HINT}`);
	}
	return `https://${host}`;
}

export function apiBaseUrl(input: unknown): string {
	return `${workspaceOrigin(input)}/api/v1`;
}

/**
 * Whether SuperSkope will accept this address for event deliveries: HTTPS on port 443, a dotted
 * public host name, no credentials, query or fragment. The same rule the API applies.
 */
export function isDeliverableUrl(value: unknown): boolean {
	if (typeof value !== 'string' || value.length > 1000) return false;
	const url = parseUrl(value);
	if (!url || url.protocol !== 'https:' || (url.port && url.port !== '443')) return false;
	if (url.username || url.password || url.search || url.hash) return false;
	const host = url.hostname.toLowerCase();
	return host !== 'localhost' && !host.endsWith('.localhost') && HOSTNAME.test(host);
}
