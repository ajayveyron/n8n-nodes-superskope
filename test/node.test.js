'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { runNode, UUID, dist } = require('./helpers');
const { SuperSkope } = dist('nodes/SuperSkope/SuperSkope.node.js');

const send = (to, text = 'Your order is out for delivery.') => ({ resource: 'message', operation: 'send', to, text });
const CHAT = '919811111111@c.us';
const sent = (requestId = 'r') => ({ status: 201, body: { requestId, state: 'sent', messageId: 'true_919811111111@c.us_M1', replayed: false } });
const check = (body) => ({ body: { number: '+919811111111', exists: true, chatId: CHAT, saved: null, messagedBefore: true, ...body } });
const routeKey = (chat) => `POST /chats/${chat}/messages`;

describe('node description', () => {
	it('is usable as a tool and lists the expected operations', () => {
		const { description } = new SuperSkope();
		assert.equal(description.usableAsTool, true);
		const ops = description.properties.filter((p) => p.name === 'operation').flatMap((p) => p.options.map((o) => `${p.displayOptions.show.resource[0]}:${o.value}`));
		assert.deepEqual(ops.sort(), ['chat:findByPhone', 'message:send', 'ticket:create', 'ticket:getAll']);
	});
});

describe('Message: Send', () => {
	it('sends to a chat ID directly', async () => {
		const { output, calls } = await runNode(send(CHAT), { [routeKey(CHAT)]: sent() });
		assert.equal(calls.length, 1);
		assert.equal(calls[0].url, 'https://acme.superskope.com/api/v1/chats/919811111111%40c.us/messages');
		assert.deepEqual(calls[0].body, { type: 'text', text: 'Your order is out for delivery.' });
		assert.equal(calls[0].headers.Authorization, 'Bearer test-key-not-real');
		assert.match(calls[0].headers['Idempotency-Key'], UUID);
		assert.equal(output[0].state, 'sent');
		assert.equal(output[0].chatId, CHAT);
		assert.equal(output[0].messageId, 'true_919811111111@c.us_M1');
	});

	it('sends to a group chat ID', async () => {
		const group = '120363000000000001@g.us';
		const { output, calls } = await runNode(send(group), { [routeKey(group)]: sent() });
		assert.equal(calls[0].path, `/chats/${group}/messages`);
		assert.equal(output[0].state, 'sent');
	});

	it('phone with an existing chat: checks the number, then sends in that chat', async () => {
		const { output, calls } = await runNode(send('+91 98111 11111'), {
			'GET /contacts/check': check(),
			[routeKey(CHAT)]: sent(),
		});
		assert.deepEqual(calls.map((c) => `${c.method} ${c.path}`), ['GET /contacts/check', `POST /chats/${CHAT}/messages`]);
		assert.equal(calls[0].query.get('phoneNumber'), '+919811111111');
		assert.equal(calls[0].headers['Idempotency-Key'], undefined);
		assert.equal(output[0].state, 'sent');
		assert.equal(output[0].startedChat, false);
	});

	it('phone without a chat: starts one with POST /chats', async () => {
		const { output, calls } = await runNode(send('+919811111111'), {
			'GET /contacts/check': check({ messagedBefore: false }),
			'POST /chats': { body: { state: 'completed', chatId: CHAT, number: '+919811111111', messageId: 'true_x', requestId: 'k', requiresOwnerChatGrant: false } },
		});
		assert.deepEqual(calls.map((c) => `${c.method} ${c.path}`), ['GET /contacts/check', 'POST /chats']);
		assert.deepEqual(calls[1].body, { phoneNumber: '+919811111111', text: 'Your order is out for delivery.' });
		assert.match(calls[1].headers['Idempotency-Key'], UUID);
		assert.equal(output[0].state, 'sent');
		assert.equal(output[0].startedChat, true);
		assert.equal(output[0].chatId, CHAT);
	});

	it('phone the key cannot see history for: starts a chat', async () => {
		const { calls } = await runNode(send('+919811111111'), {
			'GET /contacts/check': check({ messagedBefore: null }),
			'POST /chats': { body: { state: 'completed', chatId: CHAT, messageId: 'true_x' } },
		});
		assert.deepEqual(calls.map((c) => c.path), ['/contacts/check', '/chats']);
	});

	it('falls back to POST /chats when the existing chat answers 403', async () => {
		const { output, calls } = await runNode(send('+919811111111'), {
			'GET /contacts/check': check(),
			[routeKey(CHAT)]: { status: 403, body: { error: 'This API key does not allow this operation or conversation.' } },
			'POST /chats': { body: { state: 'completed', chatId: CHAT, messageId: 'true_x' } },
		});
		assert.deepEqual(calls.map((c) => `${c.method} ${c.path}`), ['GET /contacts/check', `POST /chats/${CHAT}/messages`, 'POST /chats']);
		assert.notEqual(calls[1].headers['Idempotency-Key'], calls[2].headers['Idempotency-Key']);
		assert.equal(output[0].state, 'sent');
	});

	it('explains when starting a chat is not allowed either', async () => {
		const { error, calls } = await runNode(send('+919811111111'), {
			'GET /contacts/check': check({ messagedBefore: false }),
			'POST /chats': { status: 403, body: { error: 'This API key does not allow this operation or conversation.' } },
		});
		assert.equal(calls.length, 2);
		assert.match(error.message, /does not allow/);
		assert.match(error.description, /Start direct chats by phone number/);
	});

	it('stops with a clear error when the number is not on WhatsApp', async () => {
		const { error, calls } = await runNode(send('+919811111111'), {
			'GET /contacts/check': { body: { number: '+919811111111', exists: false, chatId: null, saved: null, messagedBefore: null } },
		});
		assert.equal(calls.length, 1);
		assert.equal(error.message, '+919811111111 is not on WhatsApp.');
	});

	it('throws on an unconfirmed send, names the request and never retries', async () => {
		const { error, calls } = await runNode(send(CHAT), {
			[routeKey(CHAT)]: { status: 502, body: { requestId: 'req-123456', state: 'unknown', messageId: null, error: 'Delivery is unconfirmed. Inspect WhatsApp before creating another send.' } },
		});
		assert.equal(calls.length, 1);
		assert.equal(error.constructor.name, 'NodeOperationError');
		assert.match(error.message, /Check the chat before sending it again/);
		assert.match(error.message, /req-123456/);
	});

	it('throws on an unconfirmed first message from POST /chats', async () => {
		const { error, calls } = await runNode(send('+919811111111'), {
			'GET /contacts/check': check({ messagedBefore: false }),
			'POST /chats': { status: 502, body: { requestId: 'req-abcdefgh', state: 'unknown', error: 'The first message is unconfirmed.' } },
		});
		assert.equal(calls.length, 2);
		assert.match(error.message, /Check the chat before sending it again.*req-abcdefgh/);
	});

	it('treats a send with no answer as unconfirmed, with its own request ID', async () => {
		const { error, calls } = await runNode(send(CHAT), { [routeKey(CHAT)]: { networkError: true } });
		assert.equal(calls.length, 1);
		assert.match(error.message, /Check the chat before sending it again/);
		assert.ok(error.message.includes(calls[0].headers['Idempotency-Key']));
	});

	it('returns a drafted result when the chat is in review mode', async () => {
		const { output } = await runNode(send(CHAT), {
			[routeKey(CHAT)]: { status: 202, body: { requestId: 'r1', state: 'drafted', draftId: 'd-1', messageId: null, replayed: false } },
		});
		assert.equal(output[0].state, 'drafted');
		assert.equal(output[0].draftId, 'd-1');
	});

	it('uses a fresh Idempotency-Key for every item and every execution', async () => {
		const routes = () => ({ [routeKey(CHAT)]: [sent(), sent()] });
		const first = await runNode(null, routes(), { items: [send(CHAT), send(CHAT)] });
		const second = await runNode(null, routes(), { items: [send(CHAT), send(CHAT)] });
		const keys = [...first.calls, ...second.calls].map((c) => c.headers['Idempotency-Key']);
		assert.equal(keys.length, 4);
		for (const key of keys) assert.match(key, /^[A-Za-z0-9_-]{8,128}$/);
		assert.equal(new Set(keys).size, 4);
		assert.deepEqual(first.paired.map((p) => p.pairedItem.item), [0, 1]);
	});

	it('checks inputs before calling the API', async () => {
		const tooLong = await runNode(send(CHAT, 'x'.repeat(4001)), {});
		assert.match(tooLong.error.message, /limit is 4,000/);
		const notPhone = await runNode(send('call me'), {});
		assert.match(notPhone.error.message, /phone number with country code/);
		const empty = await runNode(send(CHAT, '   '), {});
		assert.match(empty.error.message, /Text is required/);
		assert.equal(tooLong.calls.length + notPhone.calls.length + empty.calls.length, 0);
	});

	it('keeps going with Continue On Fail', async () => {
		const { output } = await runNode(send('+919811111111'), {
			'GET /contacts/check': { body: { number: '+919811111111', exists: false, chatId: null } },
		}, { continueOnFail: true });
		assert.deepEqual(output, [{ error: '+919811111111 is not on WhatsApp.' }]);
	});
});

