import type { IDataObject, IExecuteFunctions } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';

import {
	apiError,
	apiRequest,
	isOk,
	newIdempotencyKey,
	type ApiResponse,
} from '../shared/transport';

export const CHAT_ID = /^[^@\s]+@(c\.us|g\.us|lid)$/;
const MAX_TEXT = 4000;

const CHECK_HINT =
	'To look up or message a phone number, give the API key "Start direct chats by phone number" or "Read this number\'s contacts and verify phone numbers" in SuperSkope under API and MCP. You can also send to a chat ID.';
const START_HINT =
	'This API key cannot use a chat with this number. To message new numbers, give it "Start direct chats by phone number" and "Send messages and files" in SuperSkope under API and MCP, or send to a chat ID the key can access.';

/** `+` and 8 to 15 digits, from a number typed with spaces, dashes or brackets. Null when it is not a phone number. */
export function normalizePhone(value: string): string | null {
	const trimmed = value.trim();
	if (!/^\+?[1-9][\d ()-]*$/.test(trimmed)) return null;
	const digits = trimmed.replace(/[+ ()-]/g, '');
	return /^[1-9]\d{7,14}$/.test(digits) ? `+${digits}` : null;
}

function requiredText(this: IExecuteFunctions, name: string, label: string, i: number): string {
	const value = String(this.getNodeParameter(name, i, '') ?? '').trim();
	if (!value)
		throw new NodeOperationError(this.getNode(), `${label} is required.`, { itemIndex: i });
	return value;
}

function unconfirmed(
	this: IExecuteFunctions,
	i: number,
	requestId: string,
	what: 'message' | 'ticket',
) {
	const message =
		what === 'message'
			? 'WhatsApp did not confirm this message. Check the chat before sending it again.'
			: 'SuperSkope did not confirm this ticket. Check Tickets before creating it again.';
	return new NodeOperationError(this.getNode(), `${message} Request ID: ${requestId}`, {
		itemIndex: i,
		description:
			'The request may or may not have gone through. This node never retries it, so nothing is sent twice. Turn off Retry On Fail for this node to keep it that way.',
	});
}

type SendOutcome =
	| { forbidden: true; response: ApiResponse }
	| { forbidden: false; result: IDataObject };

/** Reads a send response: sent or drafted is a result, unknown always throws, nothing is retried. */
function sendOutcome(
	this: IExecuteFunctions,
	i: number,
	requestId: string,
	response: ApiResponse,
	extra: IDataObject,
): SendOutcome {
	const body = response.body;
	const id = typeof body.requestId === 'string' ? body.requestId : requestId;
	if (body.state === 'unknown') throw unconfirmed.call(this, i, id, 'message');
	if (isOk(response)) {
		if (body.state === 'sent' || body.state === 'completed') {
			return { forbidden: false, result: { ...body, ...extra, state: 'sent', requestId: id } };
		}
		if (body.state === 'drafted') {
			return { forbidden: false, result: { ...body, ...extra, requestId: id } };
		}
		throw unconfirmed.call(this, i, id, 'message');
	}
	if (response.statusCode === 403) return { forbidden: true, response };
	throw apiError(this.getNode(), response, { itemIndex: i });
}

async function postToChat(
	this: IExecuteFunctions,
	i: number,
	chatId: string,
	text: string,
): Promise<SendOutcome> {
	const requestId = newIdempotencyKey();
	let response: ApiResponse;
	try {
		response = await apiRequest.call(this, {
			method: 'POST',
			path: `/chats/${encodeURIComponent(chatId)}/messages`,
			body: { type: 'text', text },
			idempotencyKey: requestId,
		});
	} catch {
		// No answer: WhatsApp may still have the message.
		throw unconfirmed.call(this, i, requestId, 'message');
	}
	return sendOutcome.call(this, i, requestId, response, { chatId, startedChat: false });
}

async function startChat(
	this: IExecuteFunctions,
	i: number,
	phoneNumber: string,
	text: string,
): Promise<IDataObject> {
	const requestId = newIdempotencyKey();
	let response: ApiResponse;
	try {
		response = await apiRequest.call(this, {
			method: 'POST',
			path: '/chats',
			body: { phoneNumber, text },
			idempotencyKey: requestId,
		});
	} catch {
		throw unconfirmed.call(this, i, requestId, 'message');
	}
	const outcome = sendOutcome.call(this, i, requestId, response, { startedChat: true });
	if (outcome.forbidden)
		throw apiError(this.getNode(), outcome.response, { itemIndex: i, hint: START_HINT });
	return outcome.result;
}

async function checkNumber(
	this: IExecuteFunctions,
	i: number,
	phoneNumber: string,
): Promise<IDataObject> {
	const response = await apiRequest.call(this, {
		method: 'GET',
		path: `/contacts/check?${new URLSearchParams({ phoneNumber }).toString()}`,
	});
	if (!isOk(response)) {
		throw apiError(this.getNode(), response, {
			itemIndex: i,
			hint: response.statusCode === 403 ? CHECK_HINT : undefined,
		});
	}
	return response.body;
}

