import { randomUUID } from 'crypto';
import type {
	IDataObject,
	IExecuteFunctions,
	IHookFunctions,
	IHttpRequestMethods,
	IHttpRequestOptions,
	INode,
	JsonObject,
} from 'n8n-workflow';
import { NodeApiError } from 'n8n-workflow';

export const CREDENTIAL_NAME = 'superSkopeApi';

export type ApiContext = IExecuteFunctions | IHookFunctions;

export interface ApiResponse {
	statusCode: number;
	headers: IDataObject;
	body: IDataObject;
}

export interface ApiRequest {
	method: IHttpRequestMethods;
	/** Path under /api/v1, starting with a slash. Query strings are built by the caller. */
	path: string;
	body?: IDataObject;
	idempotencyKey?: string;
}

/** A fresh key for every write. Never derived from the inputs, so a later run never replays an earlier one. */
export const newIdempotencyKey = (): string => randomUUID();

function asObject(value: unknown): IDataObject {
	if (value && typeof value === 'object' && !Array.isArray(value)) return value as IDataObject;
	if (typeof value === 'string' && value) {
		try {
			const parsed: unknown = JSON.parse(value);
			if (parsed && typeof parsed === 'object' && !Array.isArray(parsed))
				return parsed as IDataObject;
		} catch {
			return { error: value.slice(0, 500) };
		}
	}
	return {};
}

/**
 * Sends one request to the workspace in the credential. The credential's authenticate step
 * resolves the workspace address and adds the bearer key, so the key only goes to that host.
 * HTTP errors come back as responses for the caller to read. A failure with no response
 * (DNS, timeout, refused connection) throws.
 */
export async function apiRequest(this: ApiContext, request: ApiRequest): Promise<ApiResponse> {
	const headers: IDataObject = { Accept: 'application/json' };
	if (request.idempotencyKey) headers['Idempotency-Key'] = request.idempotencyKey;
	const options: IHttpRequestOptions = {
		method: request.method,
		url: `/api/v1${request.path}`,
		headers,
		json: true,
		returnFullResponse: true,
		ignoreHttpStatusErrors: true,
	};
	if (request.body !== undefined) options.body = request.body;
	const response = (await this.helpers.httpRequestWithAuthentication.call(
		this,
		CREDENTIAL_NAME,
		options,
	)) as { statusCode?: number; headers?: IDataObject; body?: unknown };
	return {
		statusCode: Number(response.statusCode) || 0,
		headers: response.headers ?? {},
		body: asObject(response.body),
	};
}

export const isOk = (response: ApiResponse): boolean =>
	response.statusCode >= 200 && response.statusCode < 300;

export function apiMessage(response: ApiResponse): string {
	const error = response.body.error;
	if (typeof error === 'string' && error.trim()) return error.trim();
	if (error && typeof error === 'object' && typeof (error as IDataObject).message === 'string') {
		return String((error as IDataObject).message);
	}
	return `SuperSkope answered HTTP ${response.statusCode}.`;
}

function retryAfterSeconds(response: ApiResponse): number | null {
	const raw = response.headers['retry-after'] ?? response.headers['Retry-After'];
	const value = Number(Array.isArray(raw) ? raw[0] : raw);
	return Number.isFinite(value) && value >= 0 ? Math.ceil(value) : null;
}

/** Builds the error for a response that was not a success, keeping the API's own message. */
export function apiError(
	node: INode,
	response: ApiResponse,
	{ itemIndex, hint }: { itemIndex?: number; hint?: string } = {},
): NodeApiError {
	const status = response.statusCode;
	const message = apiMessage(response);
	let description: string | undefined = hint;
	if (status === 401) {
		description =
			'The API key is wrong, expired or revoked. Create a new key in SuperSkope under API and MCP, then update the credential.';
	} else if (status === 403 && !hint) {
		description =
			'The API key is missing a permission or access to this conversation. Check the key in SuperSkope under API and MCP.';
	} else if (status === 429) {
		const wait = retryAfterSeconds(response);
		description =
			wait === null
				? 'Too many requests. Try again shortly.'
				: `Too many requests. Try again in ${wait} seconds.`;
	}
	return new NodeApiError(node, { ...response.body, statusCode: status } as JsonObject, {
		message,
		description,
		httpCode: String(status),
		itemIndex,
	});
}