describe('API errors', () => {
	it('surfaces the API message for 401 with a next step', async () => {
		const { error } = await runNode(send(CHAT), { [routeKey(CHAT)]: { status: 401, body: { error: 'API key is invalid or expired.' } } });
		assert.equal(error.constructor.name, 'NodeApiError');
		assert.equal(error.message, 'API key is invalid or expired.');
		assert.equal(error.httpCode, '401');
		assert.match(error.description, /wrong, expired or revoked/);
	});

	it('reports when to try again after 429', async () => {
		const { error } = await runNode({ resource: 'ticket', operation: 'getAll', returnAll: true, filters: {} }, {
			'GET /work/tickets': { status: 429, headers: { 'retry-after': '17' }, body: { error: 'Rate limit exceeded.' } },
		});
		assert.equal(error.message, 'Rate limit exceeded.');
		assert.match(error.description, /17 seconds/);
	});
});

describe('Ticket', () => {
	it('creates a ticket with an Idempotency-Key and returns it', async () => {
		const { output, calls } = await runNode(
			{ resource: 'ticket', operation: 'create', name: 'Refund request', chatId: CHAT, additionalFields: { description: 'Order 1042', priority: 'high', status: 'open' } },
			{ 'POST /work/tickets': { status: 201, body: { state: 'completed', entity: { id: 't-1', kind: 'ticket', name: 'Refund request', chatId: CHAT, status: 'open', priority: 'high', version: 1 } } } },
		);
		assert.deepEqual(calls[0].body, { name: 'Refund request', chatId: CHAT, description: 'Order 1042', priority: 'high', status: 'open' });
		assert.match(calls[0].headers['Idempotency-Key'], UUID);
		assert.equal(output[0].id, 't-1');
		assert.equal(output[0].priority, 'high');
	});

	it('sends only the fields that were set', async () => {
		const { calls } = await runNode(
			{ resource: 'ticket', operation: 'create', name: 'Callback', chatId: CHAT, additionalFields: {} },
			{ 'POST /work/tickets': { status: 201, body: { state: 'completed', entity: { id: 't-2' } } } },
		);
		assert.deepEqual(calls[0].body, { name: 'Callback', chatId: CHAT });
	});

	it('refuses a chat ID that is not one', async () => {
		const { error, calls } = await runNode({ resource: 'ticket', operation: 'create', name: 'x', chatId: '+919811111111' }, {});
		assert.match(error.message, /chat ID/);
		assert.equal(calls.length, 0);
	});

	it('throws when SuperSkope cannot confirm the ticket', async () => {
		const { error } = await runNode(
			{ resource: 'ticket', operation: 'create', name: 'x', chatId: CHAT },
			{ 'POST /work/tickets': { status: 502, body: { requestId: 'k', state: 'unknown', error: 'Operation could not be confirmed.' } } },
		);
		assert.match(error.message, /Check Tickets before creating it again/);
	});

	it('gets many with repeated status and priority filters and a limit', async () => {
		const items = Array.from({ length: 5 }, (_, i) => ({ id: `t-${i}`, kind: 'ticket' }));
		const { output, calls } = await runNode(
			{ resource: 'ticket', operation: 'getAll', returnAll: false, limit: 2, filters: { status: ['open', 'waiting'], priority: ['high'], chatId: CHAT } },
			{ 'GET /work/tickets': { body: { items } } },
		);
		assert.deepEqual(calls[0].query.getAll('status'), ['open', 'waiting']);
		assert.deepEqual(calls[0].query.getAll('priority'), ['high']);
		assert.equal(calls[0].query.get('chatId'), CHAT);
		assert.deepEqual(output.map((t) => t.id), ['t-0', 't-1']);
	});

	it('returns all tickets when asked', async () => {
		const items = Array.from({ length: 3 }, (_, i) => ({ id: `t-${i}` }));
		const { output, calls } = await runNode({ resource: 'ticket', operation: 'getAll', returnAll: true, filters: {} }, { 'GET /work/tickets': { body: { items } } });
		assert.equal(calls[0].url, 'https://acme.superskope.com/api/v1/work/tickets');
		assert.equal(output.length, 3);
	});
});

describe('Chat: Find by Phone Number', () => {
	it('returns the chat for a number on WhatsApp', async () => {
		const { output, calls } = await runNode({ resource: 'chat', operation: 'findByPhone', phoneNumber: '+91 98111-11111' }, { 'GET /contacts/check': check() });
		assert.equal(calls[0].query.get('phoneNumber'), '+919811111111');
		assert.equal(output[0].chatId, CHAT);
		assert.equal(output[0].exists, true);
	});

	it('returns nothing when the number is not on WhatsApp', async () => {
		const { output } = await runNode({ resource: 'chat', operation: 'findByPhone', phoneNumber: '+919811111111' }, {
			'GET /contacts/check': { body: { number: '+919811111111', exists: false, chatId: null } },
		});
		assert.deepEqual(output, []);
	});

	it('explains the permission a lookup needs', async () => {
		const { error } = await runNode({ resource: 'chat', operation: 'findByPhone', phoneNumber: '+919811111111' }, {
			'GET /contacts/check': { status: 403, body: { error: 'This API key does not allow this operation or conversation.' } },
		});
		assert.match(error.description, /Start direct chats by phone number/);
	});
});