export async function sendMessage(this: IExecuteFunctions, i: number): Promise<IDataObject> {
	const to = requiredText.call(this, 'to', 'To', i);
	const text = String(this.getNodeParameter('text', i, '') ?? '');
	if (!text.trim())
		throw new NodeOperationError(this.getNode(), 'Text is required.', { itemIndex: i });
	if (text.length > MAX_TEXT) {
		throw new NodeOperationError(
			this.getNode(),
			`Text is ${text.length} characters. The limit is 4,000.`,
			{
				itemIndex: i,
			},
		);
	}

	if (CHAT_ID.test(to)) {
		const outcome = await postToChat.call(this, i, to, text);
		if (outcome.forbidden) throw apiError(this.getNode(), outcome.response, { itemIndex: i });
		return outcome.result;
	}

	const phoneNumber = normalizePhone(to);
	if (!phoneNumber) {
		throw new NodeOperationError(
			this.getNode(),
			'Enter a phone number with country code, like +919812345678, or a chat ID.',
			{ itemIndex: i },
		);
	}
	const check = await checkNumber.call(this, i, phoneNumber);
	if (check.exists === false) {
		throw new NodeOperationError(this.getNode(), `${phoneNumber} is not on WhatsApp.`, {
			itemIndex: i,
		});
	}
	if (check.exists !== true) {
		throw new NodeOperationError(
			this.getNode(),
			`SuperSkope could not check ${phoneNumber}. Nothing was sent.`,
			{
				itemIndex: i,
			},
		);
	}
	const chatId =
		typeof check.chatId === 'string' && CHAT_ID.test(check.chatId) ? check.chatId : null;
	// An existing conversation this key can use. The API refuses a send to a chat that is not in
	// the inbox yet (nothing is sent), so new conversations always go through POST /chats.
	if (chatId && check.messagedBefore === true) {
		const outcome = await postToChat.call(this, i, chatId, text);
		if (!outcome.forbidden) return outcome.result;
	}
	return await startChat.call(this, i, phoneNumber, text);
}

export async function createTicket(this: IExecuteFunctions, i: number): Promise<IDataObject> {
	const name = requiredText.call(this, 'name', 'Title', i);
	const chatId = requiredText.call(this, 'chatId', 'Chat ID', i);
	if (!CHAT_ID.test(chatId)) {
		throw new NodeOperationError(
			this.getNode(),
			'Use a chat ID such as 919812345678@c.us or 120363000000000000@g.us.',
			{
				itemIndex: i,
			},
		);
	}
	const fields = this.getNodeParameter('additionalFields', i, {}) as IDataObject;
	const body: IDataObject = { name, chatId };
	if (typeof fields.description === 'string' && fields.description.trim())
		body.description = fields.description;
	if (typeof fields.priority === 'string' && fields.priority) body.priority = fields.priority;
	if (typeof fields.status === 'string' && fields.status) body.status = fields.status;

	const requestId = newIdempotencyKey();
	let response: ApiResponse;
	try {
		response = await apiRequest.call(this, {
			method: 'POST',
			path: '/work/tickets',
			body,
			idempotencyKey: requestId,
		});
	} catch {
		throw unconfirmed.call(this, i, requestId, 'ticket');
	}
	if (response.body.state === 'unknown') throw unconfirmed.call(this, i, requestId, 'ticket');
	if (!isOk(response)) throw apiError(this.getNode(), response, { itemIndex: i });
	const entity = response.body.entity;
	return entity && typeof entity === 'object'
		? { ...(entity as IDataObject), requestId }
		: { ...response.body, requestId };
}

export async function getManyTickets(this: IExecuteFunctions, i: number): Promise<IDataObject[]> {
	const returnAll = this.getNodeParameter('returnAll', i, false) as boolean;
	const limit = returnAll ? Infinity : (this.getNodeParameter('limit', i, 50) as number);
	const filters = this.getNodeParameter('filters', i, {}) as IDataObject;
	const query = new URLSearchParams();
	for (const status of (filters.status as string[] | undefined) ?? [])
		query.append('status', status);
	for (const priority of (filters.priority as string[] | undefined) ?? [])
		query.append('priority', priority);
	const chatId = typeof filters.chatId === 'string' ? filters.chatId.trim() : '';
	if (chatId) query.append('chatId', chatId);
	const search = query.toString();
	const response = await apiRequest.call(this, {
		method: 'GET',
		path: `/work/tickets${search ? `?${search}` : ''}`,
	});
	if (!isOk(response)) throw apiError(this.getNode(), response, { itemIndex: i });
	const items = Array.isArray(response.body.items) ? (response.body.items as IDataObject[]) : [];
	return items.slice(0, limit);
}

export async function findChatByPhone(this: IExecuteFunctions, i: number): Promise<IDataObject[]> {
	const input = requiredText.call(this, 'phoneNumber', 'Phone Number', i);
	const phoneNumber = normalizePhone(input);
	if (!phoneNumber) {
		throw new NodeOperationError(
			this.getNode(),
			'Enter a phone number with country code, like +919812345678.',
			{
				itemIndex: i,
			},
		);
	}
	const check = await checkNumber.call(this, i, phoneNumber);
	if (check.exists !== true) return [];
	return [check];
}
